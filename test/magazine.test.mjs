import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { articleEntry, createMagazine, weekOf } from '../lib/magazine.js'

const monday = new Date(2026, 10, 23, 10)
const following = new Date(2026, 10, 30, 10)
const article = {
  kind: 'article', id: 'wechat-example', title: '队列恢复', summary: '任务完成后再提交状态。',
  href: 'https://example.org/news', repos: ['owner/retry'], topics: ['队列'], saved: '2026-11-21T09:00:00Z',
}
const repository = {
  kind: 'repository', id: 'owner/retry', title: 'Owner/Retry', summary: '队列工具',
  href: 'https://github.com/Owner/Retry', topics: ['队列'], saved: '2026-11-21T09:00:00Z',
}
async function fixture(t, sources = {}) {
  const root = await mkdtemp(join(tmpdir(), 'readlater-magazine-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const magazine = createMagazine({
    root, articles: async () => [article], repositories: async () => [repository],
    projects: async () => [{ name: '队列项目', repos: ['owner/retry'] }], ...sources,
  })
  return { root, magazine }
}

test('local issue boundary is Monday at 9 and never duplicates a week', async (t) => {
  const { magazine } = await fixture(t)
  assert.equal(weekOf(new Date(2026, 10, 23, 8, 59)), '2026-11-16')
  const [a, b] = await Promise.all([magazine.publish(monday), magazine.publish(monday)])
  assert.equal(a.number, 1)
  assert.deepEqual(a, b)
  assert.equal((await magazine.archive()).length, 1)
  assert.equal((await magazine.archive())[0].week, '2026-11-23')
})

test('combines sources through article links, grounds project fit and keeps old snapshots', async (t) => {
  let articles = [article]
  const { magazine, root } = await fixture(t, { articles: async () => articles })
  const issue = await magazine.publish(monday)
  assert.equal(issue.sections[0].items.length, 2)
  assert.equal(issue.sections[0].items[1].projects[0].name, '队列项目')
  const old = await readFile(join(root, '2026-11-23.json'))
  articles = [{ ...article, summary: '补上重启后的处理方式。' }]
  const next = await magazine.publish(following)
  assert.equal(next.number, 2)
  assert.equal(next.sections[0].key, issue.sections[0].key)
  assert.deepEqual(next.sections.flatMap(({ items }) => items.filter((item) => !item.related).map(({ id }) => id)), [article.id])
  assert.equal(next.sections[0].items.find(({ kind }) => kind === 'repository').related, true)
  assert.deepEqual(await readFile(join(root, '2026-11-23.json')), old)
})

test('supports both a one-source issue and an empty issue with honest counts', async (t) => {
  const { magazine } = await fixture(t, { repositories: async () => [] })
  const first = await magazine.publish(monday)
  assert.deepEqual(first.counts, { articles: 1, repositories: 0 })
  const later = await magazine.publish(following)
  assert.deepEqual(later.counts, { articles: 0, repositories: 0 })
  assert.equal(await magazine.issue('../bad'), null)
})

test('a temporarily unavailable source leaves the issue unclaimed for retry', async (t) => {
  let available = false
  const { magazine } = await fixture(t, { repositories: async () => {
    if (!available) throw new Error('radar not ready')
    return [repository]
  } })
  await assert.rejects(magazine.publish(monday), /radar not ready/)
  assert.deepEqual(await magazine.archive(), [])
  available = true
  assert.equal((await magazine.publish(monday)).number, 1)
})


test('an edit past the excerpt is still selected for the next issue', async (t) => {
  const meta = { slug: 'wechat-long', title: '长文' };
  const text = '正文'.repeat(650);
  let items = [articleEntry(meta, { text, markdown: text + '原结尾' })];
  const { magazine } = await fixture(t, { articles: async () => items, repositories: async () => [] });
  const first = await magazine.publish(monday);
  items = [articleEntry(meta, { text, markdown: text + '新结尾' })];
  const next = await magazine.publish(following);
  assert.equal(next.counts.articles, 1);
  assert.equal(first.sections[0].items[0].summary, next.sections[0].items[0].summary);
});


test('groups saved articles and repositories by evidence when repository topic metadata is absent', async (t) => {
  const { magazine } = await fixture(t, {
    articles: async () => [{ ...article, repos: [], topics: [], summary: '任务调度与重试' }],
    repositories: async () => [{ ...repository, topics: [], summary: 'A scheduling queue' }],
  });
  const first = await magazine.publish(monday);
  assert.equal(first.sections[0].title, '任务与自动化');
  assert.equal(first.sections[0].items.length, 2);
});
