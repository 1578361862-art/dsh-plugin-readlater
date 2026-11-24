#!/usr/bin/env node
/** T-14 DigestionState 测试（D24/D25）。node --test test/digestion.test.mjs */

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createDigestion } from '../lib/digestion.js';

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'rl-dg-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return createDigestion({ root });
}

test('初始态 pending；applySuggestion 写建议', async (t) => {
  const dg = await setup(t);
  assert.deepEqual(dg.stateOf('a'), { status: 'pending' });
  const r = await dg.applySuggestion('a', 'read');
  assert.equal(r.applied, true);
  assert.equal(dg.stateOf('a').suggestedAction, 'read');
  assert.equal(dg.stateOf('a').status, 'pending');
});

test('D24：selectedAction 存在时重分析不覆盖建议', async (t) => {
  const dg = await setup(t);
  await dg.applySuggestion('a', 'read');
  await dg.selectAction('a', 'distill');
  const r = await dg.applySuggestion('a', 'drop');
  assert.equal(r.applied, false);
  assert.equal(dg.stateOf('a').suggestedAction, 'read', '建议未被覆盖');
  assert.equal(dg.stateOf('a').selectedAction, 'distill');
});

test('D24：completed/dismissed 不受重分析影响', async (t) => {
  const dg = await setup(t);
  await dg.selectAction('a', 'reference');
  await dg.confirmDone('a');
  assert.equal(dg.stateOf('a').status, 'completed');
  const r = await dg.applySuggestion('a', 'drop');
  assert.equal(r.applied, false);
});

test('转换表：distill 完成 → completed + outputRef；drop 完成 → dismissed', async (t) => {
  const dg = await setup(t);
  await dg.selectAction('a', 'distill');
  const s1 = await dg.confirmDone('a', { outputRef: 'vault/笔记.md' });
  assert.equal(s1.status, 'completed');
  assert.equal(s1.outputRef, 'vault/笔记.md');
  await dg.selectAction('b', 'drop');
  const s2 = await dg.confirmDone('b');
  assert.equal(s2.status, 'dismissed');
  assert.equal(s2.outputRef, undefined);
});

test('processing 未完成不可直接 confirmDone 二次；非法转换拒绝', async (t) => {
  const dg = await setup(t);
  await assert.rejects(() => dg.confirmDone('a'), /pending 不可确认完成/);
});

test('D25：dismissed 可撤销回 pending', async (t) => {
  const dg = await setup(t);
  await dg.selectAction('a', 'drop');
  await dg.confirmDone('a');
  const s = await dg.undismiss('a');
  assert.equal(s.status, 'pending');
  assert.equal(s.undoFrom, 'dismissed');
  // 保留 selectedAction 供回看
  assert.equal(s.selectedAction, 'drop');
});

test('snapshotAt：生成时点快照', async (t) => {
  const dg = await setup(t);
  await dg.applySuggestion('a', 'read');
  const snap = await dg.snapshotAt(['a', 'b']);
  assert.equal(snap.a.suggestedAction, 'read');
  assert.equal(snap.b.status, 'pending');
});

test('原子写：digestion.json 落盘且无 tmp 残留', async (t) => {
  const dg = await setup(t);
  await dg.applySuggestion('a', 'read');
  const raw = JSON.parse(await readFile(dg.fileOf(), 'utf8'));
  assert.equal(raw.a.suggestedAction, 'read');
  const { readdir } = await import('node:fs/promises');
  const files = await readdir(join(dg.fileOf(), '..'));
  assert.equal(files.some((f) => f.includes('.tmp-')), false);
});
