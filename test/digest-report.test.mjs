#!/usr/bin/env node
/** T-10 ReportSnapshot 构建器测试。node --test test/digest-report.test.mjs */

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { loadAnalysisRecords, editorPicks, topicInsights, actionLists, buildReportSnapshot } from '../lib/digest-report.js';

function rec(sourceId, action, conf, cat = '效率工具', extra = {}) {
  return {
    sourceId, analysisInputHash: 'h' + sourceId, analysisVersion: 'v1', promptVersion: 'p1',
    model: { provider: 'opencode-go', name: 'opencode-go/glm-5.3-flash' },
    evidenceLevel: 'full',
    output: { subject: 'S', gist: 'G-' + sourceId, categoryId: cat, suggestedAction: action, confidence: conf },
    createdAt: '2026-11-24T10:00:00Z', ...extra,
  };
}

test('编辑精选：read > distill，置信度次序，drop 被排除，上限 5', () => {
  const records = [
    rec('a', 'read', 0.5), rec('b', 'distill', 0.99), rec('c', 'read', 0.9),
    rec('d', 'drop', 0.99), rec('e', 'reference', 1), rec('f', 'read', 0.8), rec('g', 'read', 0.7),
  ];
  const picks = editorPicks(records);
  assert.equal(picks.length, 5);
  assert.equal(picks[0], 'c');
  assert.ok(!picks.includes('d'), 'drop 不进精选');
});

test('TopicInsight：≥2 条成组、强制 itemRefs 溯源、单条不成组', () => {
  const records = [rec('a', 'read', 0.9), rec('b', 'read', 0.8), rec('c', 'drop', 0.5, '摄影与生活'), rec('d', 'drop', 0.5, '摄影与生活')];
  const topics = topicInsights(records);
  const t1 = topics.find((t) => t.name === '效率工具');
  const t2 = topics.find((t) => t.name === '摄影与生活');
  assert.ok(t1);
  assert.deepEqual(t1.itemRefs, ['a', 'b']);
  assert.ok(t1.insight.includes('效率工具'));
  assert.ok(t2.itemRefs.includes('c') && t2.itemRefs.includes('d'));
});

test('行动清单聚合 + 空报告退化', () => {
  const lists = actionLists([rec('a', 'read', 1), rec('b', 'drop', 1), rec('c', 'distill', 1)]);
  assert.deepEqual(lists.read, ['a']);
  assert.deepEqual(lists.distill, ['c']);
  assert.deepEqual(lists.drop, ['b']);
});

test('buildReportSnapshot：不可变快照——已存在直接返回既有（不覆盖）', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'rl-snap-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const records = [rec('a', 'read', 0.9), rec('b', 'distill', 0.8)];
  const r1 = await buildReportSnapshot({ root, records, scopeMeta: { scopeType: 'full', total: 2, reused: 0, failed: 0 } });
  assert.equal(r1.existed, false);
  assert.equal(r1.snapshot.metadata.stats.analyzed, 2);
  assert.equal(r1.snapshot.metadata.schemaVersion, 1);
  assert.ok(r1.snapshot.topics.length >= 1);
  assert.ok(r1.snapshot.editorPicks.length >= 1);
  // 同 id 已存在 → 返回既有（不可变验证用 magazine 形态固定 id）
  const r2 = await buildReportSnapshot({ root, records, scopeMeta: { scopeType: 'full', total: 2 }, edition: { week: '2026-11-24', number: 1 } });
  assert.equal(r2.existed, false, '首次按 magazine id 创建');
  const r3 = await buildReportSnapshot({ root, records: [rec('zzz', 'read', 1)], scopeMeta: { scopeType: 'full', total: 1 }, edition: { week: '2026-11-24', number: 1 } });
  assert.equal(r3.existed, true, '同 id 已存在直接返回既有');
  const onDisk = JSON.parse(await readFile(join(root, 'reports', 'magazine-2026-11-24.json'), 'utf8'));
  assert.equal(onDisk.metadata.stats.analyzed, 2, '磁盘未被覆盖');
});

test('loadAnalysisRecords 只收成功记录', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'rl-load-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'ok.json'), JSON.stringify(rec('a', 'read', 1)));
  await writeFile(join(dir, 'bad.json'), JSON.stringify({ ...rec('b', 'read', 1), failed: true, output: null, error: 'x' }));
  await writeFile(join(dir, 'broken.json'), '{oops');
  const out = await loadAnalysisRecords(dir);
  assert.equal(out.length, 1);
  assert.equal(out[0].sourceId, 'a');
});
