#!/usr/bin/env node
/**
 * 弹框正文的图片路径必须绝对化。
 *
 * 背景（真机缺陷）：mdToHtml 产出 assets/<file> 相对路径，那是给 iframe 用的——
 * /view 路由会重写成 /readlater/api/asset/<slug>/<file>，所以阅读页正常。
 * 但 /doc 的 HTML 被弹框直接注入宿主页面，相对路径会解析成 http://host/assets/...
 * → 404，弹框里正文图片全裂。
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { mdToHtml } from '../lib/md.js';

const read = (rel) => readFile(new URL('../' + rel, import.meta.url), 'utf8');

/** 与 index.js 里 /doc 路由同一条规则 */
function absolutize(markup, prefix, slug) {
  const base = prefix + '/asset/' + encodeURIComponent(slug) + '/';
  return String(markup || '')
    .replace(/(src|poster|href)="assets\//g, '$1="' + base)
    .replace(/(src|poster|href)='assets\//g, "$1='" + base);
}

test('mdToHtml 产出的是相对路径（这是 /view 路由重写的前提）', () => {
  const html = mdToHtml('![图](assets/img-01.webp)', { assets: [{ kind: 'image', file: 'img-01.webp' }] });
  const srcs = [...html.matchAll(/src="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(srcs.some((s) => s.startsWith('assets/')), '相对路径是这个模块的约定');
});

test('绝对化后图片与附件都指向 API', () => {
  const html = mdToHtml('见 [附件](assets/doc.pdf)', { assets: [] });
  const out = absolutize(html, '/readlater/api', 'wechat-abc');
  for (const m of out.matchAll(/(?:src|href)="([^"]+)"/g)) {
    assert.ok(m[1].startsWith('/readlater/api/asset/wechat-abc/'), '没绝对化：' + m[1]);
  }
});

test('绝对化不会动已经是 http(s) 或根路径的地址', () => {
  const html = '<p><img src="https://cdn.example.com/a.jpg"><img src="/other/b.jpg"></p>';
  const out = absolutize(html, '/readlater/api', 'x-1');
  assert.ok(out.includes('https://cdn.example.com/a.jpg'));
  assert.ok(out.includes('/other/b.jpg'));
});

test('单引号属性也要处理（真实站点 HTML 常有）', () => {
  const out = absolutize("<img src='assets/a.webp'>", '/readlater/api', 'x-1');
  assert.ok(out.includes("/readlater/api/asset/x-1/a.webp"), out);
});

test('/doc 路由确实做了绝对化（源码契约）', async () => {
  const src = await read('lib/index.js');
  const i = src.indexOf("route === '/doc'");
  assert.ok(i > 0, '找不到 /doc 路由');
  const block = src.slice(i, i + 1600);
  assert.ok(/absolutize/.test(block), '/doc 必须绝对化图片路径');
  assert.ok(/\/asset\//.test(block), '要指向 asset 端点');
});

test('/view 路由的重写规则仍在（iframe 侧不能退化）', async () => {
  const src = await read('lib/index.js');
  assert.ok(/\(src\|poster\|href\)="assets\\\//.test(src) || src.includes('assets\\/'), 'view 路由的重写要保留');
});
