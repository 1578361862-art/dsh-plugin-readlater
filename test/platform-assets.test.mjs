#!/usr/bin/env node
/**
 * platformData 归一 + 资产清单升级。
 *
 * 两件事都是「为以后加东西留位置」：
 *   - platformData：平台私有字段不再摊在 meta 顶层，新平台加一个键即可
 *   - assets：order/sha1/role 显式化，删图后顺序与封面能正确重算
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { platformDataOf, platformFieldOf, PLATFORM_DATA_VERSION } from '../lib/platform-data.js';
import { normalizeAssets, coverOf, removeAsset, roleOf, sha1Of } from '../lib/assets.js';
import { createStore } from '../lib/store.js';

/* ---------- platformData ---------- */

test('platformDataOf：结构是 {platform, v, [platform]: fields}', () => {
  const pdv = platformDataOf('xhs', { authorId: 'u1', ipLocation: '上海', stats: { liked: 3 } });
  assert.equal(pdv.platform, 'xhs');
  assert.equal(pdv.v, PLATFORM_DATA_VERSION);
  assert.ok(!('authorId' in pdv), '私有字段不该摊在顶层');
  assert.equal(pdv.xhs.ipLocation, '上海');
});

test('platformDataOf：没有任何字段时返回 null（不留空壳）', () => {
  assert.equal(platformDataOf('xhs', {}), null);
  assert.equal(platformDataOf('xhs', { ipLocation: '', stats: null }), null);
  assert.equal(platformDataOf('', { ipLocation: '上海' }), null);
});

test('platformFieldOf：优先读 platformData，回退老字段（269 篇既有数据要靠它）', () => {
  const withPd = { platformData: platformDataOf('xhs', { ipLocation: '上海' }) };
  assert.equal(platformFieldOf(withPd, 'ipLocation'), '上海');
  const legacy = { ipLocation: '北京' };
  assert.equal(platformFieldOf(legacy, 'ipLocation'), '北京', '老数据要能读');
  assert.equal(platformFieldOf({}, 'ipLocation'), undefined);
});

test('platformDataOf：微信只带 siteName，不产生 xhs 键', () => {
  const pdv = platformDataOf('wechat', { siteName: 'APPSO' });
  assert.equal(pdv.wechat.siteName, 'APPSO');
  assert.equal(pdv.xhs, undefined);
});

/* ---------- 资产 ---------- */

test('normalizeAssets：补 order/role，第一张图是 cover', async () => {
  const out = await normalizeAssets([
    { file: 'a.jpg', kind: 'image' },
    { file: 'b.jpg', kind: 'image' },
    { file: 'v.mp4', kind: 'video' },
  ]);
  assert.deepEqual(out.map((a) => a.order), [0, 1, 2]);
  assert.equal(out[0].role, 'cover');
  assert.equal(out[1].role, 'body');
  assert.equal(out[2].role, 'video');
});

test('normalizeAssets：保留已有 order 并按它排序', async () => {
  const out = await normalizeAssets([
    { file: 'b.jpg', order: 1, kind: 'image' },
    { file: 'a.jpg', order: 0, kind: 'image' },
  ]);
  assert.deepEqual(out.map((a) => a.file), ['a.jpg', 'b.jpg'], '应按 order 排，不按数组序');
});

test('normalizeAssets：order 压实时不留空洞', async () => {
  const out = await normalizeAssets([
    { file: 'a.jpg', order: 0, kind: 'image' },
    { file: 'c.jpg', order: 5, kind: 'image' },
  ]);
  assert.deepEqual(out.map((a) => a.order), [0, 1], '删图留下的空号要压实');
});

test('normalizeAssets：给了 readFile 就补 sha1', async () => {
  const out = await normalizeAssets([{ file: 'a.jpg', kind: 'image' }], async () => Buffer.from('hello'));
  assert.equal(out[0].sha1, sha1Of(Buffer.from('hello')));
});

test('normalizeAssets：读不到文件不抛，只是没有 sha1', async () => {
  const out = await normalizeAssets([{ file: 'x.jpg', kind: 'image' }], async () => null);
  assert.equal(out[0].sha1, undefined);
  assert.equal(out.length, 1);
});

test('coverOf：优先 role=cover，没有就回退第一张图', () => {
  assert.equal(coverOf([{ file: 'a.jpg', role: 'body' }, { file: 'b.jpg', role: 'cover' }]).file, 'b.jpg');
  assert.equal(coverOf([{ file: 'a.jpg', kind: 'image' }]).file, 'a.jpg');
  assert.equal(coverOf([]), null);
});

test('removeAsset：删掉后顺序重排，且封面有人顶上', () => {
  const list = [
    { file: 'a.jpg', kind: 'image', order: 0, role: 'cover' },
    { file: 'b.jpg', kind: 'image', order: 1, role: 'body' },
    { file: 'c.jpg', kind: 'image', order: 2, role: 'body' },
  ];
  const out = removeAsset(list, 'a.jpg');
  assert.deepEqual(out.map((x) => x.file), ['b.jpg', 'c.jpg']);
  assert.deepEqual(out.map((x) => x.order), [0, 1], '删后要压实');
  assert.equal(coverOf(out).file, 'b.jpg', '删掉封面后第二张要顶上');
});

test('removeAsset：删非封面时不动封面', () => {
  const list = [
    { file: 'a.jpg', kind: 'image', order: 0, role: 'cover' },
    { file: 'b.jpg', kind: 'image', order: 1, role: 'body' },
  ];
  const out = removeAsset(list, 'b.jpg');
  assert.equal(coverOf(out).file, 'a.jpg');
});

test('roleOf：视频音频各自成型，不看位置', () => {
  assert.equal(roleOf({ kind: 'video' }, 5), 'video');
  assert.equal(roleOf({ kind: 'audio' }, 8), 'audio');
});

/* ---------- store.assetPath 的坑 ---------- */

test('store.assetPath 是 async 的（迁移脚本曾因没 await 而拿不到路径）', async () => {
  const store = createStore();
  const p = store.assetPath('x-1', 'img-01.jpg');
  assert.equal(typeof p.then, 'function', '返回的是 Promise');
  assert.ok(String(await p).endsWith('img-01.jpg'));
});
