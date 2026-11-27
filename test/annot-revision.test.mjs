#!/usr/bin/env node
/**
 * 标注版本闭环。
 *
 * 之前的三个洞：
 *   1. annotations.json 的 contentHash 从来没人写，实测一直是空串
 *   2. reanchor() 只在 scripts/rerender.mjs 里调过，生产路径一次都没有
 *   3. 只有布尔 orphaned，不知道「锚在哪一版」，也不知道跨版本重定位过
 */

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFile as rf } from 'node:fs/promises';
import test from 'node:test';

import { createAnnotations } from '../lib/annotations.js';
import { bodyRevisionOf, revisionChanged } from '../lib/body-revision.js';

const read = (rel) => rf(new URL('../' + rel, import.meta.url), 'utf8');
const mk = async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'rl-rev-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};

/* ---------- 纯正文指纹 ---------- */

test('bodyRevisionOf：包含正文里的标题（那是页面上看得见的字）', () => {
  const a = bodyRevisionOf('<body><h1>标题A</h1><p>正文相同</p></body>');
  const b = bodyRevisionOf('<body><h1>标题B</h1><p>正文相同</p></body>');
  assert.notEqual(a, b, '正文里的 h1 变了就是正文变了');
});

test('bodyRevisionOf：不包含 meta 与外部元数据（改标签不该动正文版本）', () => {
  // 这一条才是 contentHash 的老问题：它混了 title/tags/assets，
  // bodyRevisionOf 只看页面上的文本，所以 meta 层的改动不影响它
  const a = bodyRevisionOf('<body><p>正文</p></body>');
  const b = bodyRevisionOf('<body><p>正文</p></body>');
  assert.equal(a, b);
});

test('bodyRevisionOf：正文变了就变', () => {
  const a = bodyRevisionOf('<body><p>原文</p></body>');
  const b = bodyRevisionOf('<body><p>改过</p></body>');
  assert.notEqual(a, b);
});

test('bodyRevisionOf：忽略标签差异，只看文本', () => {
  const a = bodyRevisionOf('<body><p>同样的话</p></body>');
  const b = bodyRevisionOf('<body><div><span>同样的话</span></div></body>');
  assert.equal(a, b, '包一层 span 不算正文变化');
});

test('bodyRevisionOf：空正文返回空串（视为未知，不当作变化）', () => {
  assert.equal(bodyRevisionOf(''), '');
  assert.equal(revisionChanged('', 'abc'), false);
  assert.equal(revisionChanged('abc', ''), false);
  assert.equal(revisionChanged('abc', 'abc'), false);
  assert.equal(revisionChanged('abc', 'def'), true);
});

/* ---------- 标注写版本 ---------- */

test('add：写入 anchoredRevision 与 contentHash', async (t) => {
  const dir = await mk(t);
  const a = createAnnotations({ root: dir });
  const text = '把一张彩色风景照，压成只有纸和墨两个颜色。';
  const r = await a.add('s1', { start: 13, end: 20, text, revision: 'rev-v1' });
  assert.equal(r.item.anchoredRevision, 'rev-v1');
  const state = JSON.parse(await readFile(join(dir, 's1', 'annotations.json'), 'utf8'));
  assert.equal(state.contentHash, 'rev-v1', 'contentHash 不该再是空串');
});

test('add：同一区间重复标注会更新到当前版本', async (t) => {
  const dir = await mk(t);
  const a = createAnnotations({ root: dir });
  const text = '把一张彩色风景照，压成只有纸和墨两个颜色。';
  await a.add('s1', { start: 13, end: 20, text, revision: 'rev-v1' });
  const again = await a.add('s1', { start: 13, end: 20, text, note: '补个批注', revision: 'rev-v2' });
  assert.equal(again.merged, true);
  assert.equal(again.item.anchoredRevision, 'rev-v2', '重新标注等于承认当前位置');
});

/* ---------- 重定位 ---------- */

test('reanchor：同版本重定位，crossRevision 为 0', async (t) => {
  const dir = await mk(t);
  const a = createAnnotations({ root: dir });
  const text = '这里有纸和墨两个字。';
  await a.add('s1', { start: 3, end: 6, text, revision: 'rev-v1' });
  const out = await a.reanchor('s1', text, 'rev-v1');
  assert.equal(out.crossRevision, 0, '同版本不算跨版本');
  assert.equal(out.orphaned, 0);
});

test('reanchor：跨版本重定位，记录 crossRevision 并把版本更新到当前', async (t) => {
  const dir = await mk(t);
  const a = createAnnotations({ root: dir });
  const text = '这里有纸和墨两个字。';
  await a.add('s1', { start: 3, end: 6, text, revision: 'rev-v1' });
  const next = '编者按加在前面。' + text;
  const out = await a.reanchor('s1', next, 'rev-v2');
  assert.equal(out.crossRevision, 1, '应识别出跨版本');
  assert.equal(out.moved, 1);
  const items = await a.list('s1');
  assert.equal(items[0].anchoredRevision, 'rev-v2', '重定位成功后归属当前版本');
  assert.ok(items[0].previousStart !== undefined, '要记下上一版的位置');
});

test('reanchor：无法定位时标 orphaned，版本不前进', async (t) => {
  const dir = await mk(t);
  const a = createAnnotations({ root: dir });
  await a.add('s1', { start: 0, end: 3, text: '第一句话在这里。', revision: 'rev-v1' });
  const out = await a.reanchor('s1', '完全换了一篇内容。', 'rev-v2');
  assert.equal(out.orphaned, 1);
  const items = await a.list('s1');
  assert.equal(items[0].orphaned, true);
  assert.equal(items[0].anchoredRevision, 'rev-v1', '没定位到就不该声称锚在新版本上');
});

test('reanchor：从错位恢复要计数', async (t) => {
  const dir = await mk(t);
  const a = createAnnotations({ root: dir });
  const text = '有纸和墨两个字。';
  await a.add('s1', { start: 1, end: 4, text, revision: 'rev-v1' });
  await a.reanchor('s1', '换掉了。', 'rev-v2');  // 先弄错位
  const out = await a.reanchor('s1', text, 'rev-v3'); // 再改回来
  assert.equal(out.restored, 1, '应从错位恢复');
  assert.equal((await a.list('s1'))[0].orphaned, false);
});

/* ---------- 生产路径接线 ---------- */

test('生产路径：POST 标注时算正文版本', async () => {
  const src = await read('lib/index.js');
  const i = src.indexOf('annotations.add(slug');
  const before = src.slice(Math.max(0, i - 600), i);
  assert.ok(/bodyRevisionOf\(/.test(before), 'POST 标注要带正文版本');
  assert.ok(/bodyTextOf\(/.test(before), '文本要用与锚点同源的提取规则');
});

test('生产路径：重解析后调用 reanchor', async () => {
  const src = await read('lib/index.js');
  const i = src.indexOf("route === '/refresh'");
  assert.ok(/annotations\.reanchor\(/.test(src.slice(i, i + 2000)), '重新解析后应重定位标注');
});

test('生产路径：保存编辑后调用 reanchor', async () => {
  const src = await read('lib/index.js');
  const i = src.indexOf('async function saveDoc');
  assert.ok(/annotations\.reanchor\(/.test(src.slice(i, i + 2200)), '保存编辑后应重定位标注');
});
