#!/usr/bin/env node
/**
 * DEV-29~33：NFR 五项。
 *   29 回归基线（测试文件数与用例数不许悄悄缩水）
 *   30 离线单测（规则/锚点/marks 容错都有覆盖）
 *   31 发布与环墨检查
 *   32 兼容与回滚
 *   33 日志与凭据脱敏
 */

import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { hasSecret, redactError, redactPath, redactText, redactUrl } from '../lib/redact.js';
import { createStore } from '../lib/store.js';
import { renderNote } from '../lib/project.js';
import { createRegistry, BUILTIN_RULES, verifyFromJson } from '../lib/rules.js';
import { bodyTextOf } from '../lib/body-text.js';
import { annotateHtml } from '../lib/annot-html.js';

const read = (rel) => readFile(new URL('../' + rel, import.meta.url), 'utf8');
const rootDir = join(dirname(new URL(import.meta.url).pathname), '..');

/* ---------- DEV-33：脱敏 ---------- */

test('redactUrl：抹掉 xsec_token，保留其余参数', () => {
  const r = redactUrl('https://www.xiaohongshu.com/explore/abc?xsec_token=SECRET&x=1');
  assert.ok(!hasSecret(r), '不该残留 token：' + r);
  assert.ok(/x=1/.test(r), '其他参数要留着');
});

test('redactUrl：不是 URL 就原样返回，不抛', () => {
  assert.equal(redactUrl('不是链接'), '不是链接');
  assert.equal(redactUrl(''), '');
});

test('redactText：URL 里的与裸写的 key=value 都要抹', () => {
  const cases = [
    'https://x.com/a?xsec_token=ABC',
    'Cookie: sessionid=abcdef',
    'authorization=Bearer xyz789',
    'token=SECRET',
  ];
  for (const c of cases) {
    const r = redactText(c);
    assert.ok(!hasSecret(r), c + ' 没抹干净 → ' + r);
  }
});

test('redactText：普通文本不动', () => {
  const s = '这是一句正常的话，没有凭证。';
  assert.equal(redactText(s), s);
});

test('redactError：只取 message，不带 stack', () => {
  const err = new Error('当前页：https://x.com/a?xsec_token=ZZZ');
  const s = redactError(err);
  assert.ok(!hasSecret(s), s);
  assert.ok(!/\n\s+at /.test(s), '不该带 stack');
});

test('redactPath：抹掉家目录前缀', () => {
  assert.equal(redactPath('/Users/yee/Data/readlater', '/Users/yee'), '~/Data/readlater');
});

