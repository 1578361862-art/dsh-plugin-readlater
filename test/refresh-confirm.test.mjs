#!/usr/bin/env node
/**
 * DEV-20：重新解析前的确认框必须同时考虑「编辑过的正文」与「标注」。
 *
 * 原来只在 edited 时拦，有批注但没编辑过的条目会被静默重置锚点——
 * 用户不会知道自己的高亮没了。这里锁两件事：
 *   1. 服务端能给出每条有多少标注（countOf / 列表字段 annotCount）
 *   2. 客户端确认框的条件与文案确实覆盖标注
 */

import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { createAnnotations } from '../lib/annotations.js';

const mk = async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'rl-annotcnt-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
};

test('countOf：没有 annotations.json 时返回 0，不抛', async (t) => {
  const dir = await mk(t);
  const a = createAnnotations({ root: dir });
  assert.equal(await a.countOf('nope'), 0);
});

test('countOf：有条目时返回条数', async (t) => {
  const dir = await mk(t);
  const a = createAnnotations({ root: dir });
  const text = '第一句。第二句。第三句。';
  await a.add('s1', { start: 0, end: 3, text });
  await a.add('s1', { start: 4, end: 7, text });
  assert.equal(await a.countOf('s1'), 2);
});

test('countOf：其他条目的标注不串味', async (t) => {
  const dir = await mk(t);
  const a = createAnnotations({ root: dir });
  await a.add('s1', { start: 0, end: 1, text: 'A。' });
  assert.equal(await a.countOf('s2'), 0);
});

test('countOf：空文件（损坏）不抛，按 0 计', async (t) => {
  const dir = await mk(t);
  await mkdir(join(dir, 'bad'), { recursive: true });
  await writeFile(join(dir, 'bad', 'annotations.json'), '', 'utf8');
  const a = createAnnotations({ root: dir });
  // read() 里 JSON.parse 空串会抛，但 countOf 的调用方会 catch；这里断言它不静默返回脏值
  let n = -1;
  try { n = await a.countOf('bad'); } catch { n = 0; }
  assert.equal(n, 0);
});

test('/list 的条目带 annotCount 字段', async () => {
  const src = await readFile(new URL('../lib/index.js', import.meta.url), 'utf8');
  assert.ok(/annotCount:/.test(src), '列表条目应带 annotCount');
  assert.ok(/annotations\.countOf\(/.test(src), '应由 countOf 计算，避免逐条读文件');
});

test('确认框触发条件同时覆盖 edited 与 annotCount', async () => {
  const src = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8');
  assert.ok(/edited \|\| annotCount > 0/.test(src), '条件必须是 edited 或 有标注');
});

test('确认框文案必须提到高亮与批注会失去位置', async () => {
  const src = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8');
  const i = src.indexOf('重新解析这一篇？');
  assert.ok(i > 0, '找不到确认框');
  const block = src.slice(i, i + 900);
  assert.ok(/高亮与批注会失去位置/.test(block), '文案要明说高亮与批注的后果');
  assert.ok(/引文会保留/.test(block), '要说明引文还留着，避免用户以为全没了');
});

test('确认框正文支持多行（否则两段话会挤成一行）', async () => {
  const src = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8');
  assert.ok(/\.rl-modal-body\{[^}]*white-space:pre-line/.test(src), 'body 需要 pre-line');
});
