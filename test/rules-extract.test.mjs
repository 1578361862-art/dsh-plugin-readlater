#!/usr/bin/env node
/** DEV-01 规则 schema 校验 + DEV-03 声明式取值引擎。 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { embeddedJson, extractFields, getPath, validateRule, validateRules } from '../lib/rules-extract.js';

/* ---------------- 取值：点路径 ---------------- */

test('getPath：点路径与数组下标', () => {
  const obj = { a: { b: [{ c: 'hit' }] } };
  assert.equal(getPath(obj, 'a.b.0.c'), 'hit');
  assert.equal(getPath(obj, ''), obj);
  assert.equal(getPath(obj, 'a.nope.deep'), undefined);
  assert.equal(getPath(null, 'a'), undefined);
});

/* ---------------- 取值：内嵌 JSON ---------------- */

test('embeddedJson：按 script id 取并解析', () => {
  const payload = JSON.stringify({ props: { note: { title: 'T' } } });
  const html = `<html><head><script id="__NEXT_DATA__">${payload}</script></head></html>`;
  assert.equal(embeddedJson(html, '__NEXT_DATA__').props.note.title, 'T');
  assert.equal(embeddedJson(html, 'nope'), undefined);
});

test('embeddedJson：容忍前置赋值与尾分号（抖音 _ROUTER_DATA 形态）', () => {
  const payload = JSON.stringify({ loaderData: { video: { desc: '描述' } } });
  const html = `<script id="_ROUTER_DATA">window._ROUTER_DATA = ${payload};</script>`;
  const got = embeddedJson(html, '_ROUTER_DATA');
  assert.ok(got, '应能宽松解析');
  assert.equal(got.loaderData.video.desc, '描述');
});

test('embeddedJson：内容不是 JSON 时返回 undefined，不抛', () => {
  const html = '<script id="x">这不是 JSON</script>';
  assert.equal(embeddedJson(html, 'x'), undefined);
});

/* ---------------- 取值：DOM 与 meta ---------------- */

test('dom：选择器取文本 / 属性 / 全量', () => {
  const html = '<h1 class="t">标题</h1><img src="/a.jpg"><img src="/b.jpg">';
  const r = extractFields(html, {
    dom: [
      { field: 'title', selector: 'h1.t' },
      { field: 'firstSrc', selector: 'img', attr: 'src' },
      { field: 'allSrc', selector: 'img', attr: 'src', all: true },
    ],
  });
  assert.equal(r.fields.title, '标题');
  assert.equal(r.fields.firstSrc, '/a.jpg');
  assert.deepEqual(r.fields.allSrc, ['/a.jpg', '/b.jpg']);
});

test('meta：property 与 name 两种写法都能取', () => {
  const html = '<meta property="og:title" content="OG"><meta name="author" content="小明">';
  const r = extractFields(html, {
    meta: [{ field: 'ogTitle', property: 'og:title' }, { field: 'author', name: 'author' }],
  });
  assert.equal(r.fields.ogTitle, 'OG');
  assert.equal(r.fields.author, '小明');
});

test('三通道合并：内嵌 JSON 优先，required 缺失如实报告', () => {
  const payload = JSON.stringify({ d: { title: '内嵌' } });
  const html = `<script id="S">${payload}</script><h1>DOM标题</h1><meta name="author" content="作者">`;
  const r = extractFields(html, {
    embeddedJSON: [{ scriptId: 'S', map: { title: 'd.title' } }],
    dom: [{ field: 'domTitle', selector: 'h1' }],
    meta: [{ field: 'author', name: 'author' }],
    required: ['title', 'author', 'missingOne'],
  });
  assert.equal(r.fields.title, '内嵌', '内嵌 JSON 应覆盖 DOM 同名');
  assert.equal(r.fields.domTitle, 'DOM标题');
  assert.equal(r.fields.author, '作者');
  assert.deepEqual(r.missing, ['missingOne']);
});

test('取不到时不给空串（避免把「没有」写成空标题）', () => {
  const r = extractFields('<h1></h1>', { dom: [{ field: 'title', selector: 'h1' }] });
  assert.equal('title' in r.fields, false);
});

test('空 HTML 不抛错', () => {
  const r = extractFields('', { dom: [{ field: 't', selector: 'h1' }] });
  assert.deepEqual(r.fields, {});
});

/* ---------------- schema 校验 ---------------- */

test('validateRule：合法规则通过', () => {
  const v = validateRule({ id: 'xhs', label: '小红书', hosts: [/x/], priority: 10, handler: 'xhs' });
  assert.equal(v.ok, true, JSON.stringify(v.errors));
});

test('validateRule：缺字段与类型错误逐条报出', () => {
  const v = validateRule({ id: 'X', hosts: 'no', priority: 'high' });
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => /id 只能小写/.test(e)));
  assert.ok(v.errors.some((e) => /缺 label/.test(e)));
  assert.ok(v.errors.some((e) => /hosts/.test(e)));
  assert.ok(v.errors.some((e) => /priority/.test(e)));
});

test('validateRule：handler 必须存在实现（可选校验）', () => {
  const v = validateRule(
    { id: 'a', label: 'A', hosts: [/a/], handler: 'ghost' },
    { knownHandlers: ['xhs', 'wechat'] },
  );
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => /没有对应实现/.test(e)));
});

test('validateRule：extract 结构不对会报', () => {
  const v = validateRule({
    id: 'a', label: 'A', hosts: [/a/],
    extract: { dom: 'not-array', embeddedJSON: [{ map: {} }] },
  });
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => /extract\.dom 必须是数组/.test(e)));
  assert.ok(v.errors.some((e) => /缺 scriptId/.test(e)));
});

test('validateRule：字段类型必须是已知类型', () => {
  const v = validateRule({ id: 'a', label: 'A', hosts: [/a/], fields: { title: 'weird' } });
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => /类型/.test(e)));
});

test('validateRules：id 重复被拦下', () => {
  const r = validateRules([
    { id: 'dup', label: 'A', hosts: [/a/] },
    { id: 'dup', label: 'B', hosts: [/b/] },
  ]);
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /id 重复/.test(e)));
});
