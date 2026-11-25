#!/usr/bin/env node
/** T-16 投影手改保护测试。 */

import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { project, projectionHashOf } from '../lib/project.js';

function metaOf(slug, title, desc, extra = {}) {
  return {
    slug, id: slug.replace(/^xhs-/, ''), platform: 'xhs', platformLabel: '小红书',
    title, desc, url: 'https://x.com/x', canonicalUrl: 'https://x.com/x',
    saved: '2026-11-24T10:00:00Z', published: '2026-11-24T10:00:00Z',
    status: 'unread', layout: 'article', tags: ['t'], assets: [], ...extra,
  };
}

async function vault(t) {
  const tmp = await mkdtemp(join(tmpdir(), 'rl-guard-'));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const root = join(tmp, 'vault');
  await mkdir(root, { recursive: true });
  return { tmp, root };
}

test('首次投影建立基线（无 projectionHash 时视为无冲突）', async (t) => {
  const { tmp, root } = await vault(t);
  const r = await project(metaOf('xhs-g1', '标题', '正文'), '', { vaultRoot: root, libraryDir: tmp });
  assert.equal(!!r.conflict, false);
  assert.ok(r.projectionHash);
});

test('未手改时重复投影正常更新', async (t) => {
  const { tmp, root } = await vault(t);
  const m1 = metaOf('xhs-g2', '标题', '第一版');
  const r1 = await project(m1, '', { vaultRoot: root, libraryDir: tmp });
  // 用 r1 的指纹作为基线，内容变化后重投
  const m2 = metaOf('xhs-g2', '标题', '第二版', { projectionHash: r1.projectionHash });
  const r2 = await project(m2, '', { vaultRoot: root, libraryDir: tmp });
  assert.equal(!!r2.conflict, false, '基线匹配 → 允许覆盖');
  const onDisk = await readFile(r2.file, 'utf8');
  assert.ok(onDisk.includes('第二版'));
});

test('用户手改后被拒，磁盘内容保留', async (t) => {
  const { tmp, root } = await vault(t);
  const m1 = metaOf('xhs-g3', '标题', '原始正文');
  const r1 = await project(m1, '', { vaultRoot: root, libraryDir: tmp });
  // 用户手改笔记
  await writeFile(r1.file, r1.md + '\n用户手动加的一段。\n', 'utf8');
  const handEdited = await readFile(r1.file, 'utf8');
  // 再投影：基线是 r1.projectionHash，磁盘已变 → 冲突
  const m2 = metaOf('xhs-g3', '标题', '本地编辑后的正文', { projectionHash: r1.projectionHash });
  const r2 = await project(m2, '', { vaultRoot: root, libraryDir: tmp });
  assert.equal(r2.conflict, true, '手改应被识别');
  assert.equal(r2.diskHash, projectionHashOf(handEdited));
  const after = await readFile(r1.file, 'utf8');
  assert.equal(after, handEdited, '磁盘内容未被覆盖');
});

test('冲突解除：用户把笔记还原/重新同步后可以继续', async (t) => {
  const { tmp, root } = await vault(t);
  const m1 = metaOf('xhs-g4', '标题', 'A');
  const r1 = await project(m1, '', { vaultRoot: root, libraryDir: tmp });
  await writeFile(r1.file, r1.md + '手改', 'utf8');
  const m2 = metaOf('xhs-g4', '标题', 'B', { projectionHash: r1.projectionHash });
  const r2 = await project(m2, '', { vaultRoot: root, libraryDir: tmp });
  assert.equal(r2.conflict, true);
  // 以磁盘现状为新基线后再投影
  const m3 = metaOf('xhs-g4', '标题', 'C', { projectionHash: r2.diskHash });
  const r3 = await project(m3, '', { vaultRoot: root, libraryDir: tmp });
  assert.equal(!!r3.conflict, false, '基线更新后可覆盖');
  const finalMd = await readFile(r3.file, 'utf8');
  assert.equal(r3.projectionHash, projectionHashOf(finalMd));
});
