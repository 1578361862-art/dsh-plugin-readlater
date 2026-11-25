#!/usr/bin/env node
/** DEV-21：批注投影形态——正文内联高亮（==…==）+ 脚注（[^n]）+ 兜底段。 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { applyAnnotations, footnoteDefs } from '../lib/annot-markdown.js';
import { renderNote } from '../lib/project.js';

const MD = [
  '第一段：把一张彩色风景照，压成只有纸和墨两个颜色，反而更耐看。',
  '',
  '第二段：这期讲的是半调网屏，靠一张固定网格上的小圆点说话。',
].join('\n');

test('有批注 → ==高亮==[^n]，并给出脚注定义', () => {
  const annots = [{ quote: '纸和墨两个颜色', note: '题眼' }];
  const r = applyAnnotations(MD, annots);
  assert.ok(r.md.includes('==纸和墨两个颜色==[^1]'), r.md);
  assert.deepEqual(footnoteDefs(annots, r.applied), ['[^1]: 题眼']);
});

test('只有高亮没批注 → 只加 ==…==，不编号', () => {
  const r = applyAnnotations(MD, [{ quote: '半调网屏', note: '' }]);
  assert.ok(r.md.includes('==半调网屏=='), r.md);
  assert.ok(!r.md.includes('[^1]'), '不该出现脚注');
  assert.deepEqual(footnoteDefs([{ quote: '半调网屏', note: '' }], r.applied), []);
});

test('多条批注按正文顺序编号（不是按传入顺序）', () => {
  const annots = [
    { quote: '固定网格上的小圆点', note: '第二处' },
    { quote: '纸和墨两个颜色', note: '第一处' },
  ];
  const r = applyAnnotations(MD, annots);
  assert.ok(r.md.indexOf('[^1]') < r.md.indexOf('[^2]'), '编号应跟正文顺序');
  assert.ok(r.md.includes('==纸和墨两个颜色==[^1]'));
  assert.ok(r.md.includes('==固定网格上的小圆点==[^2]'));
});

test('定位不到的进 unresolved，正文不动', () => {
  const r = applyAnnotations(MD, [{ quote: '正文里没有这句', note: 'x' }]);
  assert.equal(r.md, MD);
  assert.equal(r.applied.length, 0);
  assert.equal(r.unresolved.length, 1);
});

test('已知 orphaned 的不再尝试落正文', () => {
  const r = applyAnnotations(MD, [{ quote: '纸和墨两个颜色', note: 'x', orphaned: true }]);
  assert.equal(r.applied.length, 0);
  assert.equal(r.unresolved[0].orphaned, true);
});

test('引文重复出现且无上下文 → 不猜，进 unresolved', () => {
  const md = '重复的一句。重复的一句。';
  const r = applyAnnotations(md, [{ quote: '重复的一句', note: '' }]);
  assert.equal(r.applied.length, 0, '重复又无上下文时不该瞎插');
  assert.equal(r.unresolved.length, 1);
});

test('引文重复但上下文能夹住 → 落到正确那处', () => {
  const md = '开头重复的一句。中间夹着别的。结尾重复的一句。';
  const r = applyAnnotations(md, [{ quote: '重复的一句', prefix: '结尾', suffix: '。', note: '' }]);
  assert.equal(r.applied.length, 1);
  assert.ok(r.md.includes('结尾==重复的一句==。'), r.md);
});

test('区间重叠的只保留前面那条，不产生嵌套 ==', () => {
  const r = applyAnnotations(MD, [
    { quote: '纸和墨两个颜色', note: 'A' },
    { quote: '只有纸和墨两个颜色，反而', note: 'B' },
  ]);
  assert.equal(r.applied.length, 1);
  assert.ok(!/==[^=]*==[^=]*==/.test(r.md), '不该有嵌套');
});

/* ---------------- 端到端：renderNote ---------------- */

const META = (annots) => ({
  slug: 'xhs-t1', id: 't1', platform: 'xhs', platformLabel: '小红书',
  title: '标题', desc: '', url: 'https://x/a', canonicalUrl: 'https://x/a',
  saved: '2026-11-25T00:00:00Z', published: '2026-11-25T00:00:00Z',
  status: 'unread', layout: 'article', tags: [], assets: [], annotations: annots,
});
const BODY = '<p>把一张彩色风景照，压成只有纸和墨两个颜色，反而更耐看。</p><p>靠一张固定网格上的小圆点说话。</p>';

test('renderNote：正文内联高亮 + 脚注定义', () => {
  const md = renderNote(META([{ quote: '纸和墨两个颜色', note: '减法比加法难' }]), BODY, 'abcd1234');
  assert.ok(md.includes('==纸和墨两个颜色==[^1]'), md);
  assert.ok(md.includes('[^1]: 减法比加法难'));
});

test('renderNote：全部落到正文时，不出现兜底段', () => {
  const md = renderNote(META([{ quote: '纸和墨两个颜色', note: 'x' }]), BODY, 'abcd1234');
  assert.ok(!md.includes('未落到正文的标注'), md);
});

test('renderNote：定位不到的有独立兜底段并说明原因', () => {
  const md = renderNote(META([{ quote: '正文没有这句', note: 'y' }]), BODY, 'abcd1234');
  assert.ok(md.includes('## 未落到正文的标注'));
  assert.ok(md.includes('> 正文没有这句'));
  assert.ok(!md.includes('=='), '不该凭空产生高亮');
});

test('renderNote：没有标注时不出现任何标注相关内容', () => {
  const md = renderNote(META([]), BODY, 'abcd1234');
  assert.ok(!md.includes('=='));
  assert.ok(!md.includes('[^'));
  assert.ok(!md.includes('未落到正文'));
});
