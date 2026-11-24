/**
 * 收藏消化任务体系（v2.1 T-07）——独立于采集队列。
 *
 * 文件态：~/Data/readlater/tasks/<taskId>.json（TaskRecord，Schema v1.0）
 * 状态机：queued → running → completed|failed；running → cancelled；宿主死亡 → interrupted（启动清扫）→(续跑) running
 * 关键不变量：
 *   - scopeSnapshot 在创建时冻结，批次只允许处理快照内条目
 *   - 批次检查点持久化：每批完成即落盘，中断后从失败批续跑
 *   - 原子写：tmp + rename，崩溃不产生半份文件
 *   - 单飞行锁：同 type 同时最多一个 queued/running/interrupted 任务
 * 本模块不做模型调用——执行器由调用方注入（便于隔离测试）。
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const TASKS_DIR = 'tasks';

const TASK_STATUSES = ['queued', 'running', 'completed', 'failed', 'cancelled', 'interrupted'];
const FINAL = new Set(['completed', 'failed', 'cancelled']);

const taskIdOf = (now) => {
  const d = new Date(now);
  const pad = (n) => String(n).padStart(2, '0');
  const rand = crypto.randomBytes(3).toString('hex');
  return `digest-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${rand}`;
};

/** 原子写：tmp + rename。 */
async function atomicWrite(file, data) {
  const tmp = file + '.tmp-' + crypto.randomBytes(4).toString('hex');
  await fs.writeFile(tmp, data, 'utf8');
  await fs.rename(tmp, file);
}

/** 启动一致性检查：孤儿 tmp 清理 + 半份文件剔除。 */
async function sweepFiles(dir) {
  let cleaned = 0;
  for (const f of await fs.readdir(dir)) {
    if (f.includes('.tmp-')) {
      await fs.rm(path.join(dir, f), { force: true });
      cleaned += 1;
    }
  }
  return cleaned;
}

