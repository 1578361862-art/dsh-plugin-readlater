#!/usr/bin/env node
/**
 * DEV-12/13：规则自检 + 四站 samples 清单。
 *
 * 核心约束：
 *   1. 失败必须指出具体字段（不能只说「规则不行」）
 *   2. skipped 不等于 passed（没跑过不许当通过）
 *   3. 自检失败的规则不允许启用（从 ingestable 摘掉）
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { BUILTIN_RULES, createRegistry, verifyFromJson } from '../lib/rules.js';
import { allowsIngest, checkRule, checkRules } from '../lib/rules-check.js';

/* ---------- DEV-13：samples 清单 ---------- */

test('四条规则都带 samples，且写了期望', () => {
  for (const rule of BUILTIN_RULES) {
    assert.ok(Array.isArray(rule.samples) && rule.samples.length, rule.id + ' 缺 samples');
    for (const s of rule.samples) {
      assert.ok(s.url && /^https?:\/\//.test(s.url), rule.id + ' 的样本要有 http(s) 地址');
      assert.ok(s.expect && typeof s.expect === 'object', rule.id + ' 的样本要有 expect');
      const keys = Object.keys(s.expect || {});
      assert.ok(keys.length > 0, rule.id + ' 的 expect 不能为空');
    }
  }
});

test('每条规则都声明了标题非空（最基本的验收）', () => {
  const withTitle = BUILTIN_RULES.filter((r) => (r.samples || []).some((s) => s.expect && s.expect.title && s.expect.title.nonEmpty));
  assert.equal(withTitle.length, BUILTIN_RULES.length, '每条规则都该要求标题非空');
});

/* ---------- DEV-12：自检判定 ---------- */

const RULE = {
  id: 'demo', label: '演示', handler: 'demo',
  samples: [{ url: 'https://x/1', expect: { title: { nonEmpty: true }, body: { minLength: 100 }, images: { min: 2 } } }],
  extract: {
    dom: [
      { field: 'title', selector: 'h1' },
      { field: 'images', selector: 'img', attr: 'src', all: true },
    ],
  },
};

const GOOD = '<h1>标题</h1><p>' + '正'.repeat(120) + '</p><img src=/a.jpg><img src=/b.jpg>';
const BAD = '<div>没有标题</div><p>短文</p><img src=/a.jpg>';

test('全部达标 → passed', async () => {
  const r = await checkRule(RULE, { loadHtml: async () => GOOD });
  assert.equal(r.status, 'passed');
});

test('失败时逐字段指出问题（标题/正文/图片各自报到）', async () => {
  const r = await checkRule(RULE, { loadHtml: async () => BAD });
  assert.equal(r.status, 'failed');
  const errs = r.results[0].errors.join('\n');
  assert.ok(/title：期望非空/.test(errs), '要点名 title');
  assert.ok(/body：期望正文至少 100 字/.test(errs), '要点名 body 并给出实际长度');
  assert.ok(/images：期望至少 2 个，实际 1 个/.test(errs), '要点名 images 并给出实际数量');
});

test('拿不到页面 → skipped，不算通过也不算失败', async () => {
  const r = await checkRule(RULE, { loadHtml: async () => null });
  assert.equal(r.status, 'skipped');
  assert.ok(r.results[0].reason, '要给原因');
});

test('取页面抛异常也归到 skipped 并带上原因', async () => {
  const r = await checkRule(RULE, { loadHtml: async () => { throw new Error('被风控了'); } });
  assert.equal(r.status, 'skipped');
  assert.ok(/被风控/.test(r.results[0].reason));
});

test('没有 samples → skipped 并说明', async () => {
  const r = await checkRule({ id: 'x', samples: [] }, { loadHtml: async () => GOOD });
  assert.equal(r.status, 'skipped');
  assert.ok(/没有 samples/.test(r.reason));
});

test('没有 handler 直接判失败（认得出但抓不了）', async () => {
  const r = await checkRule({ ...RULE, handler: null }, { loadHtml: async () => GOOD });
  assert.equal(r.status, 'failed');
  assert.ok(/没有抓取实现/.test(r.results[0].errors.join()));
});

test('规则声明的必填字段没取到要点出来', async () => {
  const rule = { ...RULE, extract: { dom: [{ field: 'title', selector: 'h1' }], required: ['author'] } };
  const r = await checkRule(rule, { loadHtml: async () => GOOD });
  assert.ok(/必填字段没取到：author/.test(r.results[0].errors.join()));
});

test('批量跑返回三档计数', async () => {
  const rep = await checkRules([RULE, { id: 'none', samples: [] }], { loadHtml: async () => GOOD });
  assert.equal(rep.passed, 1);
  assert.equal(rep.skipped, 1);
  assert.equal(rep.failed, 0);
});

/* ---------- 门控：不通过不允许启用 ---------- */

test('自检失败 → 该站点从 ingestable 里摘掉，并出现在 blocked', () => {
  const verify = verifyFromJson({ rules: { xhs: { status: 'failed' }, wechat: { status: 'passed' } } });
  const reg = createRegistry(BUILTIN_RULES, { verify });
  assert.deepEqual(reg.ingestable(), ['wechat']);
  assert.deepEqual(reg.blocked(), ['xhs']);
});

test('没有结论文件时不关站点（不能因为没录 fixture 就断功能）', () => {
  const reg = createRegistry(BUILTIN_RULES);
  assert.ok(reg.ingestable().includes('xhs'));
  assert.deepEqual(reg.blocked(), []);
});

test('skipped 的结论仍允许启用（未跑 ≠ 失败）', () => {
  const verify = verifyFromJson({ rules: { xhs: { status: 'skipped' } } });
  const reg = createRegistry(BUILTIN_RULES, { verify });
  assert.ok(reg.ingestable().includes('xhs'));
});

test('坏结论文件解析成 null，不抛', () => {
  assert.equal(verifyFromJson(null), null);
  assert.equal(verifyFromJson({}), null);
  assert.equal(verifyFromJson({ rules: {} }), null);
});

test('allowsIngest 与 registry 的判断一致', () => {
  const verify = verifyFromJson({ rules: { xhs: { status: 'failed' } } });
  const rep = { byId: verify.byId };
  const xhs = BUILTIN_RULES.find((r) => r.id === 'xhs');
  assert.equal(allowsIngest(xhs, rep), false);
  assert.equal(allowsIngest(xhs, null), true, '没结论时放行');
});

/* ---------- 脚本接线 ---------- */

test('自检脚本存在，支持 fixtures / live / write / strict', async () => {
  const src = await readFile(new URL('../scripts/rules-check.mjs', import.meta.url), 'utf8');
  assert.ok(/--live/.test(src));
  assert.ok(/--write/.test(src));
  assert.ok(/--strict/.test(src));
  assert.ok(/fixtures/.test(src), '默认走 fixtures，避免联网');
});

test('index 启动时读 rules-check.json 套结论', async () => {
  const src = await readFile(new URL('../lib/index.js', import.meta.url), 'utf8');
  assert.ok(/loadRuleVerification\(/.test(src));
  assert.ok(/rules-check\.json/.test(src));
});
