#!/usr/bin/env node
/** DEV-17 标注投影到 Obsidian 笔记。 */

import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { project, renderNote } from '../lib/project.js';

const META = (extra = {}) => ({
  slug: 'xhs-a1', id: 'a1', platform: 'xhs', platformLabel: '小红书',
  title: '标题', desc: '描述', url: 'https://x.com/a', canonicalUrl: 'https://x.com/a',
  saved: '2026-11-25T10:00:00Z', published: '2026-11-25T10:00:00Z',
  status: 'unread', layout: 'article', tags: [], assets: [], ...extra,
});

test('笔记里出现「标注」段：引文 + 批注', () => {
  const md = renderNote(META({ annotations: [
    { quote: '这句话是题眼', note: '减法比加法难' },
  ] }), '', 'abcd1234');
  assert.ok(md.includes('## 标注'));
  assert.ok(md.includes('> 这句话是题眼'));
  assert.ok(md.includes('**批注 1**：减法比加法难'));
});

test('没有批注文字时只出引文', () => {
  const md = renderNote(META({ annotations: [{ quote: '只有高亮' }] }), '', 'abcd1234');
  assert.ok(md.includes('> 只有高亮'));
  assert.ok(!md.includes('**批注 1**'));
});

test('失效锚点保留引文并注明位置待核对', () => {
  const md = renderNote(META({ annotations: [{ quote: '旧引文', orphaned: true }] }), '', 'abcd1234');
  assert.ok(md.includes('> 旧引文（正文已变，位置待核对）'));
});

test('没有标注时不出现「标注」段（不污染既有笔记）', () => {
  const md = renderNote(META(), '', 'abcd1234');
  assert.ok(!md.includes('## 标注'));
});

test('多条标注按顺序编号', () => {
  const md = renderNote(META({ annotations: [
    { quote: '一', note: 'A' }, { quote: '二', note: 'B' },
  ] }), '', 'abcd1234');
  assert.ok(md.includes('**批注 1**：A'));
  assert.ok(md.includes('**批注 2**：B'));
});

test('project 接受 annotations 并写进笔记', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'rl-projann-'));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const root = join(tmp, 'vault');
  await mkdir(root, { recursive: true });
  const r = await project(META({ slug: 'xhs-p1', id: 'p1' }), '', {
    vaultRoot: root, libraryDir: tmp,
    annotations: [{ quote: '投影进来的引文', note: '投影进来的批注' }],
  });
  assert.ok(r.md.includes('## 标注'));
  assert.ok(r.md.includes('> 投影进来的引文'));
  assert.ok(r.md.includes('投影进来的批注'));
});
