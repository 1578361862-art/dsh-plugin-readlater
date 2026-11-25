#!/usr/bin/env node
/**
 * 回归：Reader 的 hook 必须在 early return 之前。
 * 2026-11-25 真机黑屏根因：annot 三个 hook 被插在 if (!slug) return 之后，
 * 空态渲染 4 个 hook、点开卡片渲染 7 个 → React 报
 * "Rendered more hooks than during the previous render" → 面板崩溃（黑屏）。
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const HOOK = /\buse(State|Effect|Callback|Memo|Ref|Reducer|Context)\s*\(/;

async function fnBody(name) {
  const src = (await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')).split('\n');
  const start = src.findIndex((l) => new RegExp('^\\s*function ' + name + '\\b').test(l));
  assert.ok(start >= 0, '找不到函数 ' + name);
  const indent = src[start].match(/^\s*/)[0];
  let end = src.length;
  for (let i = start + 1; i < src.length; i++) {
    if (new RegExp('^' + indent + '(function|const|async function) ').test(src[i])) { end = i; break; }
  }
  return { lines: src.slice(start, end), start };
}

for (const name of ['Reader', 'Main']) {
  test(name + '：early return 之后没有顶层 hook', async () => {
    const { lines, start } = await fnBody(name);
    const bodyIndent = lines[1].match(/^\s*/)[0].length;
    // 只认函数体自己那一级的 return（内层 effect/回调里的 return 不算）
    const retAt = lines.findIndex((l) => l.trim().startsWith('return') && l.match(/^\s*/)[0].length === bodyIndent);
    const violations = [];
    if (retAt >= 0) {
      for (let i = retAt + 1; i < lines.length; i++) {
        const l = lines[i];
        if (!HOOK.test(l)) continue;
        if (l.match(/^\s*/)[0].length <= bodyIndent + 2) {
          violations.push({ line: start + i + 1, text: l.trim().slice(0, 60) });
        }
      }
    }
    assert.deepEqual(violations, [], name + ' 有 hook 在 early return 之后：' + JSON.stringify(violations));
  });
}

test('Reader：annot 的 useCallback 与 useEffect 都在 if (!slug) 之前', async () => {
  const { lines } = await fnBody('Reader');
  const guard = lines.findIndex((l) => l.trim() === 'if (!slug) {');
  const cb = lines.findIndex((l) => l.includes('const loadAnnots = useCallback'));
  const ef = lines.findIndex((l) => l.includes('readlater:annot'));
  assert.ok(guard >= 0 && cb >= 0 && ef >= 0, '三处都要存在');
  assert.ok(cb < guard, 'useCallback 必须在守卫之前');
  assert.ok(ef < guard, 'postMessage useEffect 必须在守卫之前');
});
