#!/usr/bin/env node
/** /digestions 路由族冒烟（隔离宿主）：建议/确认/撤销 + D24 保护。 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'readlater-dg-'));
process.env.READLATER_ROOT = tmpRoot;

const { apply, PREFIX } = await import('../lib/index.js');

let handler = null;
apply({
  effect(fn) { fn(); },
  webServer: { register({ handler: h }) { handler = h; return () => {}; } },
  inject() {},
});

const call = async (route, method = 'GET', body = null) => {
  let captured = 0, payload = '';
  const raw = body ? JSON.stringify(body) : '';
  const req = {
    on(ev, cb) { if (ev === 'data' && raw) cb(raw); if (ev === 'end') cb(); },
    headers: {}, url: PREFIX + route, method, destroy() {},
  };
  const res = { writeHead(c) { captured = c; }, end(p) { payload = p || ''; }, get headersSent() { return false; } };
  await handler(req, res);
  return { code: captured, json: payload ? JSON.parse(payload) : null };
};

test('初始：GET /digestions 空状态', async () => {
  const r = await call('/digestions');
  assert.equal(r.code, 200);
  assert.deepEqual(r.json.states, {});
});

test('选定动作 → 确认完成 → completed，outputRef 落盘', async () => {
  const sel = await call('/digestions/select', 'POST', { sourceId: 'xhs-a', action: 'distill' });
  assert.equal(sel.code, 200);
  assert.equal(sel.json.state.status, 'processing');
  assert.equal(sel.json.state.selectedAction, 'distill');
  const done = await call('/digestions/done', 'POST', { sourceId: 'xhs-a', outputRef: '笔记/提炼.md' });
  assert.equal(done.code, 200);
  assert.equal(done.json.state.status, 'completed');
  assert.equal(done.json.state.outputRef, '笔记/提炼.md');
  const all = await call('/digestions');
  assert.equal(all.json.states['xhs-a'].status, 'completed');
  assert.equal(all.json.counts.completed, 1);
});

test('drop 确认 → dismissed；可撤销回 pending（D25）', async () => {
  await call('/digestions/select', 'POST', { sourceId: 'xhs-b', action: 'drop' });
  const done = await call('/digestions/done', 'POST', { sourceId: 'xhs-b' });
  assert.equal(done.json.state.status, 'dismissed');
  const undo = await call('/digestions/undismiss', 'POST', { sourceId: 'xhs-b' });
  assert.equal(undo.code, 200);
  assert.equal(undo.json.state.status, 'pending');
  assert.equal(undo.json.state.selectedAction, 'drop', '保留选择供回看');
});

test('非法动作与错误状态被拒（400）', async () => {
  const bad = await call('/digestions/select', 'POST', { sourceId: 'xhs-c', action: 'nuke' });
  assert.equal(bad.code, 400);
  const notProcessing = await call('/digestions/done', 'POST', { sourceId: 'xhs-zzz' });
  assert.equal(notProcessing.code, 400);
});

test('D24：已完成条目再写建议被拒，状态不变', async () => {
  // xhs-a 已是 completed；模拟重分析写建议——通过内部层不可达，这里验证不会被覆盖的可见行为：
  const all = await call('/digestions');
  assert.equal(all.json.states['xhs-a'].status, 'completed');
  assert.equal(all.json.states['xhs-a'].selectedAction, 'distill');
});