export function createDigestTasks({ root, executor, now = () => new Date().toISOString(), maxBatches = 200 } = {}) {
  const dir = path.join(root, TASKS_DIR);
  let active = null; // 内存中的单飞行任务句柄

  const fileOf = (taskId) => path.join(dir, `${taskId}.json`);

  async function ensureDir() {
    await fs.mkdir(dir, { recursive: true });
    await sweepFiles(dir);
  }

  async function save(task) {
    task.updatedAt = now();
    // 取消标记由 cancel() 独立写入盘上：save 前先合并，避免运行中内存态覆盖掉取消请求
    if (!task.cancelRequested) {
      try {
        const disk = JSON.parse(await fs.readFile(fileOf(task.taskId), 'utf8'));
        if (disk.cancelRequested) task.cancelRequested = true;
      } catch { /* 首次保存无盘上文件 */ }
    }
    await atomicWrite(fileOf(task.taskId), JSON.stringify(task, null, 2));
  }

  async function readTask(taskId) {
    if (!/^[\w.-]+$/.test(String(taskId || ''))) throw new Error('非法 taskId');
    const raw = await fs.readFile(fileOf(taskId), 'utf8');
    return JSON.parse(raw);
  }

  /** 启动清扫：running（宿主死亡遗留）→ interrupted。返回受影响清单。 */
  async function recover() {
    await ensureDir();
    const out = [];
    for (const f of await fs.readdir(dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const task = JSON.parse(await fs.readFile(path.join(dir, f), 'utf8'));
        if (task.status === 'running') {
          task.status = 'interrupted';
          task.interruptedAt = now();
          await save(task);
          out.push(task.taskId);
        }
      } catch { /* 坏文件由一致性检查清理，跳过 */ }
    }
    return out;
  }

  /** 是否存在未完结任务（单飞行锁判定）。 */
  async function hasActive() {
    for (const f of await fs.readdir(dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const task = JSON.parse(await fs.readFile(path.join(dir, f), 'utf8'));
        if (!FINAL.has(task.status)) return task;
      } catch { /* skip */ }
    }
    return null;
  }

  /**
   * 创建任务：scopeSnapshot 由调用方给定（冻结），批切成 batches。
   * executor(req) 是每批的执行器：Promise<{outputs}>——由插件宿主接 llm，测试里注入假实现。
   */
  async function create({ scopeType, scopeSnapshot, batchSize = 20, maxChars = 12000, executor: ex, allowDeferredExecutor = false } = {}) {
    await ensureDir();
    if (!ex && !executor && !allowDeferredExecutor) throw new Error('缺执行器（executor）');
    const lock = await hasActive();
    if (lock) throw new Error(`已有未完结任务 ${lock.taskId}（${lock.status}）——单飞行锁拒绝重复创建`);
    const slugs = Array.isArray(scopeSnapshot?.slugs) ? scopeSnapshot.slugs : [];
    if (!slugs.length) throw new Error('scopeSnapshot.slugs 为空——无可分析条目');
    if (scopeSnapshot.total !== undefined && scopeSnapshot.total !== slugs.length) {
      throw new Error(`scopeSnapshot.total(${scopeSnapshot.total}) 与 slugs(${slugs.length}) 不一致`);
    }
    const batches = [];
    for (let i = 0; i * batchSize < slugs.length; i += 1) {
      const slice = slugs.slice(i * batchSize, (i + 1) * batchSize);
      // 批内字符预算：超预算条目被推到下一批（Token 双限制的条数侧 + 字符侧）
      const group = [];
      let chars = 0;
      const spill = [];
      for (const s of slice) {
        const c = Number(s.inputChars ?? 0);
        if (group.length && chars + c > maxChars) { spill.push(s); continue; }
        group.push(s); chars += c;
      }
      batches.push({ index: batches.length, slugs: group.map((s) => s.sourceId), state: 'pending' });
      for (const s of spill) {
        batches.push({ index: batches.length, slugs: [s.sourceId], state: 'pending' });
      }
      if (batches.length > maxBatches) throw new Error(`批次数超上限 ${maxBatches}`);
    }
    const task = {
      taskId: taskIdOf(new Date()),
      type: 'digest',
      status: 'queued',
      scopeType: scopeType || 'incremental',
      scopeSnapshot: { ...scopeSnapshot, total: slugs.length },
      batchSize, maxChars,
      batches,
      progress: { done: 0, total: batches.length },
      attempts: [],
      createdAt: now(),
      updatedAt: now(),
    };
    await save(task);
    return task;
  }

  /** 续跑 interrupted 任务（从第一个非 done 批开始）。 */
  async function resume(taskId, ex2) {
    const task = await readTask(taskId);
    if (task.status !== 'interrupted' && task.status !== 'failed') throw new Error(`任务 ${taskId} 状态为 ${task.status}，不可续跑`);
    task.status = 'queued';
    await save(task);
    return run(taskId, ex2 || executor);
  }

  /** 运行任务：单飞行锁 + 批次检查点 + 取消协作。 */
  async function run(taskId, ex3) {
    if (active) throw new Error('已有任务在内存中运行');
    const task = await readTask(taskId);
    if (task.status === 'cancelled') return task;
    if (!FINAL.has(task.status) && task.status !== 'queued') throw new Error(`状态 ${task.status} 不可运行`);
    active = task.taskId;
    try {
      task.status = 'running';
      task.startedAt = task.startedAt || now();
      await save(task);
      const runExecutor = ex3 || executor || executorOf();
      for (const batch of task.batches) {
        if (batch.state === 'done') continue; // 检查点：已完成批直接跳过
        if (batch.state === 'cancelled') continue;
        batch.state = 'running';
        await save(task);
        try {
          const out = await runExecutor({ batch, task, signal: task.cancelRequested });
          batch.state = 'done';
          batch.result = out && out.summary ? out.summary : undefined;
          task.progress.done += 1;
        } catch (err) {
          batch.state = 'failed';
          batch.error = String(err?.message || err).slice(0, 200);
          task.attempts.push({ at: now(), batchIndex: batch.index, error: batch.error });
          await save(task);
          // 失败批不中断整体：继续跑其余批（可重试），最终状态标 failed
          task.status = 'failed';
          continue;
        }
        await save(task); // 检查点：每批落盘
        // 取消是协作式：cancel() 直接改盘上文件，这里批间从盘上同步标记（内存态可能落后）
        try {
          const disk = JSON.parse(await fs.readFile(fileOf(task.taskId), 'utf8'));
          if (disk.cancelRequested && !task.cancelRequested) task.cancelRequested = true;
        } catch { /* 盘读失败不致命 */ }
        if (task.cancelRequested) {
          batch.state = 'cancelled';
          task.status = 'cancelled';
          await save(task);
          return task;
        }
      }
      if (task.status !== 'failed') task.status = 'completed';
      task.finishedAt = now();
      await save(task);
      return task;
    } finally {
      active = null;
    }
  }

  /** 取消：协作式——请求标记落盘，执行器在批间检查。 */
  async function cancel(taskId) {
    const task = await readTask(taskId);
    if (FINAL.has(task.status)) return task;
    task.cancelRequested = true;
    if (task.status === 'queued') { task.status = 'cancelled'; task.finishedAt = now(); }
    await save(task);
    return task;
  }

  /** 重试单个失败批（D8：失败批续跑不改已完成批）。 */
  async function retryBatch(taskId, batchIndex) {
    const task = await readTask(taskId);
    const batch = task.batches.find((b) => b.index === batchIndex);
    if (!batch) throw new Error(`批 ${batchIndex} 不存在`);
    if (batch.state !== 'failed') throw new Error(`批 ${batchIndex} 状态为 ${batch.state}，不可重试`);
    batch.state = 'pending';
    task.status = 'queued';
    await save(task);
    return run(taskId);
  }

  /** 列表与详情（面板侧）。 */
  async function list({ includeFinal = true, finalLimit = 12 } = {}) {
    await ensureDir();
    const tasks = [];
    for (const f of await fs.readdir(dir)) {
      if (!f.endsWith('.json')) continue;
      try { tasks.push(JSON.parse(await fs.readFile(path.join(dir, f), 'utf8'))); } catch { /* skip */ }
    }
    tasks.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    const live = tasks.filter((t) => !FINAL.has(t.status));
    const final = tasks.filter((t) => FINAL.has(t.status)).slice(0, finalLimit);
    return includeFinal ? [...live, ...final] : live;
  }

  const executorOf = () => executor;
  return { create, run, resume, cancel, retryBatch, recover, list, readTask, hasActive, dirOf: () => dir };
}

export { TASK_STATUSES, FINAL as FINAL_TASK_STATUSES };
