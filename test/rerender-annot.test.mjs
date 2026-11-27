#!/usr/bin/env node
/**
 * DEV-22：重渲染后的标注重映射。
 *
 * 重渲染会改正文布局，而标注锚在「渲染页纯文本的偏移」上。
 * 不重映射的话，跑一次 rerender 会把好好的高亮全标成「可能错位」。
 */

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { bodyTextOf } from '../lib/body-text.js';
import { createAnnotations } from '../lib/annotations.js';

const read = (rel) => readFile(new URL('../' + rel, import.meta.url), 'utf8');

/* ---------- 纯文本提取：必须和浏览器端同规则 ---------- */

test('bodyTextOf：拼接文本节点，跳过 style/script', () => {
  const html = '<html><head><style>.x{}</style></head><body><h1>标题</h1><p>正文<strong>加粗</strong>完。</p><script>bad()</script></body></html>';
  assert.equal(bodyTextOf(html), '标题正文加粗完。');
});

test('bodyTextOf：与 annot-client 的跳过表一致（SCRIPT/STYLE/NOSCRIPT）', async () => {
  const client = await read('lib/annot-client.js');
  assert.ok(client.includes('SCRIPT|STYLE|NOSCRIPT'), '浏览器端跳过表');
  const server = await read('lib/body-text.js');
  assert.ok(server.includes('SCRIPT|STYLE|NOSCRIPT'), '服务端跳过表必须相同');
});

test('bodyTextOf：空输入不抛', () => {
  assert.equal(bodyTextOf(''), '');
  assert.equal(bodyTextOf(null), '');
});

test('bodyTextOf：偏移可直接用于切引文', () => {
  const html = '<body><p>把一张彩色风景照，压成只有纸和墨两个颜色。</p></body>';
  const text = bodyTextOf(html);
  assert.equal(text.slice(0, 3), '把一张');
});

/* ---------- reanchor：偏移漂移后能找回 ---------- */

const mk = async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'rl-reanchor-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};

test('reanchor：正文前面加了内容导致偏移整体后移，仍能归位', async (t) => {
  const dir = await mk(t);
  const a = createAnnotations({ root: dir });
  const oldText = '把一张彩色风景照，压成只有纸和墨两个颜色。';
  const r = await a.add('s1', { start: 13, end: 20, text: oldText });
  assert.ok(r.ok);
  // 新正文在前面多了一段：偏移全变，但引文本身还在
  const newText = '编者按：这期我们聊印刷。' + oldText;
  const out = await a.reanchor('s1', newText);
  assert.equal(out.moved, 1, '应识别出位置变了');
  assert.equal(out.orphaned, 0, '不该判成错位');
  const items = await a.list('s1');
  assert.equal(items[0].orphaned, false);
  assert.equal(newText.slice(items[0].start, items[0].end), '纸和墨两个颜色', '偏移要对上新位置');
});

test('reanchor：引文真的没了才标 orphaned', async (t) => {
  const dir = await mk(t);
  const a = createAnnotations({ root: dir });
  await a.add('s1', { start: 0, end: 5, text: '第一句话在这里。' });
  const out = await a.reanchor('s1', '完全换了一篇内容。');
  assert.equal(out.orphaned, 1);
  assert.equal((await a.list('s1'))[0].orphaned, true);
});

test('reanchor：没有标注的条目返回全零，不报错', async (t) => {
  const dir = await mk(t);
  const a = createAnnotations({ root: dir });
  const out = await a.reanchor('nope', '随便一段话。');
  assert.equal(out.total, 0);
  assert.equal(out.moved, 0);
  assert.equal(out.orphaned, 0);
  assert.equal(out.restored, 0);
  assert.equal(out.crossRevision, 0);
});

test('reanchor：已经错位的标注，正文改回来后能恢复', async (t) => {
  const dir = await mk(t);
  const a = createAnnotations({ root: dir });
  const text = '这里有纸和墨两个字。';
  await a.add('s1', { start: 3, end: 6, text });
  await a.reanchor('s1', '换掉了。'); // 先弄成错位
  assert.equal((await a.list('s1'))[0].orphaned, true);
  const out = await a.reanchor('s1', text); // 再改回来
  assert.equal(out.orphaned, 0);
  assert.equal((await a.list('s1'))[0].orphaned, false, '应恢复');
});

/* ---------- 脚本接线 ---------- */

test('rerender 脚本会做标注重映射，且可用 --no-reanchor 关掉', async () => {
  const src = await read('scripts/rerender.mjs');
  assert.ok(/annotations\.reanchor\(/.test(src), '应调用 reanchor');
  assert.ok(/bodyTextOf\(/.test(src), '应使用与浏览器端一致的纯文本提取');
  assert.ok(/--no-reanchor/.test(src), '应能显式关掉');
  assert.ok(/countOf\(/.test(src), '没有标注的条目不该白跑');
});

test('rerender 的重映射用的是「刚渲染出的 html」而不是旧内容', async () => {
  const src = await read('scripts/rerender.mjs');
  const i = src.indexOf('reanchor(');
  const before = src.slice(Math.max(0, i - 400), i);
  assert.ok(/const html = renderNote/.test(before), '必须先 renderNote 再取文本');
});
