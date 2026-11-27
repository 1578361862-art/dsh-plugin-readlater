#!/usr/bin/env node
/**
 * 投影样本比对（离线，不碰真库与 Obsidian）。
 *
 * 造三类正文验证 renderNote 的输出结构：
 *   - 短正文（只有一段）
 *   - 长正文（多段落 + 标题 + 列表）
 *   - 含特殊字符（围栏代码、竖线表格、== 与 [] 等 Markdown 元字符）
 *
 * 重点不是「字对不对」，而是：frontmatter 不坏、正文不被二次转义、
 * 标注高亮落在正确句子、失效项不静默丢。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { renderNote } from '../lib/project.js';

const META = (over = {}) => ({
  slug: 'xhs-t1', id: 'abcd1234', platform: 'xhs', platformLabel: '小红书',
  title: '标题', url: 'https://x/a', canonicalUrl: 'https://x/a',
  author: '作者', saved: '2026-11-25T00:00:00Z', published: '2026-11-20T00:00:00Z',
  status: 'unread', layout: 'article', tags: [], assets: [],
  ...over,
});

const short = '<p>只有一段话，很短的正文。</p>';
const long =
  '<h2>第一节</h2><p>第一段讲配色。</p><p>第二段讲网屏。</p>' +
  '<ul><li>要点一</li><li>要点二</li></ul>' +
  '<h3>小节</h3><p>最后一段收尾。</p>';
const tricky =
  '<p>这里有等号 == 和方括号 [链接] 还有竖线 | 以及反引号 `。</p>' +
  '<pre><code>const a = 1;\nif (a &lt; 2) { }</code></pre>' +
  '<p>结尾一句。</p>';

/* ---------- frontmatter ---------- */

test('frontmatter：必需字段齐全且是合法 YAML 片段', () => {
  const md = renderNote(META(), short, 'abcd1234');
  for (const key of ['managed_by', 'managed', 'readlater_id', 'source', 'url', 'author', 'saved', 'status', 'layout', 'asset_dir']) {
    assert.ok(new RegExp('^' + key + ':', 'm').test(md), '缺字段 ' + key);
  }
  assert.ok(md.startsWith('---'), '要以 frontmatter 开头');
  assert.ok(/\n---\n/.test(md), 'frontmatter 要闭合');
});

