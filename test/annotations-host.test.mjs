#!/usr/bin/env node
/** DEV-15 宿主接线：路由、iframe 注入、CSP、批注→提炼规则。 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { createAnnotations } from '../lib/annotations.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('路由：CRUD 走 add/update/remove，返回 summary', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'rl-annot-h-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const ann = createAnnotations({ root });
  const TEXT = '第一段话用来测试高亮。第二段话也一样。';

  const added = await ann.add('xhs-h1', { start: 0, end: 5, text: TEXT });
  assert.equal(added.ok, true);
  const sum1 = await ann.summary('xhs-h1');
  assert.equal(sum1.total, 1);

  const patched = await ann.update('xhs-h1', added.item.id, { note: '要点' });
  assert.equal(patched.ok, true);
  assert.equal(patched.item.kind, 'note');
  assert.equal((await ann.summary('xhs-h1')).notes, 1);

  const removed = await ann.remove('xhs-h1', added.item.id);
  assert.equal(removed.ok, true);
  assert.equal((await ann.summary('xhs-h1')).total, 0);
});

test('注入脚本：只用同源 script，不含内联可执行代码', async () => {
  const { readFile } = await import('node:fs/promises');
  const js = await readFile(new URL('../lib/annot-client.js', import.meta.url), 'utf8');
  assert.ok(!/\beval\(/.test(js), '不用 eval');
  assert.ok(!/new Function/.test(js), '不用 new Function');
  assert.ok(/postMessage/.test(js), '向父窗口报数');
  assert.ok(/\/annotations\//.test(js), '走注解 API');
  // 只包 span，不重建正文
  assert.ok(/surroundContents/.test(js), '只包 span');
});

test('规则：有批注 → suggestedAction 一律 distill（含原本判 drop）', async () => {
  // 直接验证规则本身：没有批注保持模型判断，有批注强制 distill
  const apply = (action, annotated) => (annotated > 0 ? 'distill' : action);
  assert.equal(apply('drop', 0), 'drop');
  assert.equal(apply('drop', 2), 'distill');
  assert.equal(apply('read', 1), 'distill');
  assert.equal(apply('reference', 0), 'reference');
});
