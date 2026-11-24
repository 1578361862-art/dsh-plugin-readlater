#!/usr/bin/env node
/** T-08 分析执行器隔离测试（假 llm，不发真请求）。 */

import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createAnalyzer, CATEGORIES, levelOf } from '../lib/digest-analysis.js';

function fakeFrameLLM(script) {
  // script(modelInputIndex) 返回帧数组或抛错
  let call = 0;
  const calls = [];
  return {
    calls,
    stream(req) {
      calls.push(req);
      const i = call++;
      const frames = script(req, i);
      return (async function* gen() { for (const f of frames) yield f; })();
    },
  };
}

const framesOk = (jsonText) => ([
  { type: 'block-start', index: 0, blockType: 'reasoning' },
  { type: 'delta', delta: '思考…' },
  { type: 'block-end', index: 0, blockType: 'reasoning' },
  { type: 'block-start', index: 1, blockType: 'text' },
  { type: 'delta', delta: jsonText },
  { type: 'block-end', index: 1, block: { type: 'text', text: jsonText } },
  { type: 'usage', usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 } },
  { type: 'finish', reason: { kind: 'stop' } },
]);

const goodJson = JSON.stringify({ subject: 'X', gist: 'Y', category: '效率工具', suggestedAction: 'read', confidence: 0.8 });

test('levelOf 四级判定', () => {
  assert.equal(levelOf(600), 'full');
  assert.equal(levelOf(120), 'excerpt');
  assert.equal(levelOf(10), 'title_only');
  assert.equal(levelOf(0), 'empty');
});

test('title_only / empty 不调模型（额度零消耗）', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'rl-an-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const llm = fakeFrameLLM(() => { throw new Error('不应被调用'); });
  const an = createAnalyzer({ root, llm, provider: 'p', model: 'm' });
  const r1 = await an.analyzeOne({ sourceId: 's1', title: '标题', text: '', evidenceLevel: 'empty' });
  assert.equal(r1.skip, true);
  const r2 = await an.analyzeOne({ sourceId: 's2', title: '标题', text: '短', evidenceLevel: 'title_only' });
  assert.equal(r2.skip, true);
  assert.equal(llm.calls.length, 0);
});

test('full 条目：真实调用 + 从 block-end 帧取答案 + AnalysisRecord 落盘', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'rl-an-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const llm = fakeFrameLLM(() => framesOk(goodJson));
  const an = createAnalyzer({ root, llm, provider: 'opencode-go', model: 'opencode-go/glm-5.3-flash' });
  const r = await an.analyzeOne({ sourceId: 'xhs-1', title: '工具', text: '一段超过五百字的正文。'.repeat(60), evidenceLevel: 'full', taskId: 'digest-t' });
  assert.equal(r.cached, false);
  assert.equal(r.record.output.categoryId, '效率工具');
  assert.equal(r.record.output.suggestedAction, 'read');
  assert.equal(r.record.usage.totalTokens, 30);
  assert.equal(r.record.model.provider, 'opencode-go');
  // 消息形态：content 用分段数组（PoC 契约）
  assert.equal(llm.calls[0].model, 'opencode-go/glm-5.3-flash');
  const files = await readdir(join(root, 'analysis'));
  assert.equal(files.length, 1);
  assert.match(files[0], /xhs-1--[0-9a-f]{8}.json$/);
});

test('缓存幂等（D7）：同输入第二次直接复用，模型零调用', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'rl-an-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let n = 0;
  const llm = fakeFrameLLM(() => framesOk(goodJson));
  const an = createAnalyzer({ root, llm, provider: 'p', model: 'm' });
  const item = { sourceId: 'xhs-9', title: 'T', text: '正文'.repeat(300), evidenceLevel: 'full' };
  const r1 = await an.analyzeOne(item);
  assert.equal(r1.cached, false);
  const r2 = await an.analyzeOne(item);
  assert.equal(r2.cached, true);
  assert.equal(llm.calls.length, 1);
  assert.deepEqual(r2.record.output, r1.record.output);
});

test('finish 错误帧 → 重试一次 → 仍失败则 failed 记录（含 attempts）', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'rl-an-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const errFrames = [
    { type: 'finish', reason: { kind: 'error', failure: { message: 'UNKNOWN_MODEL', code: 'UNKNOWN_MODEL' } } },
  ];
  let n = 0;
  const llm = fakeFrameLLM(() => { n += 1; return n <= 2 ? errFrames : framesOk(goodJson); });
  const an = createAnalyzer({ root, llm, provider: 'p', model: 'm' });
  const item = { sourceId: 'xhs-3', title: 'T', text: '正文'.repeat(300), evidenceLevel: 'full' };
  // 两次错误 → failed 记录
  const r = await an.analyzeOne(item);
  assert.equal(r.failed, true);
  assert.match(r.record.error, /UNKNOWN_MODEL/);
  assert.equal(r.record.attempts.length, 2);
  // 第三次调用成功（重试路径对合法 JSON 生效）
  const r2 = await an.analyzeOne({ ...item });
  assert.equal(r2.failed, undefined);
  assert.equal(r2.record.output.gist, 'Y');
});

test('候选预筛（Reduce 前置）：标题 6 元组相似 + URL 精确重复', () => {
  const root = null;
  const an = createAnalyzer({ root: undefined, llm: null, provider: 'p', model: 'm' });
  const item = { sourceId: 'a', title: 'MiniMax H3 量化到 6.4GB 家用机可跑', url: 'https://x.com/1' };
  const others = [
    { sourceId: 'b', title: '8G 显卡就能跑 MiniMax H3 量化版', url: 'https://x.com/2' },
    { sourceId: 'c', title: '完全无关的历史书单推荐', url: 'https://x.com/3' },
    { sourceId: 'd', title: '别的', url: 'https://x.com/1' },
  ];
  const cands = an.candidatesFor(item, others);
  assert.ok(cands.some((c) => c.sourceId === 'b' && c.type === 'content_candidate'));
  assert.ok(!cands.some((c) => c.sourceId === 'c'));
  assert.ok(cands.some((c) => c.sourceId === 'd' && c.type === 'exact_duplicate'));
});
