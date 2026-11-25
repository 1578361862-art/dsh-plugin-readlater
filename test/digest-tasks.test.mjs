#!/usr/bin/env node
/**
 * T-07 任务体系隔离测试（node --test）。
 * 覆盖：scopeSnapshot 冻结与校验 / 批次双限制 / 检查点续跑 / interrupted 恢复 / 单飞行锁 / 取消 / 失败批重试 / 原子写。
 */

import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createDigestTasks } from '../lib/digest-tasks.js';

function slugsOf(n) {
  return Array.from({ length: n }, (_, i) => ({ sourceId: 'xhs-' + String(i).padStart(4, '0'), inputChars: 300 }));
}

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'rl-digest-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('创建任务：scopeSnapshot 冻结 + 批次切成 20/批', async (t) => {
  const root = await setup(t);
  const dts = createDigestTasks({ root, executor: async () => ({}) });
  const task = await dts.create({
    scopeType: 'full',
    scopeSnapshot: { from: '2026-05-01', to: '2026-11-24', slugs: slugsOf(45) },
  });
  assert.equal(task.scopeSnapshot.total, 45);
  assert.equal(task.batches.length, 3);
  assert.deepEqual(task.batches.map((b) => b.slugs.length), [20, 20, 5]);
  // 快照冻结：改入参不影响任务
  const snap = task.scopeSnapshot;
  snap.slugs.pop();
  assert.equal(task.scopeSnapshot.total, 45);
});

test('批次字符预算：单批超预算条目滑到下一批', async (t) => {
  const root = await setup(t);
  const dts = createDigestTasks({ root, executor: async () => ({}) });
  const task = await dts.create({
    scopeSnapshot: { slugs: [
      { sourceId: 'a', inputChars: 9000 }, { sourceId: 'b', inputChars: 9000 }, { sourceId: 'c', inputChars: 300 },
    ] },
    batchSize: 3, maxChars: 12000,
  });
  assert.equal(task.batches.length, 2);
  // 贪心：a(9K) 装下后 c(300) 仍 ≤12K，b(9K) 溢出滑到下一批
  assert.deepEqual(task.batches[0].slugs, ['a', 'c']);
  assert.deepEqual(task.batches[1].slugs, ['b']);
});

test('单飞行锁：已有未完结任务时拒绝创建', async (t) => {
  const root = await setup(t);
  // 门控：任务真正跑起来（执行器已进入）之后再断言锁生效，不靠 10ms 定时器赌时序
  let release;
  const gate = new Promise((r) => { release = r; });
  let entered = false;
  const dts = createDigestTasks({ root, executor: async () => { entered = true; await gate; return {}; } });
  const p = dts.create({ scopeSnapshot: { slugs: slugsOf(3) } }).then((task) => dts.run(task.taskId));
  await waitFor(() => entered);
  await assert.rejects(() => dts.create({ scopeSnapshot: { slugs: slugsOf(2) } }), /单飞行锁/);
  release();
  await p;
});

test('运行到完成：批次检查点落盘，逐批更新', async (t) => {
  const root = await setup(t);
  const done = [];
  const dts = createDigestTasks({ root, executor: async ({ batch }) => { done.push(batch.index); return { summary: 'batch-' + batch.index }; } });
  const task = await dts.create({ scopeSnapshot: { slugs: slugsOf(3) }, batchSize: 1 });
  const fin = await dts.run(task.taskId);
  assert.equal(fin.status, 'completed');
  assert.equal(fin.progress.done, 3);
  assert.deepEqual(done, [0, 1, 2]);
  const onDisk = JSON.parse(await readFile(join(root, 'tasks', task.taskId + '.json'), 'utf8'));
  assert.equal(onDisk.status, 'completed');
  assert.equal(onDisk.batches.every((b) => b.state === 'done'), true);
});

