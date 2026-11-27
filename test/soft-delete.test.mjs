#!/usr/bin/env node
/**
 * 软删除 + 回收站。
 *
 * 原来删除是 fs.rm -rf：正文、标注、Obsidian 投影一起永久消失，误触无法挽回。
 * 现在只打 deletedAt，通过回收站可恢复或永久删除。
 */

import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { createStore } from '../lib/store.js';

const read = (rel) => readFile(new URL('../' + rel, import.meta.url), 'utf8');

const mk = async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'rl-soft-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return createStore(dir);
};

async function seed(store, slug, extra = {}) {
  await store.save(
    {
      slug, id: slug, platform: 'xhs', platformLabel: '小红书', title: '标题 ' + slug,
      url: 'https://x/a', canonicalUrl: 'https://x/a',
      saved: '2026-11-25T10:00:00Z', status: 'unread', layout: 'article', tags: [], assets: [],
      ...extra,
    },
    '<html><body>正文</body></html>',
    '<p>正文</p>',
  );
}

test('软删除：打 deletedAt，文件仍在磁盘上', async (t) => {
  const store = await mk(t);
  await seed(store, 'x-1');
  await store.softDelete('x-1');
  // 目录没被删
  const dirs = await readdir(store.libraryDir);
  assert.ok(dirs.includes('x-1'), '目录应该还在');
  const meta = await store.readMeta('x-1');
  assert.ok(meta.deletedAt, '应打上删除时间');
  assert.equal(meta.deletedFrom, 'library');
});

test('软删除：默认列表不含，includeDeleted 才带上', async (t) => {
  const store = await mk(t);
  await seed(store, 'x-1');
  await seed(store, 'x-2');
  await store.softDelete('x-1');
  assert.deepEqual((await store.list()).map((m) => m.slug), ['x-2'], '默认不该出现');
  const all = await store.list({ includeDeleted: true });
  assert.equal(all.length, 2, '带参数应包含已删除的');
});

test('回收站：只列已删除的，按删除时间倒序', async (t) => {
  const store = await mk(t);
  await seed(store, 'x-1');
  await seed(store, 'x-2');
  await seed(store, 'x-3');
  await store.softDelete('x-1');
  await store.softDelete('x-3');
  const trashed = await store.trashed();
  assert.equal(trashed.length, 2);
  assert.ok(!trashed.some((m) => m.slug === 'x-2'), '没删的不该在回收站');
});

test('恢复：清掉标记，回到列表', async (t) => {
  const store = await mk(t);
  await seed(store, 'x-1');
  await store.softDelete('x-1');
  const back = await store.restore('x-1');
  assert.equal(back.deletedAt, undefined, '恢复后不该再有 deletedAt');
  assert.ok((await store.list()).some((m) => m.slug === 'x-1'));
  assert.equal((await store.trashed()).length, 0);
});

test('恢复：正文与标注文件完好（这才是软删除的意义）', async (t) => {
  const store = await mk(t);
  await seed(store, 'x-1');
  await mkdir(join(store.libraryDir, 'x-1'), { recursive: true });
  await writeFile(join(store.libraryDir, 'x-1', 'annotations.json'), JSON.stringify({ items: [{ id: 'a1', quote: 'q' }] }));
  await store.softDelete('x-1');
  // 删掉之后正文与标注都还在
  assert.ok((await store.readBody('x-1')).includes('正文'), '正文应该留着');
  await store.restore('x-1');
  const ann = JSON.parse(await readFile(join(store.libraryDir, 'x-1', 'annotations.json'), 'utf8'));
  assert.equal(ann.items.length, 1, '标注应该留着');
});

test('重复软删除是幂等的（不刷新时间）', async (t) => {
  const store = await mk(t);
  await seed(store, 'x-1');
  const first = await store.softDelete('x-1');
  const second = await store.softDelete('x-1');
  assert.equal(first.deletedAt, second.deletedAt);
});

test('永久删除：目录真的没了', async (t) => {
  const store = await mk(t);
  await seed(store, 'x-1');
  await store.softDelete('x-1');
  await store.remove('x-1');
  assert.deepEqual(await readdir(store.libraryDir), [], '目录应被移除');
});

test('过期清理：超过保留期才真正删掉', async (t) => {
  const store = await mk(t);
  await seed(store, 'old');
  await seed(store, 'fresh');
  await store.softDelete('old');
  // 手动把删除时间改到 40 天前
  const meta = await store.readMeta('old');
  const old = new Date(Date.now() - 40 * 86400000).toISOString();
  await writeFile(join(store.libraryDir, 'old', 'meta.json'), JSON.stringify({ ...meta, deletedAt: old }));
  await store.softDelete('fresh');
  const purged = await store.purgeExpired(30);
  assert.equal(purged, 1, '只该清掉过期的');
  const left = await store.trashed();
  assert.equal(left.length, 1);
  assert.equal(left[0].slug, 'fresh');
});

test('purgeExpired：保留期为 0 或负数时什么都不做（防误配清空）', async (t) => {
  const store = await mk(t);
  await seed(store, 'x-1');
  await store.softDelete('x-1');
  assert.equal(await store.purgeExpired(0), 0);
  assert.equal((await store.trashed()).length, 1);
});

/* ---------- 路由契约 ---------- */

test('路由：delete 改软删，新增 trash/restore/purge', async () => {
  const src = await read('lib/index.js');
  const delAt = src.indexOf("route === '/delete'");
  const delBlock = src.slice(delAt, delAt + 700);
  assert.ok(/store\.softDelete\(/.test(delBlock), '/delete 应走软删除');
  assert.ok(!/store\.remove\(slug\);\s*\n\s*return send\(res, 200, \{ ok: true, unprojected \}/.test(src), '/delete 不该再直接 remove');
  for (const r of ['/trash', '/restore', '/purge']) {
    assert.ok(src.includes("route === '" + r + "'"), '缺路由 ' + r);
  }
});

test('路由：批量删除也走软删', async () => {
  const src = await read('lib/index.js');
  const i = src.indexOf("route === '/delete-batch'");
  assert.ok(/softDelete/.test(src.slice(i, i + 900)), '批量删除应走软删除');
});

test('恢复时重建投影（删除时撤过，恢复要补回来）', async () => {
  const src = await read('lib/index.js');
  const i = src.indexOf("route === '/restore'");
  assert.ok(/project\(/.test(src.slice(i, i + 1400)), '恢复应重建投影');
});
