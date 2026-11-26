/**
 * 规则自检（DEV-12）：启用前按 samples 跑一遍，不通过就不允许启用。
 *
 * 设计要点：
 *   - 与网络解耦。HTML 由调用方给（fixture 目录 / 实时抓取 / 测试里的字符串），
 *     这样 xhs 这种「裸 URL 必被风控」的站点也能用录下来的页面做回归。
 *   - 失败必须指出具体字段，而不是笼统说「规则不行」。
 *   - 结论分三档：passed / failed / skipped（没有样本或没有 HTML 可跑）。
 *     skipped 不等于 passed——报告里要分开，不许拿「没跑」冒充「通过」。
 */

import { extractFields } from './rules-extract.js';

export const CHECK_VERSION = 1;

/** 正文长度按纯文本算，不把标签算进去。 */
function textLength(html) {
  return String(html || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().length;
}

/** 单条期望的判定：返回错误串或 null。 */
function judge(name, expect, got) {
  if (!expect) return null;
  if (expect.nonEmpty) {
    const v = String(got ?? '').trim();
    if (!v) return name + '：期望非空，实际为空';
  }
  if (expect.minLength !== undefined) {
    const v = String(got ?? '').length;
    if (v < expect.minLength) return name + '：期望至少 ' + expect.minLength + ' 字，实际 ' + v + ' 字';
  }
  if (expect.min !== undefined) {
    const v = Array.isArray(got) ? got.length : Number(got ?? 0);
    if (!(v >= expect.min)) return name + '：期望至少 ' + expect.min + ' 个，实际 ' + v + ' 个';
  }
  if (expect.max !== undefined) {
    const v = Array.isArray(got) ? got.length : Number(got ?? 0);
    if (v > expect.max) return name + '：期望至多 ' + expect.max + ' 个，实际 ' + v + ' 个';
  }
  return null;
}

/**
 * 跑一条规则的样本。
 * @param {object} rule
 * @param {(sample:object) => Promise<string|null>} loadHtml 取样本页面 HTML；null 表示拿不到
 */
export async function checkRule(rule, { loadHtml } = {}) {
  const samples = Array.isArray(rule && rule.samples) ? rule.samples : [];
  if (!samples.length) {
    return { status: 'skipped', reason: '没有 samples，无从校验', results: [] };
  }

  const results = [];
  for (const sample of samples) {
    const url = String((sample && sample.url) || '');
    const errors = [];
    let html = null;
    try {
      html = loadHtml ? await loadHtml(sample) : null;
    } catch (err) {
      errors.push('取页面失败：' + ((err && err.message) || err));
    }
    if (html === null || html === undefined) {
      results.push({ url, status: 'skipped', reason: errors.length ? errors.join('；') : '没有可用的页面 HTML', errors });
      continue;
    }

    if (!rule.handler) errors.push('没有抓取实现（handler 为空）');

    const got = extractFields(html, rule.extract || {});
    const exp = sample.expect || {};

    // 正文整体长度：extractFields 不负责，这里单独判
    if (exp.body && exp.body.minLength !== undefined) {
      const len = textLength(html);
      if (len < exp.body.minLength) errors.push('body：期望正文至少 ' + exp.body.minLength + ' 字，整页实际 ' + len + ' 字');
    }
    for (const field of Object.keys(exp)) {
      if (field === 'body') continue;
      const err = judge(field, exp[field], got.fields[field]);
      if (err) errors.push(err);
    }
    if (got.missing && got.missing.length) {
      errors.push('规则声明的必填字段没取到：' + got.missing.join('、'));
    }

    results.push({ url, status: errors.length ? 'failed' : 'passed', errors, fields: Object.keys(got.fields) });
  }

  const anyPassed = results.some((r) => r.status === 'passed');
  const anyFailed = results.some((r) => r.status === 'failed');
  const status = anyFailed ? 'failed' : anyPassed ? 'passed' : 'skipped';
  return { status, results };
}

/** 批量跑，返回 { byId, passed, failed, skipped }。 */
export async function checkRules(rules, opts = {}) {
  const byId = new Map();
  for (const rule of rules || []) byId.set(rule.id, await checkRule(rule, opts));
  const all = [...byId.values()];
  return {
    byId,
    passed: all.filter((r) => r.status === 'passed').length,
    failed: all.filter((r) => r.status === 'failed').length,
    skipped: all.filter((r) => r.status === 'skipped').length,
  };
}

/** 门控：检查失败的规则不允许启用。没跑过（skipped）的保持可用，但报告里要标出来。 */
export function allowsIngest(rule, report) {
  if (!rule || !rule.handler) return false;
  const r = report && report.byId ? report.byId.get(rule.id) : null;
  if (!r) return true;
  return r.status !== 'failed';
}
