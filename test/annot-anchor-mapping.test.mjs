#!/usr/bin/env node
/**
 * DEV-18：锚点生成与重画映射。
 * 验收原文：「未改正文时重渲染后高亮落在原位置」。
 *
 * 这里锁三件事：
 *   1. 正文文本不变、只改渲染模板 → 偏移不动、高亮不丢
 *   2. 模板引入了额外文本导致偏移漂移 → 靠引文重新定位，位置仍正确
 *   3. 坐标系一致：服务端 bodyTextOf 与 iframe 内 textNodes 用同一套规则
 */

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { createStore } from '../lib/store.js';
import { createAnnotations } from '../lib/annotations.js';
import { bodyTextOf } from '../lib/body-text.js';
import { bodyRevisionOf } from '../lib/body-revision.js';

const read = (rel) => readFile(new URL('../' + rel, import.meta.url), 'utf8');

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'rl-d18-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = createStore(dir);
  return { store, ann: createAnnotations({ root: store.libraryDir }) };
}

const BODY = '<p>把一张彩色风景照，压成只有纸和墨两个颜色。</p><p>靠一张固定网格上的小圆点说话。</p>';
const QUOTE = '纸和墨两个颜色';

async function annotate(ann, slug, html) {
  const text = bodyTextOf(html);
  const start = text.indexOf(QUOTE);
  assert.ok(start >= 0, '测试前提：引文必须在正文里');
  const r = await ann.add(slug, { start, end: start + QUOTE.length, text, revision: bodyRevisionOf(html) });
  assert.ok(r.ok);
  return r.item;
}

test('验收：正文没改、只换渲染模板 → 高亮留在原位置', async (t) => {
  const { ann } = await fixture(t);
  const html = '<html><body>' + BODY + '</body></html>';
  const before = await annotate(ann, 'x-1', html);
  // 换模板：外面多包一层 div，文本一模一样
  const rerendered = '<html><body><div class="wrap">' + BODY + '</div></body></html>';
  const out = await ann.reanchor('x-1', bodyTextOf(rerendered), bodyRevisionOf(rerendered));
  const after = (await ann.list('x-1'))[0];
  assert.equal(out.moved, 0, '正文没变就不该移动');
  assert.equal(out.orphaned, 0);
  assert.equal(after.start, before.start);
  assert.equal(after.end, before.end);
  assert.equal(after.orphaned, false, '高亮必须还在');
  // 落在原句上
  assert.equal(bodyTextOf(rerendered).slice(after.start, after.end), QUOTE);
});

test('模板引入额外文本导致偏移漂移 → 靠引文重新定位', async (t) => {
  const { ann } = await fixture(t);
  await annotate(ann, 'x-1', BODY);
  const before = (await ann.list('x-1'))[0];
  const shifted = '<div class="lead">编者按：这期我们聊印刷。</div>' + BODY;
  const out = await ann.reanchor('x-1', bodyTextOf(shifted), bodyRevisionOf(shifted));
  const after = (await ann.list('x-1'))[0];
  assert.equal(out.moved, 1, '偏移变了要记一次移动');
  assert.equal(out.orphaned, 0);
  assert.notEqual(after.start, before.start, '位置应当变过');
  assert.equal(bodyTextOf(shifted).slice(after.start, after.end), QUOTE, '漂移后仍要指向原句');
  assert.equal(after.previousStart, before.start, '旧位置要留档');
});

test('正文真被改写（引文消失）→ 标错位，不瞎指', async (t) => {
  const { ann } = await fixture(t);
  const before = await annotate(ann, 'x-1', BODY);
  const rewritten = '<p>完全换了一篇内容，原来的句子没了。</p>';
  const out = await ann.reanchor('x-1', bodyTextOf(rewritten), bodyRevisionOf(rewritten));
  const after = (await ann.list('x-1'))[0];
  assert.equal(out.orphaned, 1);
  assert.equal(after.orphaned, true);
  assert.equal(after.anchoredRevision, before.anchoredRevision, '没定位到就不该声称锚在新版本上');
});

test('重复重渲染是幂等的（跑两次结果一样）', async (t) => {
  const { ann } = await fixture(t);
  await annotate(ann, 'x-1', BODY);
  const r1 = await ann.reanchor('x-1', bodyTextOf(BODY), bodyRevisionOf(BODY));
  const p1 = (await ann.list('x-1'))[0];
  const r2 = await ann.reanchor('x-1', bodyTextOf(BODY), bodyRevisionOf(BODY));
  const p2 = (await ann.list('x-1'))[0];
  assert.equal(r1.moved, 0);
  assert.equal(r2.moved, 0, '第二次不该再算移动');
  assert.equal(p1.start, p2.start);
});

/* ---------- 坐标系一致性 ---------- */

test('服务端与 iframe 用同一套文本提取规则（跳过 SCRIPT/STYLE/NOSCRIPT）', async () => {
  const client = await read('lib/annot-client.js');
  assert.ok(client.includes('SCRIPT|STYLE|NOSCRIPT'), 'iframe 端的跳过表');
  const server = await read('lib/body-text.js');
  assert.ok(server.includes('SCRIPT|STYLE|NOSCRIPT'), '服务端必须同表');
});

test('bodyTextOf 拼的是文本节点，不是 innerText 或者去标签', () => {
  const html = '<body><p>甲</p><p>乙</p><script>不该出现</script></body>';
  assert.equal(bodyTextOf(html), '甲乙', '应原样拼接相邻文本节点');
});

test('正文版本的输入必须是归一正文（同一份文本算出来的）', async (t) => {
  const { ann } = await fixture(t);
  const html = '<body><p>同样是' + QUOTE + '的正文</p></body>';
  await annotate(ann, 'x-1', html);
  const state = (await ann.list('x-1'))[0];
  assert.equal(state.anchoredRevision, bodyRevisionOf(html), '锚定版本应等于该正文的版本号');
});

/* ---------- 生产路径 ---------- */

test('重解析与保存编辑都接了重画映射', async () => {
  const src = await read('lib/index.js');
  assert.ok(/route === '\/refresh'[\s\S]{0,2000}annotations\.reanchor\(/.test(src), '重解析后要重定位');
  assert.ok(/async function saveDoc[\s\S]{0,2400}annotations\.reanchor\(/.test(src), '保存编辑后要重定位');
});
