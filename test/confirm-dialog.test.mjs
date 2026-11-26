#!/usr/bin/env node
/** 回归 v1.1 #9：面板必须用应用内确认框，不再用 window.confirm。 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = async () => (await readFile(new URL('../lib/client.js', import.meta.url), 'utf8'));

test('不含可执行的 window.confirm 调用', async () => {
  const src = await read();
  // 去掉注释行再检查
  const code = src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  assert.equal((code.match(/window\.confirm\s*\(/g) || []).length, 0, '仍有 window.confirm 调用');
});

test('存在 useConfirm 且返回 [ask, node]', async () => {
  const src = await read();
  assert.ok(/function useConfirm\(\)/.test(src), '缺 useConfirm');
  assert.ok(/return \[ask, node\]/.test(src), 'useConfirm 应返回 [ask, node]');
});

test('每个 ask 调用都写了 title（写明丢什么的前提）', async () => {
  const src = await read();
  // 先剥掉注释，避免把文档里的用法示例当成真实调用
  const code = src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  // 200 太窄：DEV-20 的确认框带多段文案（数组拼 body），整个调用超过 200 字符
  const asks = code.match(/await ask\(\{[\s\S]{0,600}?\}\)/g) || [];
  assert.ok(asks.length >= 5, 'ask 调用数不足：' + asks.length);
  for (const a of asks) assert.ok(/title:/.test(a), 'ask 缺 title：' + a.slice(0, 60));
});

test('确认框节点挂进了两个 return 分支', async () => {
  const src = await read();
  assert.ok(/if \(view === 'magazine'\) return h\('div', \{ className: 'rl-root' \}, confirmNode/.test(src), '杂志视图没挂');
  assert.ok(/'div',\n\s*\{ className: 'rl-root' \},\n\s*confirmNode,/.test(src), '库视图没挂');
});
