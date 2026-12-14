#!/usr/bin/env node
/** /digests 生命周期冒烟（隔离宿主 + 假 llm）。node --test test/digest-host.test.mjs */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'readlater-digest-'));
process.env.READLATER_ROOT = tmpRoot;

const { apply, PREFIX } = await import('../lib/index.js');
const { createStore, slugOf } = await import('../lib/store.js');

const store = createStore(tmpRoot);
for (let i = 0; i < 3; i += 1) {
  const slug = slugOf('xhs', 'a'.repeat(20) + i);
  await store.save({ slug, id: 'a'.repeat(20) + i, platform: 'xhs', platformLabel: '小红书',
    title: '条目' + i, desc: '正文'.repeat(300), url: 'https://x.com/' + i, canonicalUrl: 'https://x.com/' + i,
    saved: '2026-11-24T10:0' + i + ':00Z', status: 'unread', layout: 'article', tags: ['t'], assets: [], hasBody: false });
}

let handler = null;
const llmCalls = [];
const good = JSON.stringify({ subject: 'S', gist: 'G', category: '效率工具', suggestedAction: 'read', confidence: 0.9 });
const ctx = {
  effect(fn) { fn(); },
  webServer: { register({ handler: h }) { handler = h; return () => {}; } },
  get(key) {
    if (key === 'llm') return this.llm;
    if (key === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'test-provider', model: 'test-model' }) };
    return undefined;
  },
  llm: { stream(request) { llmCalls.push(request); return (async function* () {
    yield { type: 'block-end', index: 0, block: { type: 'text', text: good } };
    yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  })(); } },
  inject() {},
};
apply(ctx);

const call = async (route, method = 'GET', body = null) => {
  let captured = 0, payload = '';
  const req = { on(ev, cb) { if (ev === 'end') cb(); }, headers: {}, url: PREFIX + route, method, destroy() {} };
  const res = { writeHead(c) { captured = c; }, end(p) { payload = p || ''; }, get headersSent() { return false; } };
  await handler(req, res);
  return { code: captured, json: payload ? JSON.parse(payload) : null };
};

test('POST /digests 全生命周期：created → completed，analysis 落盘，列表可见', async () => {
  const created = await call('/digests', 'POST', {});
  assert.equal(created.code, 200);
  assert.equal(created.json.ok, true);
  const taskId = created.json.task.taskId;
  assert.equal(created.json.task.scopeSnapshot.total, 3);
  for (let i = 0; i < 40; i += 1) {
    await new Promise((r) => setTimeout(r, 50));
    const st = await call('/digests/' + taskId);
    if (st.json.task.status !== 'queued' && st.json.task.status !== 'running') break;
  }
  const fin = await call('/digests/' + taskId);
  assert.equal(fin.json.task.status, 'completed', '假 llm 下应 completed');
  assert.equal(fin.json.task.batches.every((b) => b.state === 'done'), true);
  assert.ok(llmCalls.length > 0, '默认模型路由应用于摘要分析');
  assert.equal(llmCalls[0].provider, 'test-provider');
  assert.equal(llmCalls[0].model, 'test-model');
  const files = fs.readdirSync(path.join(tmpRoot, 'analysis'));
  assert.ok(files.length >= 3, 'analysis 已生成 ' + files.length);
  const list = await call('/digests');
  assert.ok(list.json.tasks.some((t) => t.taskId === taskId));
  // completed 后单飞行锁解锁
  const again = await call('/digests', 'POST', {});
  assert.equal(again.json.ok, true);
  for (let i = 0; i < 40; i += 1) {
    await new Promise((r) => setTimeout(r, 50));
    const st = await call('/digests/' + again.json.task.taskId);
    if (st.json.task.status !== 'queued' && st.json.task.status !== 'running') break;
  }
  const fin2 = await call('/digests/' + again.json.task.taskId);
  assert.equal(fin2.json.task.status, 'completed', '第二个任务也应完成');
  // 无 llm 宿主：任务明确 failed 不崩溃
  let h2 = null;
  apply({ effect(fn) { fn(); }, webServer: { register({ handler: h }) { h2 = h; return () => {}; } }, inject() {} });
  let captured = 0, payload = '';
  await h2(
    { on(ev, cb) { if (ev === 'end') cb(); }, headers: {}, url: PREFIX + '/digests', method: 'POST', destroy() {} },
    { writeHead(c) { captured = c; }, end(p) { payload = p || ''; }, get headersSent() { return false; } },
  );
  assert.equal(captured, 200);
  const noLlmId = JSON.parse(payload).task.taskId;
  for (let i = 0; i < 30; i += 1) {
    await new Promise((r) => setTimeout(r, 50));
    const st = await call('/digests/' + noLlmId);
    if (st.json.task.status !== 'queued' && st.json.task.status !== 'running') break;
  }
  const finNo = await call('/digests/' + noLlmId);
  assert.equal(finNo.json.task.status, 'failed', '无 llm 明确 failed');
});
