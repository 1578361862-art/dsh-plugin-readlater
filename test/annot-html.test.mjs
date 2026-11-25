#!/usr/bin/env node
/** 弹框正文：高亮注入（annotateHtml）+ 排版依赖的 HTML 结构。 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { annotateHtml } from '../lib/annot-html.js';

const HTML = '<p>把一张彩色风景照，压成只有纸和墨两个颜色。</p><p>靠一张固定网格上的小圆点说话。</p>';

test('注入 mark，带 data-annot', () => {
  const r = annotateHtml(HTML, [{ id: 'a1', quote: '纸和墨两个颜色', note: '题眼' }]);
  assert.ok(r.html.includes('<mark data-annot="a1">纸和墨两个颜色'), r.html);
  assert.deepEqual(r.placed, ['a1']);
});

test('有批注的加序号，只有高亮的不加', () => {
  const r = annotateHtml(HTML, [
    { id: 'a1', quote: '纸和墨两个颜色', note: '题眼' },
    { id: 'a2', quote: '固定网格上的小圆点', note: '' },
  ]);
  assert.ok(/<mark data-annot="a1">[^<]*<span class="rl-msup">1<\/span>/.test(r.html), r.html);
  assert.ok(!/data-annot="a2">[^<]*rl-msup/.test(r.html), 'a2 不该有序号');
});

test('跨内联标签的引文能拆成两段 mark，序号只在最后一段', () => {
  const html = '<p>压成只有<strong>纸和墨</strong>两个颜色。</p>';
  const r = annotateHtml(html, [{ id: 'a1', quote: '只有纸和墨两个', note: 'n' }]);
  assert.equal(r.placed.length, 1);
  const marks = r.html.match(/<mark data-annot="a1">/g) || [];
  // 引文跨了三个文本节点：'只有' + <strong>纸和墨</strong> + '两个' → 三段 mark
  assert.equal(marks.length, 3, r.html);
  assert.equal((r.html.match(/rl-msup/g) || []).length, 1, '序号只能有一个');
  assert.ok(r.html.includes('<strong>'), '原有标签要留着');
});

test('引文出现多次 → 不猜，不进 placed', () => {
  const html = '<p>重复的一句。重复的一句。</p>';
  const r = annotateHtml(html, [{ id: 'a1', quote: '重复的一句', note: '' }]);
  assert.deepEqual(r.placed, []);
  assert.ok(!r.html.includes('<mark'), '不该硬插');
});

test('定不到的引文原样返回', () => {
  const r = annotateHtml(HTML, [{ id: 'a1', quote: '正文没有这句', note: 'x' }]);
  assert.deepEqual(r.placed, []);
  assert.equal(r.html.includes('<mark'), false);
});

test('orphaned 的不注入', () => {
  const r = annotateHtml(HTML, [{ id: 'a1', quote: '纸和墨两个颜色', note: 'x', orphaned: true }]);
  assert.deepEqual(r.placed, []);
});

test('重叠区间只保留靠前的', () => {
  const r = annotateHtml(HTML, [
    { id: 'a1', quote: '纸和墨两个颜色', note: 'A' },
    { id: 'a2', quote: '只有纸和墨两个颜色。', note: 'B' },
  ]);
  assert.equal(r.placed.length, 1, '重叠的只留一条');
  // a2 含「只有」，在正文里起点更早，所以它胜出
  assert.equal(r.placed[0], 'a2');
});

test('无标注时原样返回', () => {
  const r = annotateHtml(HTML, []);
  assert.equal(r.html, HTML);
});

test('空 HTML 不抛', () => {
  const r = annotateHtml('', [{ id: 'a1', quote: 'x', note: '' }]);
  assert.equal(r.html, '');
});

test('块级结构（标题/列表）在注入后仍完整', () => {
  const html = '<h2>标题</h2><ul><li>一</li><li>二</li></ul><p>正文有纸和墨。</p>';
  const r = annotateHtml(html, [{ id: 'a1', quote: '纸和墨', note: '' }]);
  assert.ok(r.html.includes('<h2>标题</h2>'), r.html);
  assert.ok(r.html.includes('<ul>') && r.html.includes('<li>一</li>'));
});
