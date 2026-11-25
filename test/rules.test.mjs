#!/usr/bin/env node
/** DEV-01/02/08：站点规则注册表与分发。 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { BUILTIN_RULES, createRegistry, INGESTABLE, SUPPORTED, platformOf, ruleOf } from '../lib/rules.js';
import { SUPPORTED as NORM_SUPPORTED, platformOf as normPlatformOf } from '../lib/normalize.js';
import { SUPPORTED as ING_SUPPORTED, INGESTABLE as ING_INGESTABLE } from '../lib/ingest.js';

test('规则表：每个平台一条，字段齐备', () => {
  assert.ok(BUILTIN_RULES.length >= 4);
  for (const r of BUILTIN_RULES) {
    assert.ok(r.id, '缺 id');
    assert.ok(r.label, '缺 label：' + r.id);
    assert.ok(Array.isArray(r.hosts) && r.hosts.length, '缺 hosts：' + r.id);
    assert.equal(typeof r.priority, 'number', '缺 priority：' + r.id);
  }
});

test('host 匹配：四个站点各自认出', () => {
  const cases = [
    ['https://www.xiaohongshu.com/explore/6a70', 'xhs'],
    ['http://xhslink.com/a/AbCd', 'xhs'],
    ['https://mp.weixin.qq.com/s/xyz', 'wechat'],
    ['https://www.zhihu.com/question/1', 'zhihu'],
    ['https://zhuanlan.zhihu.com/p/1', 'zhihu'],
    ['https://v.douyin.com/abc', 'douyin'],
  ];
  for (const [url, want] of cases) assert.equal(platformOf(url), want, url);
});

test('认不出：返回 null，不瞎猜（DEV-08）', () => {
  for (const url of ['https://example.com/x', 'not-a-url', '']) {
    assert.equal(platformOf(url), null, url);
  }
});

test('优先级：priority 大的先匹配（不依赖数组顺序）', () => {
  const reg = createRegistry([
    { id: 'wide', label: '宽泛', priority: 1, hosts: [/example\.com$/i], handler: 'x' },
    { id: 'narrow', label: '具体', priority: 99, hosts: [/^a\.example\.com$/i], handler: 'y' },
  ]);
  assert.equal(reg.platformOf('https://a.example.com/p'), 'narrow', '具体规则应胜出');
  assert.equal(reg.platformOf('https://b.example.com/p'), 'wide');
});

test('可抓 vs 认得出：两组分开，知乎/抖音只在「认得出」里', () => {
  assert.ok(SUPPORTED.includes('zhihu'), 'SUPPORTED 应含认得出的知乎');
  assert.ok(!INGESTABLE.includes('zhihu'), 'INGESTABLE 不该含知乎');
  assert.ok(!INGESTABLE.includes('douyin'), 'INGESTABLE 不该含抖音');
  assert.ok(INGESTABLE.includes('xhs') && INGESTABLE.includes('wechat'));
});

test('单一来源：normalize / ingest / rules 三处的 SUPPORTED 一致', () => {
  assert.deepEqual([...NORM_SUPPORTED].sort(), [...SUPPORTED].sort());
  assert.deepEqual([...ING_SUPPORTED].sort(), [...SUPPORTED].sort());
  assert.deepEqual([...ING_INGESTABLE].sort(), [...INGESTABLE].sort());
});

test('normalize 的 platformOf 与规则表同源', () => {
  assert.equal(normPlatformOf('http://xhslink.com/a/x'), 'xhs');
  assert.equal(normPlatformOf('https://mp.weixin.qq.com/s/x'), 'wechat');
});

test('规则带出抓取条件：小红书 needsToken，公众号不需要', () => {
  assert.equal(ruleOf('http://xhslink.com/a/x').needsToken, true);
  assert.equal(ruleOf('https://mp.weixin.qq.com/s/x').needsToken, false);
});

test('registry.get 按 id 取；未接实现的 handler 为 null', () => {
  const reg = createRegistry();
  assert.equal(reg.get('xhs').handler, 'xhs');
  assert.equal(reg.get('zhihu').handler, null);
  assert.equal(reg.get('nope'), null);
  assert.deepEqual(reg.recognizedOnly().sort(), ['douyin', 'zhihu']);
});
