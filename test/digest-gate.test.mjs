#!/usr/bin/env node
/** T-09 统一校验闸口测试（D21：非法结果拒收不落库）。 */

import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { validateAnalysisRecord, commitAnalysisRecord, ACTIONS } from '../lib/digest-gate.js';
import { CATEGORIES } from '../lib/digest-analysis.js';

const good = {
  sourceId: 'xhs-abc123', analysisInputHash: 'a'.repeat(40), analysisVersion: 'v1',
  model: { provider: 'opencode-go', name: 'opencode-go/glm-5.3-flash' },
  evidenceLevel: 'full',
  output: { subject: 'X', gist: 'Y', categoryId: '效率工具', suggestedAction: 'read', confidence: 0.8 },
};

test('合法记录通过', () => {
  const r = validateAnalysisRecord(good, { categories: CATEGORIES });
  assert.equal(r.ok, true);
  assert.deepEqual(r.errors, []);
});

test('字段级拒收矩阵', () => {
  const cases = [
    [null, /不是对象/],
    [{ ...good, sourceId: '' }, /sourceId/],
    [{ ...good, analysisInputHash: 'xyz' }, /analysisInputHash/],
    [{ ...good, evidenceLevel: 'bogus' }, /evidenceLevel/],
    [{ ...good, output: { ...good.output, categoryId: '自创分类' } }, /固定枚举/],
    [{ ...good, output: { ...good.output, suggestedAction: 'auto-delete' } }, /suggestedAction/],
    [{ ...good, output: { ...good.output, confidence: 2 } }, /confidence/],
    [{ ...good, output: { ...good.output, gist: '长'.repeat(61) } }, /60 字/],
  ];
  for (const [input, re] of cases) {
    const r = validateAnalysisRecord(input, { categories: CATEGORIES });
    assert.equal(r.ok, false, '应拒收: ' + JSON.stringify(input).slice(0, 40));
    assert.match(r.errors.join(' '), re);
  }
});

test('failed 记录：允许无 output 但必须带 error', () => {
  const r1 = validateAnalysisRecord({ ...good, failed: true, error: 'boom', output: null });
  assert.equal(r1.ok, true);
  const r2 = validateAnalysisRecord({ ...good, failed: true, output: null });
  assert.equal(r2.ok, false);
  assert.match(r2.errors.join(' '), /error/);
});

test('commitAnalysisRecord：拒收不落库，通过才落盘', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'rl-gate-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bad = { ...good, output: { ...good.output, suggestedAction: 'nuke' } };
  const rBad = await commitAnalysisRecord({ dir, record: bad, categories: CATEGORIES });
  assert.equal(rBad.accepted, false);
  assert.equal((await readdir(dir)).length, 0, '拒收不落库');
  const rOk = await commitAnalysisRecord({ dir, record: good, categories: CATEGORIES });
  assert.equal(rOk.accepted, true);
  assert.equal((await readdir(dir)).length, 1);
});

test('动作枚举就是四类', () => {
  assert.deepEqual(ACTIONS, ['distill', 'read', 'reference', 'drop']);
});
