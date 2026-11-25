#!/usr/bin/env node
/** DEV-15 高亮批注：锚定算法与存储。 */

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createAnnotations, makeAnchor, resolveAnchor } from '../lib/annotations.js';

const TEXT = '把一张彩色风景照，压成只有纸和墨两个颜色，反而比原来更耐看。这期讲的是半调网屏：照片不再靠千万种颜色过渡，而是靠一张固定网格上的小圆点说话。';

async function dir(t) {
  const d = await mkdtemp(join(tmpdir(), 'rl-annot-'));
  t.after(() => rm(d, { recursive: true, force: true }));
  return d;
}

test('锚点：取引文与前后文', () => {
  const a = makeAnchor(TEXT, 0, 6);
  assert.equal(a.quote, TEXT.slice(0, 6));
  assert.equal(a.prefix, '');
  assert.equal(a.start, 0);
  assert.ok(TEXT.slice(6).startsWith(a.suffix), 'suffix 是 end 之后的（截断到 32 字）');
});

test('定位：偏移未变 → exact', () => {
  const a = makeAnchor(TEXT, 10, 16);
  const hit = resolveAnchor(TEXT, a);
  assert.equal(hit.via, 'exact');
  assert.equal(hit.start, 10);
});

test('定位：前面插入文字导致偏移漂移 → context', () => {
  const a = makeAnchor(TEXT, 10, 16);
  const grown = '新增的开头一句。' + TEXT;
  const hit = resolveAnchor(grown, a);
  assert.equal(hit.via, 'context');
  assert.equal(grown.slice(hit.start, hit.end), a.quote);
});

test('定位：上下文也变了但引文仍唯一 → quote', () => {
  const a = makeAnchor(TEXT, 10, 16);
  const mutated = TEXT.replace('把一张', '换一种').replace('反而比原来更耐看', '观感更好');
  const hit = resolveAnchor(mutated, a);
  assert.ok(hit, '应能定位');
  assert.equal(mutated.slice(hit.start, hit.end), a.quote);
});

test('定位：正文里已经没有这段 → null（不猜）', () => {
  const a = makeAnchor(TEXT, 0, 6);
  assert.equal(resolveAnchor('完全不相干的一段文字。', a), null);
});

test('定位：引文在正文里出现多次且偏移失效 → null（不误判唯一）', () => {
  const a = { quote: '半调', prefix: '', suffix: '', start: 999, end: 1001 };
  const twice = '半调网屏是印刷技法。半调的意思是用点。';
  assert.equal(resolveAnchor(twice, a), null);
});

test('存储：新增 / 列表 / 合并同区间 / 删除', async (t) => {
  const root = await dir(t);
  const ann = createAnnotations({ root });
  const r1 = await ann.add('xhs-1', { start: 0, end: 6, text: TEXT, contentHash: 'h1' });
  assert.equal(r1.ok, true);
  assert.equal(r1.item.quote, TEXT.slice(0, 6));
  assert.equal(r1.item.kind, 'highlight');

  const second = await ann.add('xhs-1', { start: 20, end: 26, text: TEXT });
  assert.equal((await ann.list('xhs-1')).length, 2);

  // 同一区间重复 → 合并，写批注后 kind 变 note
  const dup = await ann.add('xhs-1', { start: 0, end: 6, text: TEXT, note: '这句是核心' });
  assert.equal(dup.merged, true);
  assert.equal(dup.item.kind, 'note');
  assert.equal((await ann.list('xhs-1')).length, 2, '不叠两条');

  const rm1 = await ann.remove('xhs-1', second.item.id);
  assert.equal(rm1.ok, true);
  assert.equal((await ann.list('xhs-1')).length, 1);
});

test('存储：summary 统计批注数与失效数', async (t) => {
  const root = await dir(t);
  const ann = createAnnotations({ root });
  await ann.add('xhs-2', { start: 0, end: 6, text: TEXT });
  await ann.add('xhs-2', { start: 10, end: 16, text: TEXT, note: '有批注' });
  const s = await ann.summary('xhs-2');
  assert.equal(s.total, 2);
  assert.equal(s.notes, 1);
  assert.equal(s.orphaned, 0);
});

test('重新锚定：正文长出新内容后位置跟得上', async (t) => {
  const root = await dir(t);
  const ann = createAnnotations({ root });
  const a = await ann.add('xhs-3', { start: 10, end: 16, text: TEXT });
  const grown = '【推荐位】' + TEXT;
  const r = await ann.reanchor('xhs-3', grown, 'h2');
  assert.equal(r.total, 1);
  assert.equal(r.moved, 1);
  assert.equal(r.orphaned, 0);
  const [it] = await ann.list('xhs-3');
  assert.equal(grown.slice(it.start, it.end), TEXT.slice(10, 16));
  assert.equal(it.orphaned, false);
});

test('重新锚定：正文彻底改写 → 标 orphaned 但保留原引用', async (t) => {
  const root = await dir(t);
  const ann = createAnnotations({ root });
  await ann.add('xhs-4', { start: 0, end: 6, text: TEXT });
  const r = await ann.reanchor('xhs-4', '整篇换成了别的内容。', 'h3');
  assert.equal(r.orphaned, 1);
  const [it] = await ann.list('xhs-4');
  assert.equal(it.orphaned, true);
  assert.equal(it.quote, TEXT.slice(0, 6), '引文不丢，供人回看');
});

test('存储：文件是独立 annotations.json，不含正文', async (t) => {
  const root = await dir(t);
  const ann = createAnnotations({ root });
  await ann.add('xhs-5', { start: 0, end: 6, text: TEXT });
  const raw = await readFile(join(root, 'xhs-5', 'annotations.json'), 'utf8');
  const parsed = JSON.parse(raw);
  assert.equal(parsed.version, 1);
  assert.ok(Array.isArray(parsed.items));
  assert.ok(!raw.includes('半调网屏'), '不存整篇正文，只存引文片段');
});
