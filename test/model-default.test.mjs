#!/usr/bin/env node
/** 摘要分析器跟随宿主的默认模型（agentDefaultModel），不指定具体模型。 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'readlater-model-default-'));
process.env.READLATER_ROOT = tmpRoot;

const { apply, PREFIX } = await import('../lib/index.js');
const { createStore, slugOf } = await import('../lib/store.js');

const store = createStore(tmpRoot);
const slug = slugOf('xhs', 'b'.repeat(20));
await store.save({ slug, id: 'b'.repeat(20), platform: 'xhs', platformLabel: '小红书',
  title: '默认模型测试', desc: '正文'.repeat(300), url: 'https://x.com/model-default', canonicalUrl: 'https://x.com/model-default',
  saved: '2026-11-24T10:00:00Z', status: 'unread', layout: 'article', tags: ['t'], assets: [], hasBody: false });

let handler = null;
let selection = { provider: 'first-provider', model: 'first-model' };
const llmCalls = [];
const good = JSON.stringify({ subject: 'S', gist: 'G', category: '效率工具', suggestedAction: 'read', confidence: 0.9 });
const ctx = {
  effect(fn) { fn(); },
  webServer: { register({ handler: h }) { handler = h; return () => {}; } },
  get(key) {
    if (key === 'llm') return this.llm;
    if (key === 'agentDefaultModel') return { currentSelection: () => selection };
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

test('默认模型就绪状态与调用路由都跟着 agentDefaultModel 走', async () => {
  const ready = await call('/digests');
  assert.equal(ready.json.analyzerReady, true, '有默认模型时分析器就绪');

  selection = null;
  const notReady = await call('/digests');
  assert.equal(notReady.json.analyzerReady, false, '没有默认模型时分析器不就绪');

  selection = { provider: 'first-provider', model: 'first-model' };
  const created = await call('/digests', 'POST', {});
  assert.equal(created.json.ok, true);
  const taskId = created.json.task.taskId;
  for (let i = 0; i < 40; i += 1) {
    await new Promise((r) => setTimeout(r, 50));
    const st = await call('/digests/' + taskId);
    if (st.json.task.status !== 'queued' && st.json.task.status !== 'running') break;
  }
  const fin = await call('/digests/' + taskId);
  assert.equal(fin.json.task.status, 'completed');
  assert.ok(llmCalls.length > 0);
  assert.equal(llmCalls[0].provider, 'first-provider');
  assert.equal(llmCalls[0].model, 'first-model');
});
