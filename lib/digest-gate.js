/**
 * 统一校验提交接口（v2.1 T-09）——一切分析结果（内置流水线 / 外部兜底链路产出）落库前的唯一通道。
 * 校验失败拒绝并给字段级错误（D21）。
 */

import path from 'node:path';

export const ACTIONS = ['distill', 'read', 'reference', 'drop'];

/** 校验一条 AnalysisRecord 形态的提交。返回 { ok, errors[] }。 */
export function validateAnalysisRecord(input, { categories } = {}) {
  const errors = [];
  const rec = input && typeof input === 'object' ? input : null;
  if (!rec) return { ok: false, errors: ['input 不是对象'] };
  if (!/^[\w:-]{3,64}$/.test(String(rec.sourceId || ''))) errors.push('sourceId 缺失或非法');
  if (!/^[0-9a-f]{8,40}$/.test(String(rec.analysisInputHash || ''))) errors.push('analysisInputHash 缺失或非法');
  if (rec.analysisVersion === undefined) errors.push('analysisVersion 缺失');
  if (!rec.model || typeof rec.model !== 'object' || !rec.model.provider || !rec.model.name) errors.push('model.{provider,name} 缺失');
  if (!['full', 'excerpt', 'title_only', 'empty'].includes(rec.evidenceLevel)) errors.push('evidenceLevel 非法');
  if (rec.failed) {
    if (!rec.error) errors.push('failed 记录必须带 error');
  } else {
    const o = rec.output;
    if (!o || typeof o !== 'object') { errors.push('output 缺失'); }
    else {
      if (!String(o.subject || '').trim()) errors.push('output.subject 空');
      const gist = String(o.gist || '');
      if (!gist.trim()) errors.push('output.gist 空');
      else if ([...gist].length > 60) errors.push('output.gist 超 60 字');
      if (categories && !categories.includes(o.categoryId)) errors.push('output.categoryId 不在固定枚举（' + String(o.categoryId || '').slice(0, 24) + '）');
      else if (!categories && !String(o.categoryId || '').trim()) errors.push('output.categoryId 空');
      if (!ACTIONS.includes(o.suggestedAction)) errors.push('output.suggestedAction 非法（' + String(o.suggestedAction || '').slice(0, 24) + '）');
      if (o.confidence !== null && typeof o.confidence === 'number' && (o.confidence < 0 || o.confidence > 1)) errors.push('confidence 超出 0–1');
    }
  }
  return { ok: errors.length === 0, errors };
}

/** 提交闸口：通过即原子落盘。 */
export async function commitAnalysisRecord({ dir, record, validate = validateAnalysisRecord, categories }) {
  const gate = validate(record, { categories });
  if (!gate.ok) return { accepted: false, errors: gate.errors };
  const fs = await import('node:fs/promises');
  const file = path.join(dir, String(record.sourceId) + '--' + String(record.analysisInputHash).slice(0, 8) + '.json');
  const tmp = file + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(record, null, 2), 'utf8');
  await fs.rename(tmp, file);
  return { accepted: true, file, errors: [] };
}
