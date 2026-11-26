#!/usr/bin/env node
/**
 * DEV-19：错位标注（orphaned）的处置——正文不画、纸面提示、单列一组、可删除。
 * 这里锁服务端与源码契约；视觉部分见 panel-annot.html 预览。
 */

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { createAnnotations } from '../lib/annotations.js';

const mk = async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'rl-orphan-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};

const read = (rel) => readFile(new URL('../' + rel, import.meta.url), 'utf8');

test('批量删除：一组错位标注能一次清掉（服务端支持 ids 数组）', async () => {
  const src = await read('lib/index.js');
  assert.ok(/Array\.isArray\(body\?\.ids\)/.test(src), 'DELETE 应接受 ids 数组');
  assert.ok(/for \(const one of ids\)/.test(src), '应逐条删除');
});

test('单条与批量都返回剩余 summary（前端要更新条数）', async () => {
  const src = await read('lib/index.js');
  const i = src.indexOf('const annotWrite =');
  const block = src.slice(i, i + 3200);
  assert.ok(/summary: await annotations\.summary\(slug\)/.test(block), '删除后要回 summary');
});

test('服务端逐条 remove：删掉的确实从列表里消失', async (t) => {
  const dir = await mk(t);
  const a = createAnnotations({ root: dir });
  const text = '第一句。第二句。第三句。';
  const r1 = await a.add('s1', { start: 0, end: 4, text });
  const r2 = await a.add('s1', { start: 5, end: 9, text });
  assert.equal((await a.list('s1')).length, 2);
  await a.remove('s1', r1.item.id);
  const left = await a.list('s1');
  assert.equal(left.length, 1);
  assert.equal(left[0].id, r2.item.id);
});

test('正文不绘制错位标注（annot-client 跳过 orphaned）', async () => {
  const src = await read('lib/annot-client.js');
  assert.ok(/if \(item\.orphaned\) return;/.test(src), '错位的不该画高亮');
});

test('纸面有提示条，且不依赖抽屉打开', async () => {
  const src = await read('lib/client.js');
  assert.ok(/className: 'rl-misplace'/.test(src), '应有错位提示条');
  // 提示条必须由 orphaned.length 直接决定，而不是摆在 annotOpen 里面
  const i = src.indexOf("className: 'rl-misplace'");
  const around = src.slice(Math.max(0, i - 200), i + 200);
  assert.ok(/orphaned\.length/.test(around), '提示条应由 orphaned.length 控制');
  assert.ok(!/annotOpen &&/.test(around), '提示条不该依赖抽屉是否打开');
});

test('抽屉把错位单列一组，并提供全部删除与单条删除', async () => {
  const src = await read('lib/client.js');
  assert.ok(/rl-annot-group/.test(src), '应有单独分组');
  assert.ok(/全部删除/.test(src), '整组删除');
  assert.ok(/删除这条/.test(src), '单条删除');
  assert.ok(/可能错位 · /.test(src), '分组要有标题');
});

test('删除后刷新列表，annotCount 会跟着降', async () => {
  const src = await read('lib/client.js');
  const i = src.indexOf('const removeAnnots = useCallback');
  assert.ok(i > 0, '应有 removeAnnots');
  const block = src.slice(i, i + 900);
  assert.ok(/await reload\(\)/.test(block), '删完要 reload');
});

test('与 DEV-20 串联：确认框仍提醒标注会失去位置', async () => {
  const src = await read('lib/client.js');
  assert.ok(/高亮与批注会失去位置/.test(src));
});