test('frontmatter：标题里的引号与冒号不破坏 YAML', () => {
  const md = renderNote(META({ title: '他说："引号" 与 \'单引号\'' }), short, 'abcd1234');
  const fm = md.slice(0, md.indexOf('\n---\n', 3));
  // title 出现在正文标题行，frontmatter 里不应把未转义引号直接塞进去
  assert.ok(fm.split('\n').every((l) => !/^title: ["']?[^"']*["'][^"']*["']/.test(l)), 'frontmatter 里的引号要规范化');
});

test('token 不进笔记：url 用 canonicalUrl（已去跟踪参数）', () => {
  const md = renderNote(META({
    url: 'https://x/a?xsec_token=SECRET',
    canonicalUrl: 'https://x/a',
  }), short, 'abcd1234');
  assert.ok(!md.includes('xsec_token'), '分享链接里的 token 不该写进笔记');
  assert.ok(md.includes('https://x/a'));
});

/* ---------- 正文结构 ---------- */

test('短正文：一段话完整出现，且有「正文」小节', () => {
  const md = renderNote(META(), short, 'abcd1234');
  assert.ok(md.includes('## 正文'));
  assert.ok(md.includes('只有一段话，很短的正文。'));
});

test('长正文：标题层级与列表都保留', () => {
  const md = renderNote(META(), long, 'abcd1234');
  assert.ok(/^## 第一节$/m.test(md) || md.includes('## 第一节'), 'h2 要成为二级标题');
  assert.ok(/^### 小节$/m.test(md) || md.includes('### 小节'), 'h3 要成为三级标题');
  // turndown 的列表缩进是三种空格，所以用宽松匹配
  assert.ok(/^-\s+要点一/m.test(md), '列表要保留：' + md.slice(0, 400));
  assert.ok(md.includes('最后一段收尾。'));
});

test('特殊字符：等号方括号竖线原样保留，不被吃掉', () => {
  const md = renderNote(META(), tricky, 'abcd1234');
  assert.ok(md.includes('=='), '原文里的等号要保留');
  assert.ok(md.includes('[链接]') || md.includes('\\[链接\\]'), '方括号要么保留要么正常转义');
  assert.ok(md.includes('|'), '竖线要保留');
});

test('代码块：围栏语法成立，内容里的尖括号没被二次转义成实体', () => {
  const md = renderNote(META(), tricky, 'abcd1234');
  assert.ok(/```/.test(md), '要有围栏代码块');
  assert.ok(!md.includes('&lt;'), '正文里不该出现 HTML 实体（说明转义没还原）');
});

test('没有正文时不出空的「正文」段落', () => {
  const md = renderNote(META({ desc: '这是描述' }), '', 'abcd1234');
  assert.ok(md.includes('这是描述'), 'desc 要作为摘要出现');
  assert.ok(!/## 正文\s*\n\s*\n##/.test(md), '不该留一个空正文段');
});

/* ---------- 标注 ---------- */

test('标注：高亮落在正确句子，脚注在正文之后', () => {
  const md = renderNote(META({ annotations: [{ quote: '讲配色', note: '重点' }] }), long, 'abcd1234');
  assert.ok(md.includes('==讲配色==[^1]'), '高亮与脚注标记：\n' + md);
  assert.ok(md.includes('[^1]: 重点'));
  const bodyAt = md.indexOf('## 正文');
  const defAt = md.indexOf('[^1]: 重点');
  assert.ok(defAt > bodyAt, '脚注定义要在正文之后');
});

test('标注：只有高亮没有批注时不产生脚注', () => {
  const md = renderNote(META({ annotations: [{ quote: '讲网屏' }] }), long, 'abcd1234');
  assert.ok(md.includes('==讲网屏=='), md);
  assert.ok(!md.includes('[^1]'), '没批注就不该有脚注编号');
});

test('标注：定位不到的不静默丢，进兜底段并保留引文', () => {
  const md = renderNote(META({ annotations: [{ quote: '这句正文里没有', note: '备注' }] }), long, 'abcd1234');
  assert.ok(md.includes('## 未落到正文的标注'), md);
  assert.ok(md.includes('> 这句正文里没有'), '引文要保留');
  assert.ok(md.includes('备注'), '批注内容要保留');
});

test('标注：多条按正文出现顺序编号', () => {
  const md = renderNote(META({ annotations: [
    { quote: '讲网屏', note: 'B' },
    { quote: '讲配色', note: 'A' },
  ] }), long, 'abcd1234');
  assert.ok(md.indexOf('==讲配色==[^1]') > 0, md);
  assert.ok(md.indexOf('==讲网屏==[^2]') > 0, md);
});

/* ---------- 图片与资源 ---------- */

test('图片：引用 assets/<id8>/<file> 相对路径（投影用，不是 API 地址）', () => {
  const md = renderNote(META({
    layout: 'gallery',
    assets: [{ kind: 'image', file: 'img-01.webp' }],
  }), '', 'abcd1234');
  assert.ok(md.includes('assets/abcd1234/img-01.webp'), md);
  assert.ok(!md.includes('/readlater/api/'), '投影里不该出现本地 API 地址');
});

test('标签：写进 frontmatter 的 tags 列表（Obsidian 属性）', () => {
  const md = renderNote(META({ tags: ['印刷', '排版'] }), short, 'abcd1234');
  const fm = md.slice(0, md.indexOf('\n---\n', 3));
  assert.ok(/^tags:$/m.test(fm), 'frontmatter 要有 tags 键');
  assert.ok(/- "?印刷"?/.test(fm), '标签要列出来：' + fm.slice(-120));
  assert.ok(/- "?排版"?/.test(fm));
});
