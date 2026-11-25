#!/usr/bin/env node
/**
 * 回归：面板预览的种子注入必须走 props，不能再按 hook 序号。
 *
 * 历史（三次真机/预览事故都出在这）：
 *   1. 空错误条——序号错位让 err 拿到真值
 *   2. 列表渲染成空——Mini 缺 Fragment
 *   3. 弹框拿到空 item、selMode 变成对象——useConfirm 内部也有 useState，
 *      按序号注入永远对不上
 * 现在的契约：Main 接受 { seed }，用 seed?.x ?? 默认值 作 useState 初值。
 * 这条测试锁住「不许再引入按序号注入」。
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (rel) => readFile(new URL('../' + rel, import.meta.url), 'utf8');

test('Main 接受 seed props', async () => {
  const src = await read('lib/client.js');
  assert.ok(/function Main\(\{ seed \}/.test(src), 'Main 应声明 { seed }');
});

test('面板预览用 props 传 seed，而不是按 hook 序号注入', async () => {
  const src = await read('test/panel.mjs');
  assert.ok(/Main\(\{\s*seed:\s*SEED\s*\}\)/.test(src), 'panel.mjs 应传 seed');
  assert.ok(!/SEED_HOOKS/.test(src), '不该再有 SEED_HOOKS 序号表');
  // 用状态序号做键的注入方式应当已消失
  assert.ok(!/i === \d+.*SEED/.test(src), '不该再按 hook 序号判断');
});

test('需要种子的 state 都用 seed?.x ?? 默认值 形式', async () => {
  const full = await read('lib/client.js');
  // 只看 Main 函数体：DocEditor 等处也有同名 state（如 draft），不该被误判
  const lines = full.split('\n');
  const start = lines.findIndex((l) => /^\s*function Main\(/.test(l));
  assert.ok(start >= 0, '找不到 Main');
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^    (function |const )/.test(lines[i])) { end = i; break; }
  }
  const src = lines.slice(start, end).join('\n');
  const need = ['items', 'view', 'listMode', 'active', 'selected', 'jobs', 'jobStats', 'openJobs', 'toast', 'editing', 'draft', 'selMode', 'settings', 'openSettings'];
  const missing = need.filter((name) => {
    // 正向判断：抓出该 state 的 useState 实参，看是否以 seed?. 或 !!seed?. 开头
    const m = src.match(new RegExp('const \\[' + name + ', set\\w+\\] = useState\\(([^\\n]*)'));
    if (!m) return true; // 抓不到就交给别的断言
    const arg = m[1].trim();
    return !(arg.startsWith('seed?.') || arg.startsWith('!!seed?.'));
  });
  assert.deepEqual(missing, [], '这些 state 没走 seed 注入：' + missing.join(', '));
});

test('弹框 state 不走 seed 表，只允许 globalThis 预览注入', async () => {
  const src = await read('lib/client.js');
  // modalItem 可以由预览注入（globalThis.SEED_MODAL），但绝不能出现在 seed 表里——
  // 真机上它必须由点击产生，否则会莫名弹出弹框
  assert.ok(/const \[modalItem, setModalItem\] = useState\(\(\) => globalThis\.SEED_MODAL/.test(src), 'modalItem 应从 globalThis 预览注入');
  assert.ok(!/seed\?\.modalItem/.test(src), 'modalItem 不该从 seed props 取');
  assert.ok(/const \[modalOrigin, setModalOrigin\] = useState\(null\)/.test(src), 'modalOrigin 应固定从 null 开始');

  const panel = await read('test/panel.mjs');
  assert.ok(/SEED_MODAL/.test(panel), 'panel.mjs 应只在预览时注入 SEED_MODAL');
});

test('预览垫片不依赖 hook 总数（useState 与其它 hook 解耦）', async () => {
  const src = await read('test/panel.mjs');
  assert.ok(!/__stateIndex/.test(src) || !/SEED_HOOKS/.test(src), '不应同时存在序号表与独立计数');
});
