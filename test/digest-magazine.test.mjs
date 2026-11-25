#!/usr/bin/env node
/** T-10/13 集成：AnalysisRecord 存在时合刊 digest 域带编辑精选与行动清单。 */

import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createMagazine } from '../lib/magazine.js';

function mkRecord(sourceId, action, cat, conf) {
  return {
    sourceId, analysisInputHash: 'h' + sourceId, analysisVersion: 'v1', promptVersion: 'p1',
    model: { provider: 'opencode-go', name: 'opencode-go/glm-5.3-flash' },
    evidenceLevel: 'full',
    output: { subject: 'S', gist: '一句话-' + sourceId, categoryId: cat, suggestedAction: action, confidence: conf },
    createdAt: '2026-11-24T09:00:00Z',
  };
}

test('合刊出刊时挂接 digest 域（编辑精选 + 行动清单 + 主题）', async (t) => {
  const storeRoot = await mkdtemp(join(tmpdir(), 'rl-magdg-'));
  t.after(() => rm(storeRoot, { recursive: true, force: true }));
  const analysisDir = join(storeRoot, 'analysis');
  await mkdir(analysisDir, { recursive: true });
  // 写三条分析记录（两条同主题 → 会形成 TopicInsight）
  for (const r of [mkRecord('xhs-1', 'read', '效率工具', 0.9), mkRecord('xhs-2', 'distill', '效率工具', 0.7), mkRecord('xhs-3', 'drop', '摄影与生活', 0.4)]) {
    await writeFile(join(analysisDir, r.sourceId + '--' + r.analysisInputHash.slice(0, 8) + '.json'), JSON.stringify(r));
  }
  const root = join(storeRoot, 'reports', 'weekly-magazine');
  const article = { kind: 'article', id: 'xhs-1', title: '条目一', summary: '摘要', href: 'https://x.com/1', saved: '2026-11-24T08:00:00Z', topics: ['效率'] };
  const magazine = createMagazine({
    root,
    articles: async () => [article],
    repositories: async () => [],
    projects: async () => [],
  });
  const issue = await magazine.publish(new Date(2026, 10, 24, 10));
  assert.ok(issue.digest, 'digest 域已挂接');
  assert.ok(issue.digest.editorPicks.length >= 1, '编辑精选非空');
  assert.ok(issue.digest.topics.some((t2) => t2.name === '效率工具' && t2.count === 2), '主题聚合正确');
  assert.ok(issue.digest.actionLists.read.length === 1);
  assert.ok(issue.digest.actionLists.distill.length === 1);
  assert.ok(issue.digest.actionLists.drop.length === 1);
  // 条目带 gist 与 jump，供面板渲染
  const pick = issue.digest.editorPicks[0];
  assert.ok(pick.gist);
  assert.ok(pick.jump && pick.jump.kind);
});

test('无分析记录时合刊照常出刊且不带 digest 域（优雅退化）', async (t) => {
  const storeRoot = await mkdtemp(join(tmpdir(), 'rl-magdg2-'));
  t.after(() => rm(storeRoot, { recursive: true, force: true }));
  const root = join(storeRoot, 'reports', 'weekly-magazine');
  const magazine = createMagazine({
    root,
    articles: async () => [{ kind: 'article', id: 'a1', title: 'T', summary: 'S', href: 'https://x.com/a', saved: '2026-11-24T08:00:00Z' }],
    repositories: async () => [],
    projects: async () => [],
  });
  const issue = await magazine.publish(new Date(2026, 10, 24, 10));
  assert.equal(issue.digest, undefined, '无分析记录不挂 digest');
  assert.ok(issue.sections.length >= 1, '合刊正文不受影响');
});
