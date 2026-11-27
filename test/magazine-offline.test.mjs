#!/usr/bin/env node
/**
 * 合刊离线验证（不碰真库、不联网）。
 *
 * 用伪造的 articles/repositories/projects 跑一遍 publish，确认：
 *   - 正常数据能拼出一期（周编号、条数、分节齐全）
 *   - 空数据不会崩，且给出可读的空刊
 *   - 脏数据（缺字段、超长标题、没有 url）不抛异常
 *   - 同一周重复发布是幂等的（不产生第二份文件）
 */

import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { articleEntry, createMagazine, weekOf, webUrl, githubRefs } from '../lib/magazine.js';

const mk = async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'rl-mag-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};

const META = (over = {}) => ({
  slug: 'xhs-1', platform: 'xhs', platformLabel: '小红书',
  title: '两个颜色，把照片印成海报', author: '羔羊',
  url: 'https://www.xiaohongshu.com/explore/abc', canonicalUrl: 'https://www.xiaohongshu.com/explore/abc',
  saved: '2026-11-25T10:00:00Z', tags: ['半调网屏', '印刷'], layout: 'article',
  ...over,
});

/* ---------- 纯函数 ---------- */

test('weekOf：给出一周起始日（YYYY-MM-DD）', () => {
  const w = weekOf(new Date('2026-11-25T10:00:00Z'));
  assert.match(w, /^\d{4}-\d{2}-\d{2}$/, '格式：' + w);
  // 2026-11-25 是周三，本周一应是 11-23
  assert.equal(w, '2026-11-23');
});

test('weekOf：同周内任意一天都归到同一个周（按本地时间算）', () => {
  // weekOf 用本地时间取周一起始日，所以这里也用本地时间构造，避免时区偏移带来的假失败
  const mon = new Date(2026, 10, 23, 12); // 2026-11-23 周一
  const thu = new Date(2026, 10, 26, 12);
  const sun = new Date(2026, 10, 29, 12);
  assert.equal(weekOf(mon), '2026-11-23');
  assert.equal(weekOf(thu), '2026-11-23');
  assert.equal(weekOf(sun), '2026-11-23');
  // 下一个周一要跳到新的一周
  assert.equal(weekOf(new Date(2026, 10, 30, 12)), '2026-11-30');
});

test('webUrl：合法地址原样，非 http 一律丢弃', () => {
  assert.equal(webUrl('https://a.com/x'), 'https://a.com/x');
  assert.equal(webUrl('javascript:alert(1)'), null);
  assert.equal(webUrl(''), null);
  assert.equal(webUrl(null), null);
});

test('githubRefs：只认 github 仓库链接，且去重（返回 owner/repo 简写）', () => {
  const refs = githubRefs('见 https://github.com/a/b 和 https://github.com/a/b 以及 https://example.com/x');
  assert.equal(refs.length, 1, '重复的只留一条：' + JSON.stringify(refs));
  assert.equal(refs[0], 'a/b');
});

test('articleEntry：字段齐全，标题超长会截断', () => {
  const e = articleEntry(META({ title: '长'.repeat(300) }), { text: '正文摘要', markdown: '' });
  assert.equal(e.kind, 'article');
  assert.ok(e.title.length <= 200, '标题要截断到 200 以内，实际 ' + e.title.length);
  assert.ok(e.topics.includes('半调网屏'));
  assert.ok(e.href && e.href.startsWith('https://'));
  assert.ok(/^[0-9a-f]{64}$/.test(e.sourceHash), '要有内容指纹');
});

test('articleEntry：没有地址时不产出 href（不塞空串）', () => {
  const e = articleEntry(META({ url: '', canonicalUrl: '' }), { text: 'x', markdown: '' });
  assert.equal(e.href, null);
});

/* ---------- 出刊 ---------- */

