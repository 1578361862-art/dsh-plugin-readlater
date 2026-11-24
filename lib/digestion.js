/**
 * DigestionState 独立层（v2.1 T-14）——~/Data/readlater/digestion.json（map: sourceId → state）。
 * 不变量（v2.1 §5.1/§8）：
 *   - suggestedAction 只来自模型；selectedAction/completed/dismissed 只受用户操作影响（D24）
 *   - 模型重分析只写 suggestedAction，且仅当该条目无 selectedAction
 *   - dismissed 可撤销回 pending（D25）
 *   - 原子写；meta.json 零改动红线
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const FILE = 'digestion.json';
const ACTIONS = ['distill', 'read', 'reference', 'drop'];

async function atomicWrite(file, data) {
  const tmp = file + '.tmp-' + crypto.randomBytes(4).toString('hex');
  await fs.writeFile(tmp, data, 'utf8');
  await fs.rename(tmp, file);
}

export function createDigestion({ root, now = () => new Date().toISOString() } = {}) {
  const file = path.join(root, FILE);
  let cache = null;

  async function load() {
    if (cache) return cache;
    try { cache = JSON.parse(await fs.readFile(file, 'utf8')); } catch { cache = {}; }
    return cache;
  }

  async function persist() {
    await atomicWrite(file, JSON.stringify(cache, null, 2));
  }

  const stateOf = (sourceId) => (cache && cache[sourceId]) || { status: 'pending' };

  /** 模型重分析写入建议：仅当无 selectedAction（D24 保护）。 */
  async function applySuggestion(sourceId, suggestedAction) {
    if (!ACTIONS.includes(suggestedAction)) throw new Error('非法 suggestedAction');
    await load();
    const s = stateOf(sourceId);
    if (s.selectedAction) return { applied: false, reason: '用户已确认动作，建议不覆盖（D24）' };
    if (s.status === 'completed' || s.status === 'dismissed') return { applied: false, reason: '已完成/已放弃的消化不受重分析影响（D24）' };
    cache[sourceId] = { ...s, suggestedAction, status: s.status || 'pending' };
    await persist();
    return { applied: true };
  }

  /** 用户确认动作：pending → processing。 */
  async function selectAction(sourceId, action) {
    if (!ACTIONS.includes(action)) throw new Error('非法 selectedAction');
    await load();
    const s = stateOf(sourceId);
    cache[sourceId] = { ...s, selectedAction: action, suggestedAction: s.suggestedAction || action, status: 'processing', processedAt: now() };
    await persist();
    return cache[sourceId];
  }

  /** 动作完成条件（状态转换表）：distill/read → completed+outputRef；reference → completed；drop → dismissed。 */
  async function confirmDone(sourceId, { outputRef = null } = {}) {
    await load();
    const s = stateOf(sourceId);
    if (s.status !== 'processing') throw new Error('状态 ' + s.status + ' 不可确认完成');
    if (s.selectedAction === 'drop') {
      cache[sourceId] = { ...s, status: 'dismissed', processedAt: now() };
    } else {
      cache[sourceId] = { ...s, status: 'completed', outputRef, processedAt: now() };
    }
    await persist();
    return cache[sourceId];
  }

  /** dismissed 撤销（D25）：回 pending。 */
  async function undismiss(sourceId) {
    await load();
    const s = stateOf(sourceId);
    if (s.status !== 'dismissed') throw new Error('状态 ' + s.status + ' 无需撤销');
    cache[sourceId] = { ...s, status: 'pending', processedAt: now(), undoFrom: 'dismissed' };
    await persist();
    return cache[sourceId];
  }

  /** 报告生成时点的快照读取。 */
  async function snapshotAt(sourceIds) {
    await load();
    return Object.fromEntries((sourceIds || []).map((id) => [id, stateOf(id)]));
  }

  const all = async () => { await load(); return cache; };

  return { stateOf, applySuggestion, selectAction, confirmDone, undismiss, snapshotAt, all, fileOf: () => file };
}
