#!/usr/bin/env node
/**
 * 一次性迁移：给既有条目补上新字段（不改正文、不动标注）。
 *
 *   node scripts/migrate-assets.mjs --dry-run   # 只看会改什么
 *   node scripts/migrate-assets.mjs             # 真的写
 *
 * 补三样：
 *   assets[].order / role / sha1   资产顺序与角色显式化
 *   platformData                   平台私有字段归一
 *
 * 只重写 meta.json，content.html / body.html / annotations.json 一个字节不动。
 */
import { readFile, writeFile } from 'node:fs/promises';
import { createStore } from '../lib/store.js';
import { normalizeAssets } from '../lib/assets.js';
import { platformDataOf } from '../lib/platform-data.js';

const dry = process.argv.includes('--dry-run');
const store = createStore();
const items = await store.list({ includeDeleted: true });

let assetsTouched = 0;
let pdTouched = 0;
let failed = 0;

for (const meta of items) {
  try {
    let next = meta;

    // 1) 资产：缺 order/role/sha1 的补上
    const assets = Array.isArray(meta.assets) ? meta.assets : [];
    // sha1 也要检查：上一轮只补了 order/role，漏算 sha1 的话这里不会重跑
    const needsAssets = assets.some((a) => a && a.file && (a.order === undefined || !a.role || !a.sha1));
    if (needsAssets) {
      // sha1 需要读文件；只在真的要写时才算，dry-run 不读盘
      const readAsset = dry
        ? null
        : async (file) => {
            try {
              // assetPath 是 async 的，必须 await，否则传进 readFile 的是个 Promise
              const p = await store.assetPath(meta.slug, file);
              return await readFile(p);
            } catch {
              return null;
            }
          };
      next = { ...next, assets: await normalizeAssets(assets, readAsset) };
      assetsTouched += 1;
    }

    // 2) platformData：没有就按现有顶层字段构造一份
    if (!next.platformData) {
      const pdv = platformDataOf(next.platform || '', next);
      if (pdv) {
        next = { ...next, platformData: pdv };
        pdTouched += 1;
      }
    }

    if (next !== meta && !dry) {
      await writeFile(store.dirOf(meta.slug) + '/meta.json', JSON.stringify(next, null, 2), 'utf8');
    }
  } catch (err) {
    failed += 1;
    console.error('✗ ' + meta.slug + ': ' + (err && err.message || err));
  }
}

console.log(
  (dry ? '[dry-run] 将更新' : '已更新') + ' ' + items.length + ' 篇：' +
  '资产补字段 ' + assetsTouched + ' 篇，platformData ' + pdTouched + ' 篇' +
  (failed ? '，失败 ' + failed + ' 篇' : ''),
);
