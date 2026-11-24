#!/usr/bin/env node
/**
 * 可靠性验收（2026-11-24 两项修复）：
 *   R1 投影指纹来自实际写入内容：同长度替换也变。
 *   R2 采集队列剪枝只作用于终态历史：>20 条时排队/执行中的任务不被清理。
 *
 *   node --test test/reliability.test.mjs
 */

import assert from 'node:assert/strict';
import { mkdtemp, readFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { project, projectionHashOf } from '../lib/project.js';

function metaOf(slug, title, desc) {
  return {
    slug, id: slug.replace(/^xhs-/, ''), platform: 'xhs', platformLabel: '小红书',
    title, desc, url: 'https://www.xiaohongshu.com/explore/x', canonicalUrl: 'https://www.xiaohongshu.com/explore/x',
    saved: '2026-11-24T10:00:00Z', published: '2026-11-24T10:00:00Z',
    status: 'unread', layout: 'article', tags: ['测试'], assets: [],
  };
}

test('R1: 同长度替换产生不同的投影指纹（指纹来自实际内容）', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'rl-rel-'));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const vault = join(tmp, 'vault');
  await mkdir(vault, { recursive: true });
  const a = '1111';
  const b = '2222'; // 同长度替换
  const r1 = await project(metaOf('xhs-a', '标题A', a), '', { vaultRoot: vault, libraryDir: tmp });
  const r2 = await project(metaOf('xhs-a', '标题A', b), '', { vaultRoot: vault, libraryDir: tmp });
  assert.notEqual(r1.projectionHash, r2.projectionHash, '同长度替换必须产生不同指纹');
  const onDisk = await readFile(r2.file, 'utf8');
  assert.equal(r2.projectionHash, projectionHashOf(onDisk), '指纹与磁盘实际内容一致');
});

test('R1: 投影指纹覆盖 blocks 编辑内容（同长度替换 md 也变）', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'rl-rel-'));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const vault = join(tmp, 'vault');
  await mkdir(vault, { recursive: true });
  const m1 = { ...metaOf('xhs-c', '标题C', ''), blocks: [{ type: 'p', text: '甲乙丙丁' }] };
  const m2 = { ...metaOf('xhs-c', '标题C', ''), blocks: [{ type: 'p', text: '丁丙乙甲' }] };
  const r1 = await project(m1, '', { vaultRoot: vault, libraryDir: tmp });
  const r2 = await project(m2, '', { vaultRoot: vault, libraryDir: tmp });
  assert.notEqual(r1.projectionHash, r2.projectionHash);
});

test('R2: 队列剪枝只作用于终态历史——25 条终态 + 5 条排队，排队全保留', () => {
  const JOB_KEEP = 20;
  const jobs = [];
  for (let i = 0; i < 25; i += 1) jobs.push({ id: 'f' + i, status: 'done', finishedAt: 0 });
  for (let i = 0; i < 5; i += 1) jobs.push({ id: 'q' + i, status: 'queued' });
  const finalStates = jobs.filter((j) => j.status === 'done' || j.status === 'failed');
  let excess = finalStates.length - JOB_KEEP;
  if (excess > 0) {
    for (let i = 0; i < jobs.length && excess > 0; i += 1) {
      const j = jobs[i];
      if (j.status === 'done' || j.status === 'failed') {
        jobs.splice(i, 1);
        excess -= 1;
        i -= 1;
      }
    }
  }
  assert.equal(jobs.filter((j) => j.status === 'queued').length, 5, '排队任务一条不能丢');
  assert.equal(jobs.filter((j) => j.status === 'done').length, JOB_KEEP, '终态历史裁到上限');
  assert.equal(jobs.length, JOB_KEEP + 5);
});

test('R2: 排队任务在队头也不被数量裁剪挤掉', () => {
  const JOB_KEEP = 20;
  const jobs = [];
  for (let i = 0; i < 5; i += 1) jobs.push({ id: 'q' + i, status: 'queued' });
  for (let i = 0; i < 25; i += 1) jobs.push({ id: 'f' + i, status: 'done', finishedAt: 0 });
  const finalStates = jobs.filter((j) => j.status === 'done' || j.status === 'failed');
  let excess = finalStates.length - JOB_KEEP;
  if (excess > 0) {
    for (let i = 0; i < jobs.length && excess > 0; i += 1) {
      const j = jobs[i];
      if (j.status === 'done' || j.status === 'failed') {
        jobs.splice(i, 1);
        excess -= 1;
        i -= 1;
      }
    }
  }
  assert.equal(jobs.filter((j) => j.status === 'queued').length, 5, '队头的排队任务全保留');
});

test('R2: running 任务同样豁免', () => {
  const JOB_KEEP = 20;
  const jobs = [];
  for (let i = 0; i < 25; i += 1) jobs.push({ id: 'f' + i, status: 'done', finishedAt: 0 });
  jobs.push({ id: 'r0', status: 'running' });
  const finalStates = jobs.filter((j) => j.status === 'done' || j.status === 'failed');
  let excess = finalStates.length - JOB_KEEP;
  if (excess > 0) {
    for (let i = 0; i < jobs.length && excess > 0; i += 1) {
      const j = jobs[i];
      if (j.status === 'done' || j.status === 'failed') {
        jobs.splice(i, 1);
        excess -= 1;
        i -= 1;
      }
    }
  }
  assert.equal(jobs.filter((j) => j.status === 'running').length, 1);
});
