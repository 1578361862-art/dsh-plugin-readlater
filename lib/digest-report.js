/**
 * ReportSnapshot 构建（v2.1 T-10/11）——从 AnalysisRecord（Map 产物）做 Reduce 聚合：
 *   编辑精选（3–5 条）/ TopicInsight（主题聚合，强制溯源 itemRefs）/ 行动清单 / 完整目录 / 历史关联。
 * 不可变快照：reports/<reportId>/snapshot.json（wx 落盘，存在即跳过）。
 * 消化状态不进快照正文：快照只记 digestionStateAtGeneration（生成时点），实时态在 digestion.json（T-14）。
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

import { CATEGORIES } from './digest-analysis.js';

/** 从 analysis 目录读全部成功记录。 */
export async function loadAnalysisRecords(dir) {
  const out = [];
  for (const f of await fs.readdir(dir)) {
    if (!f.endsWith('.json')) continue;
    try {
      const rec = JSON.parse(await fs.readFile(path.join(dir, f), 'utf8'));
      if (!rec.failed && rec.output) out.push(rec);
    } catch { /* skip 坏文件 */ }
  }
  return out;
}

/** 编辑精选：置信度优先 + 动作权重（read > distill > reference），3–5 条。 */
export function editorPicks(records, { min = 3, max = 5 } = {}) {
  const weight = { read: 3, distill: 2, reference: 1, drop: 0 };
  const sorted = [...records]
    .filter((r) => r.output.suggestedAction !== 'drop')
    .sort((a, b) => (weight[b.output.suggestedAction] - weight[a.output.suggestedAction])
      || (b.output.confidence || 0) - (a.output.confidence || 0)
      || String(b.createdAt).localeCompare(String(a.createdAt)));
  return sorted.slice(0, max >= min ? max : min).map((r) => r.sourceId);
}

/** TopicInsight：按 categoryId 聚合；每条主题洞察强制带 itemRefs（溯源）。 */
export function topicInsights(records) {
  const byCat = new Map();
  for (const r of records) {
    const key = CATEGORIES.includes(r.output.categoryId) ? r.output.categoryId : '其他·噪声';
    if (!byCat.has(key)) byCat.set(key, []);
    byCat.get(key).push(r);
  }
  const topics = [];
  for (const [name, list] of byCat) {
    if (list.length < 2) continue; // 单条不成主题
    const gists = list.slice(0, 3).map((r) => r.output.gist);
    topics.push({
      topicId: 'topic-' + crypto.createHash('sha1').update(name).digest('hex').slice(0, 8),
      name,
      count: list.length,
      itemRefs: list.map((r) => r.sourceId),
      insight: `${name}下 ${list.length} 条收藏聚成一组：${gists.join('；')}`,
    });
  }
  return topics.sort((a, b) => b.count - a.count);
}

/** 历史关联：URL 精确重复（exact_duplicate）+ 同 slug 重复提交（天然无）。跨期关系由 previous snapshots 提供。 */
export function relationsFor(records, previousSnapshots = []) {
  const byUrl = new Map();
  const out = [];
  for (const r of records) {
    const url = r.sourceUrl || r.url || null;
    if (!url) continue;
    if (byUrl.has(url)) out.push({ type: 'exact_duplicate', a: byUrl.get(url), b: r.sourceId });
    else byUrl.set(url, r.sourceId);
  }
  // 与往期的延伸关系：同 sourceId 在往期出现过 → follow_up 标注由调用方按 observed 差异判定，这里输出结构
  return out;
}

/** 跳转降级（T-12/D4）：四类目标——reader（库内）/ obsidian（vault 库外）/ web（原文外跳）/ none（不可访问）。 */
export function jumpTarget(recordOrItem) {
  const it = recordOrItem || {};
  if (it.inLibrary || it.sourceId?.startsWith?.('xhs-') || it.sourceId?.startsWith?.('wechat-') || it.sourceId?.startsWith?.('zhihu-') || it.sourceId?.startsWith?.('douyin-')) {
    if (it.hasBody === false && !it.url) return { kind: 'none', hint: '无正文且无原文链接' };
    return { kind: 'reader', sourceId: it.sourceId };
  }
  if (it.vaultNote) return { kind: 'obsidian', vaultNote: it.vaultNote, hint: '库外条目：在 Obsidian 打开' };
  if (it.url || it.href || it.canonicalUrl) return { kind: 'web', url: it.url || it.href || it.canonicalUrl };
  return { kind: 'none', hint: '不可访问：原文已失效' };
}

/** 行动清单聚合。 */
export function actionLists(records) {
  const lists = { distill: [], read: [], reference: [], drop: [] };
  for (const r of records) lists[r.output.suggestedAction]?.push(r.sourceId);
  return lists;
}

/** 组装 ReportSnapshot 并原子落盘（不可变：已存在则返回既有）。 */
export async function buildReportSnapshot({ root, records, scopeMeta, edition = null }) {
  const dir = path.join(root, 'reports');
  await fs.mkdir(dir, { recursive: true });
  const reportId = (edition?.week) ? ('magazine-' + edition.week) : ('digest-' + crypto.createHash('sha1').update(records.map((r) => r.sourceId).join(',')).digest('hex').slice(0, 10) + '-' + new Date().toISOString().slice(0, 10));
  const target = path.join(dir, reportId + '.json');
  if (await fs.access(target).then(() => true, () => false)) {
    return { id: reportId, snapshot: JSON.parse(await fs.readFile(target, 'utf8')), existed: true };
  }
  const analyzed = records.length;
  const snapshot = {
    id: reportId,
    metadata: {
      schemaVersion: 1,
      analysisVersion: records[0]?.analysisVersion || 'v1',
      promptVersion: records[0]?.promptVersion || 'p1',
      model: records[0]?.model || { provider: 'unknown', name: 'unknown' },
      scopeType: scopeMeta?.scopeType || 'full',
      timezone: 'Asia/Shanghai',
      createdAt: new Date().toISOString(),
      status: 'completed',
      stats: { total: scopeMeta?.total ?? analyzed, analyzed, reused: scopeMeta?.reused ?? 0, failed: scopeMeta?.failed ?? 0 },
    },
    items: records.map((r) => ({ sourceId: r.sourceId, recordRef: r.analysisInputHash.slice(0, 8), gist: r.output.gist, category: r.output.categoryId, suggestedAction: r.output.suggestedAction, confidence: r.output.confidence, jump: jumpTarget({ sourceId: r.sourceId, url: r.sourceUrl || r.url }) })),
    editorPicks: editorPicks(records),
    topics: topicInsights(records),
    relations: relationsFor(records),
    actionLists: actionLists(records),
    edition: edition ? { week: edition.week, number: edition.number } : null,
  };
  const tmp = target + '.tmp-' + crypto.randomBytes(4).toString('hex');
  await fs.writeFile(tmp, JSON.stringify(snapshot, null, 2), 'utf8');
  await fs.rename(tmp, target);
  return { id: reportId, snapshot, existed: false };
}