test('失败批不连坐：其余批继续，终态 failed，可 retryBatch 补跑', async (t) => {
  const root = await setup(t);
  let attempts = 0;
  const dts = createDigestTasks({ root, executor: async ({ batch }) => {
    attempts += 1;
    if (batch.index === 1 && attempts <= 2) throw new Error('boom');
    return {};
  } });
  const task = await dts.create({ scopeSnapshot: { slugs: slugsOf(3) }, batchSize: 1 });
  const fin = await dts.run(task.taskId);
  assert.equal(fin.status, 'failed');
  assert.equal(fin.batches.find((b) => b.index === 1).state, 'failed');
  assert.equal(fin.batches.filter((b) => b.state === 'done').length, 2);
  // 重试失败批：这次成功
  const fin2 = await dts.retryBatch(task.taskId, 1);
  assert.equal(fin2.status, 'completed');
  assert.equal(fin2.batches.every((b) => b.state === 'done'), true);
});

/** 轮询等待条件成立（用于替代墙钟 sleep，避免并发负载下定时器滑动导致偶发失败）。 */
async function waitFor(cond, timeoutMs = 2000) {
  const at = Date.now();
  while (Date.now() - at < timeoutMs) {
    if (cond()) return true;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('waitFor 超时');
}

test('取消：协作式在批间生效，终态 cancelled', async (t) => {
  const root = await setup(t);
  // 门控式执行器：第一批卡住直到测试放行。
  // 这样「取消发生在第一批执行中」是确定事件，不再依赖 30ms 定时器跑赢 80ms 的执行时间
  // （并发跑全量时定时器会滑到任务完成之后，曾导致 12 次里 3 次误报）。
  let release;
  const gate = new Promise((r) => { release = r; });
  let entered = 0;
  const dts = createDigestTasks({
    root,
    executor: async () => {
      entered += 1;
      if (entered === 1) await gate;
      return {};
    },
  });
  const task = await dts.create({ scopeSnapshot: { slugs: slugsOf(4) }, batchSize: 1 });
  const p = dts.run(task.taskId);
  await waitFor(() => entered > 0);
  await dts.cancel(task.taskId);
  release();
  const fin = await p;
  assert.equal(fin.status, 'cancelled');
  const onDisk = JSON.parse(await readFile(join(root, 'tasks', task.taskId + '.json'), 'utf8'));
  assert.equal(onDisk.status, 'cancelled');
});

test('interrupted 恢复：伪造 running 任务 → recover 标记 → resume 续跑已完成批不重复', async (t) => {
  const root = await setup(t);
  const dts = createDigestTasks({ root, executor: async () => ({}) });
  // 手工造一个「宿主死亡」现场：批 0 已 done，状态 running
  const fs = await import('node:fs/promises');
  const dir = join(root, 'tasks');
  await fs.mkdir(dir, { recursive: true });
  const dead = { taskId: 'digest-dead', type: 'digest', status: 'running',
    scopeSnapshot: { total: 3 }, batchSize: 1, maxChars: 12000,
    batches: [{ index: 0, slugs: ['a'], state: 'done' }, { index: 1, slugs: ['b'], state: 'pending' }, { index: 2, slugs: ['c'], state: 'pending' }],
    progress: { done: 1, total: 3 }, attempts: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  await fs.writeFile(join(dir, 'digest-dead.json'), JSON.stringify(dead));
  const recovered = await dts.recover();
  assert.deepEqual(recovered, ['digest-dead']);
  const t2 = await dts.readTask('digest-dead');
  assert.equal(t2.status, 'interrupted');
  // 续跑：批 0 不重复执行（executor 记账）
  const ran = [];
  const dts2 = createDigestTasks({ root, executor: async ({ batch }) => { ran.push(batch.index); return {}; } });
  const fin = await dts2.resume('digest-dead');
  assert.equal(fin.status, 'completed');
  assert.deepEqual(ran, [1, 2], '已完成批被检查点跳过');
});

test('原子写：目录内无 .tmp- 残留', async (t) => {
  const root = await setup(t);
  const dts = createDigestTasks({ root, executor: async () => ({}) });
  const task = await dts.create({ scopeSnapshot: { slugs: slugsOf(2) } });
  await dts.run(task.taskId);
  const files = await readdir(join(root, 'tasks'));
  assert.equal(files.some((f) => f.includes('.tmp-')), false);
});

test('scopeSnapshot.total 不一致直接拒绝（D15 前置）', async (t) => {
  const root = await setup(t);
  const dts = createDigestTasks({ root, executor: async () => ({}) });
  await assert.rejects(
    () => dts.create({ scopeSnapshot: { total: 10, slugs: slugsOf(3) } }),
    /不一致/,
  );
});
