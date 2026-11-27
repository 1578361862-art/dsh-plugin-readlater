#!/usr/bin/env node
/**
 * 规则自检（DEV-12/13）：跑每条规则的 samples，不通过就不允许启用。
 *
 *   node scripts/rules-check.mjs                    # 用 fixtures/rules/<ruleId>/<n>.html 跑
 *   node scripts/rules-check.mjs --live             # 真的去抓（小红书裸链会失败，属预期）
 *   node scripts/rules-check.mjs --write            # 把结论写进 data/rules-check.json
 *   node scripts/rules-check.mjs --strict           # 未跑过的也算不通过（发布前用）
 *
 * 结论三档：passed / failed / skipped。skipped 不许当通过看。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { BUILTIN_RULES } from '../lib/rules.js';
import { checkRules } from '../lib/rules-check.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const fixtureDir = join(root, 'fixtures', 'rules');
const outFile = join(root, 'data', 'rules-check.json');

const live = process.argv.includes('--live');
const write = process.argv.includes('--write');
const strict = process.argv.includes('--strict');
// 可只检查指定站点：node scripts/rules-check.mjs wechat [xhs ...]
const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const RULES = only.length ? BUILTIN_RULES.filter((r) => only.includes(r.id)) : BUILTIN_RULES;
if (only.length && !RULES.length) {
  console.error('没有匹配的规则：' + only.join(', '));
  console.error('可选：' + BUILTIN_RULES.map((r) => r.id).join(', '));
  process.exit(2);
}

/** 从 fixtures/rules/<id>/ 里按顺序读样本；没有就返回 null。 */
async function loadFixture(rule, sample) {
  const dir = join(fixtureDir, rule.id);
  if (!existsSync(dir)) return null;
  const idx = (rule.samples || []).indexOf(sample);
  for (const name of [String(idx) + '.html', 'sample.html', 'page.html']) {
    const f = join(dir, name);
    if (existsSync(f)) return readFile(f, 'utf8');
  }
  return null;
}

/** 实时抓取：用现成的 withSession（无头 Chrome）。失败就返回 null，交给 skipped。 */
async function loadLive(sample) {
  const { withSession } = await import('../lib/browser.js');
  return withSession({}, async (page) => {
    await page.goto(sample.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    return page.content();
  });
}

const report = await checkRules(RULES, {
  loadHtml: async (sample) => {
    const rule = RULES.find((r) => (r.samples || []).includes(sample));
    if (!rule) return null;
    if (live) {
      try { return await loadLive(sample); } catch { return null; }
    }
    return loadFixture(rule, sample);
  },
});

const mark = { passed: '✓', failed: '✗', skipped: '·' };
for (const rule of RULES) {
  const r = report.byId.get(rule.id);
  const label = r.status === 'failed' && strict ? 'failed(strict)' : r.status;
  console.log(mark[r.status] + ' ' + rule.id + '（' + rule.label + '）→ ' + label);
  if (r.reason) console.log('    ' + r.reason);
  for (const s of r.results || []) {
    console.log('    ' + (mark[s.status] || '?') + ' ' + s.url + (s.reason ? ' — ' + s.reason : ''));
    for (const e of s.errors || []) console.log('        ' + e);
  }
}

const summary = { passed: report.passed, failed: report.failed, skipped: report.skipped };
console.log('');
console.log('通过 ' + summary.passed + ' · 失败 ' + summary.failed + ' · 未跑 ' + summary.skipped + (live ? '（实时抓取）' : '（fixtures）'));

if (write) {
  await mkdir(dirname(outFile), { recursive: true });
  const payload = {
    checkedAt: new Date().toISOString(),
    mode: live ? 'live' : 'fixture',
    rules: Object.fromEntries([...report.byId].map(([id, r]) => [id, { status: r.status, reason: r.reason || null }])),
  };
  await writeFile(outFile, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  console.log('结论已写入 ' + outFile);
}

const bad = report.failed > 0 || (strict && report.skipped > 0);
process.exit(bad ? 1 : 0);