test('源码里不再有「把带 token 的 URL 直接拼进错误」的写法', async () => {
  const src = await read('lib/xhs.js');
  assert.ok(!/当前页：\$\{String\(finalUrl\)/.test(src), 'xhs 不该再把完整 URL 拼进错误');
  assert.ok(/停在：\$\{where\}/.test(src), '应该只报 origin+pathname');
});

test('关键日志点都走脱敏', async () => {
  const idx = await read('lib/index.js');
  assert.ok(/safeLogValue\(err/.test(idx), 'route error 等要用 safeLogValue');
  assert.ok(!/console\.error\('\[readlater\] route error', err\)/.test(idx), '不该整个 err 打出去');
  assert.ok(/redactPath\(store\.root/.test(idx), '数据目录路径要抹家目录');
  const wx = await read('lib/wechat.js');
  assert.ok(/redactUrl\(urls\[i\]\)/.test(wx), '失败清单落盘前要脱敏');
});

/* ---------- DEV-32：兼容与回滚 ---------- */

test('旧 meta 直读：缺 platform/assets/tags 也能列出并投影', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'rl-compat-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'library', 'old-1'), { recursive: true });
  writeFileSync(join(root, 'library', 'old-1', 'meta.json'), JSON.stringify({
    slug: 'old-1', title: '老条目', url: 'https://x/a',
    saved: '2026-01-01T00:00:00Z', layout: 'article', status: 'unread',
  }));
  const store = createStore(root);
  const items = await store.list();
  assert.equal(items.length, 1);
  const md = renderNote(items[0], '', undefined);
  assert.ok(md.includes('老条目'));
  assert.ok(/^source: /m.test(md), 'source 缺 platform 时要回退');
});

test('marks 缺失容错：没有 annotations.json 时投影照常', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'rl-compat2-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'library', 'x-1'), { recursive: true });
  writeFileSync(join(root, 'library', 'x-1', 'meta.json'), JSON.stringify({
    slug: 'x-1', title: 'T', url: 'https://x/a', saved: '2026-01-01T00:00:00Z',
    layout: 'article', status: 'unread', tags: [], assets: [],
  }));
  const store = createStore(root);
  const items = await store.list();
  const md = renderNote(items[0], '', 'abcd1234');
  assert.ok(!md.includes('=='), '没有标注时不该出现高亮标记');
});

test('规则文件缺失回退：结论缺失时不误关站点', () => {
  const reg = createRegistry(BUILTIN_RULES, { verify: null });
  assert.ok(reg.ingestable().length > 0, '没有结论时保持可用');
  assert.deepEqual(reg.blocked(), []);
});

test('坏结论文件不炸（回滚时不至于打不开）', () => {
  assert.equal(verifyFromJson(null), null);
  assert.equal(verifyFromJson('坏数据'), null);
  assert.equal(verifyFromJson({ rules: {} }), null);
});

test('annotateHtml 容错：无标注/空 HTML 都原样返回', () => {
  assert.equal(annotateHtml('<p>x</p>', []).html, '<p>x</p>');
  assert.equal(annotateHtml('', [{ id: 'a', quote: 'x' }]).html, '');
});

/* ---------- DEV-29/30：回归基线与离线单测 ---------- */

test('测试文件数不少于基线（防止悄悄删测试）', async () => {
  const files = (await readdir(join(rootDir, 'test'))).filter((f) => f.endsWith('.mjs'));
  assert.ok(files.length >= 30, '测试文件数缩水了，当前 ' + files.length);
});

test('30 要求的四类离线单测都有对应文件', async () => {
  const files = await readdir(join(rootDir, 'test'));
  const has = (kw) => files.some((f) => f.includes(kw));
  assert.ok(has('rules'), '规则引擎');
  assert.ok(has('annot'), '锚点与高亮');
  assert.ok(has('rerender') || has('projection'), '投影/重映射');
  assert.ok(has('digest') || has('digestion'), '消化链路');
});

test('package.json 有测试与发布检查入口', async () => {
  const pkg = JSON.parse(await read('package.json'));
  const s = pkg.scripts || {};
  assert.ok(s.test || s['check:rules'], '要有可执行的检查入口');
  assert.ok(existsSync(join(rootDir, 'scripts', 'prepublish.mjs')), '发布检查脚本要在');
});

/* ---------- DEV-31：发布检查 ---------- */

test('发布检查脚本覆盖环境/模块/打包三块', async () => {
  const src = await read('scripts/prepublish.mjs');
  assert.ok(/findChrome/.test(src), '检查 Chrome');
  assert.ok(/engines/.test(src), '检查 Node 版本要求');
  assert.ok(/mustHave/.test(src), '检查核心模块齐全');
  assert.ok(/npm/.test(src), '检查打包清单');
});

test('规则 samples 随包（离线自检的前提）', async () => {
  const src = await read('lib/rules.js');
  assert.ok(/samples\s*:/.test(src));
  for (const rule of BUILTIN_RULES) {
    assert.ok(Array.isArray(rule.samples) && rule.samples.length, rule.id + ' 缺 samples');
  }
});

test('redactUrl：嵌套 URL 里的 token 也要抹（redirectPath 场景）', () => {
  const u = 'https://www.xiaohongshu.com/website-login/error?redirectPath=' +
    encodeURIComponent('https://www.xiaohongshu.com/explore/abc?xsec_token=SECRET123') + '&error_code=300012';
  const r = redactUrl(u);
  assert.ok(!r.includes('SECRET123'), '嵌套层里的 token 漏了：' + r);
  assert.ok(/error_code=300012/.test(r), '其余参数要留着');
});

test('hasSecret：能识别 URL 编码过的 token', () => {
  const encoded = 'redirectPath=' + encodeURIComponent('https://x.com/a?xsec_token=ABCDEF123456');
  assert.equal(hasSecret(encoded), true, '编码形态的 token 必须被认出来');
});

test('hasSecret：同一文本里多个 key，只要有一个没脱敏就算泄漏', () => {
  assert.equal(hasSecret('token=REDACTED&xsec_token=REALSECRET'), true);
  assert.equal(hasSecret('token=REDACTED&xsec_token=REDACTED'), false);
});

