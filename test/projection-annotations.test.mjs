#!/usr/bin/env node
/**
 * DEV-17/21：标注投影到 Obsidian。
 * 形态已从「末尾 ## 标注 段」升级为「正文内联 ==高亮== + [^n] 脚注」，
 * 定位不到的才落到兜底段。这里断言的是新形态。
 */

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

const BODY = '<p>把一张彩色风景照，压成只有纸和墨两个颜色。</p><p>靠一张固定网格上的小圆点说话。</p>';

test('正文里出现内联高亮与脚注', () => {
  const md = renderNote(META({ annotations: [{ quote: '纸和墨两个颜色', note: '减法比加法难' }] }), BODY, 'abcd1234');
  assert.ok(md.includes('==纸和墨两个颜色==[^1]'), md);
  assert.ok(md.includes('[^1]: 减法比加法难'), md);
});

test('只有高亮没有批注时不编号', () => {
  const md = renderNote(META({ annotations: [{ quote: '固定网格上的小圆点' }] }), BODY, 'abcd1234');
  assert.ok(md.includes('==固定网格上的小圆点=='), md);
  assert.ok(!md.includes('[^1]'));
});

test('失效锚点不静默丢：进兜底段并说明原因', () => {
  const md = renderNote(META({ annotations: [{ quote: '旧引文不在正文里', orphaned: true }] }), BODY, 'abcd1234');
  assert.ok(md.includes('## 未落到正文的标注'), md);
  assert.ok(md.includes('> 旧引文不在正文里'));
});

test('没有标注时不出现任何标注痕迹', () => {
  const md = renderNote(META(), BODY, 'abcd1234');
  assert.ok(!md.includes('=='));
  assert.ok(!md.includes('[^'));
  assert.ok(!md.includes('未落到正文'));
});

test('多条按正文顺序编号', () => {
  const md = renderNote(META({ annotations: [
    { quote: '固定网格上的小圆点', note: '第二处' },
    { quote: '纸和墨两个颜色', note: '第一处' },
  ] }), BODY, 'abcd1234');
  assert.ok(md.includes('==纸和墨两个颜色==[^1]'), md);
  assert.ok(md.includes('==固定网格上的小圆点==[^2]'), md);
});

test('project 接受 annotations 并写进笔记', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'rl-projann-'));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const root = join(tmp, 'vault');
  await mkdir(root, { recursive: true });
  const r = await project(META({ slug: 'xhs-p1', id: 'p1' }), BODY, {
    vaultRoot: root, libraryDir: tmp,
    annotations: [{ quote: '纸和墨两个颜色', note: '投影进来的批注' }],
  });
  assert.ok(r.md.includes('==纸和墨两个颜色==[^1]'), r.md);
  assert.ok(r.md.includes('投影进来的批注'));
});

test('annotations 不落 meta.json（红线：不往既有字段加东西）', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'rl-projann2-'));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const root = join(tmp, 'vault');
  await mkdir(root, { recursive: true });
  const meta = META({ slug: 'xhs-p2', id: 'p2' });
  await project(meta, BODY, { vaultRoot: root, libraryDir: tmp, annotations: [{ quote: '纸和墨两个颜色', note: 'n' }] });
  assert.equal('annotations' in meta, false, 'meta 对象本身不该被塞进 annotations');
});