test('正常数据：能出一期，周编号与条数正确', async (t) => {
  const dir = await mk(t);
  const mag = createMagazine({
    root: dir,
    articles: async () => [
      articleEntry(META(), { text: '正文一', markdown: '' }),
      articleEntry(META({ slug: 'wechat-2', title: '第二篇' }), { text: '正文二', markdown: '' }),
    ],
    repositories: () => [],
  });
  const now = new Date('2026-11-25T10:00:00Z');
  const edition = await mag.publish(now);
  assert.ok(edition, '应该出一期');
  assert.equal(edition.week, weekOf(now));
  assert.ok(Array.isArray(edition.sections) && edition.sections.length > 0, '要有分节');
  const files = await readdir(dir);
  assert.ok(files.includes(edition.week + '.json'), '要落一份周文件');
});

test('空库：不崩，出可读的空刊', async (t) => {
  const dir = await mk(t);
  const mag = createMagazine({ root: dir, articles: async () => [], repositories: () => [] });
  const edition = await mag.publish(new Date('2026-11-25T10:00:00Z'));
  assert.ok(edition, '空库也要出一期（不然面板没有可看的东西）');
  assert.ok(edition.counts && typeof edition.counts === 'object');
});

test('同一周重复发布是幂等的：不会多出第二份', async (t) => {
  const dir = await mk(t);
  const mag = createMagazine({
    root: dir,
    articles: async () => [articleEntry(META(), { text: 'a', markdown: '' })],
    repositories: () => [],
  });
  const now = new Date('2026-11-25T10:00:00Z');
  const first = await mag.publish(now);
  const second = await mag.publish(now);
  assert.equal(first.week, second.week);
  const files = (await readdir(dir)).filter((f) => f.endsWith('.json'));
  assert.equal(files.length, 1, '同一周只该有一份：' + files.join(','));
});

test('脏数据不抛：缺 tags/author/url 都能过', async (t) => {
  const dir = await mk(t);
  const mag = createMagazine({
    root: dir,
    articles: async () => [
      articleEntry({ slug: 'a', title: '只有标题' }, { text: '', markdown: '' }),
      articleEntry({ slug: 'b' }, { text: '没有标题也没有地址', markdown: '' }),
    ],
    repositories: () => [],
  });
  const edition = await mag.publish(new Date('2026-11-25T10:00:00Z'));
  assert.ok(edition, '脏数据也要出得来');
});

test('数据源暂时不可用：整期不落盘，等恢复后能重新出刊', async (t) => {
  const dir = await mk(t);
  let ready = false;
  const mag = createMagazine({
    root: dir,
    articles: async () => [articleEntry(META(), { text: '正文', markdown: '' })],
    repositories: () => [],
    projects: async () => {
      if (!ready) throw new Error('项目源暂不可用');
      return [];
    },
  });
  const now = new Date('2026-11-25T10:00:00Z');
  await assert.rejects(mag.publish(now), /项目源暂不可用/, '数据源没准备好就不该出刊');
  assert.deepEqual(await mag.archive(), [], '不该留下半成品');
  ready = true;
  const edition = await mag.publish(now);
  assert.ok(edition, '数据源恢复后应能正常出刊');
});

test('archive / issue 能读回已出的刊', async (t) => {
  const dir = await mk(t);
  const mag = createMagazine({
    root: dir,
    articles: async () => [articleEntry(META(), { text: 'a', markdown: '' })],
    repositories: () => [],
  });
  const now = new Date('2026-11-25T10:00:00Z');
  const edition = await mag.publish(now);
  const got = await mag.issue(edition.week);
  assert.ok(got, '按周能读回');
  const list = await mag.archive();
  assert.ok(list.some((e) => e.week === edition.week));
});

test('issue：非法周编号返回 null 而不是抛', async (t) => {
  const dir = await mk(t);
  const mag = createMagazine({ root: dir, articles: async () => [], repositories: () => [] });
  assert.equal(await mag.issue('../../etc/passwd'), null);
  assert.equal(await mag.issue('乱写'), null);
});
