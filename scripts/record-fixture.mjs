#!/usr/bin/env node
/**
 * 录一条页面样本，存成规则自检用的 fixture（DEV-13 配套）。
 *
 *   node scripts/record-fixture.mjs wechat 0 'https://mp.weixin.qq.com/s/xxx'
 *   node scripts/record-fixture.mjs xhs 0 'https://xhslink.com/a/xxxx' --headless
 *
 * 为什么不直接 curl：小红书裸链必被风控，只有分享短链重定向后带 xsec_token 才读得到，
 * 而 token 在重定向的最终地址上，必须先开一次浏览器跟过去。
 * 公众号虽然 curl 能拿到，但统一走浏览器可以顺便处理跳转与懒加载。
 *
 * 存到 fixtures/rules/<ruleId>/<index>.html（index 对应规则 samples 的顺序）。
 * 存之前会做一件事：把 URL 里的 token 抹掉，fixture 里不该留凭证。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { BUILTIN_RULES } from '../lib/rules.js';
import { redactUrl } from '../lib/redact.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const fixtureDir = join(root, 'fixtures', 'rules');

const [ruleId, indexArg, urlArg] = process.argv.slice(2);
const waitMs = Number((process.argv.find((a) => a.startsWith('--wait=')) || '--wait=1500').split('=')[1]);

if (!ruleId || indexArg === undefined || !urlArg) {
  console.error('用法：node scripts/record-fixture.mjs <ruleId> <index> <url> [--wait=1500]');
  console.error('可选 ruleId：' + BUILTIN_RULES.map((r) => r.id).join(', '));
  process.exit(2);
}

const rule = BUILTIN_RULES.find((r) => r.id === ruleId);
if (!rule) {
  console.error('没有这个规则：' + ruleId);
  process.exit(2);
}

const index = Number(indexArg);
if (!Number.isInteger(index) || index < 0) {
  console.error('index 必须是非负整数');
  process.exit(2);
}

let html = null;
let finalUrl = urlArg;

try {
  const { withSession } = await import('../lib/browser.js');
  // 用的是自研 CDP 会话（open/dom/url），不是 Playwright，所以没有 goto/content
  html = await withSession({}, async (session) => {
    await session.open(urlArg);
    // 等重定向落定与首屏内容出来：短链跳到长链需要时间，懒加载图片同理
    await new Promise((r) => setTimeout(r, waitMs));
    try {
      await session.waitFor('document.body && document.body.innerText.length > 200', { timeoutMs: 15000 });
    } catch {
      /* 等不到内容也先把拿到的存下来，交给后面的长度检查判断 */
    }
    try {
      finalUrl = (await session.url()) || urlArg;
    } catch {
      /* 取不到就用原地址 */
    }
    // 不用 session.dom()：整页 outerHTML 在这个公众号页面上大到求值超时，
    // 而且规则只关心 body 里的内容，head 的脚本与样式没必要存
    return session.evaluate('document.body ? document.body.outerHTML : ""');
  });
} catch (err) {
  console.error('抓取失败：' + String((err && err.message) || err));
  console.error('提示：小红书需要 App 分享出来的 xhslink 短链；裸 note URL 一定会失败。');
  process.exit(1);
}

if (!html || html.length < 500) {
  console.error('拿到的页面太小（' + (html ? html.length : 0) + ' B），不像正常文章页，没保存。');
  process.exit(1);
}

// 风控/验证码页长得像正常 HTML，但存下来当 fixture 会让自检拿错误页做判断，
// 比没有 fixture 更糟——它会「通过」得毫无意义，或者失败得莫名其妙。一律拒存。
const BLOCKED = [
  { re: /error_code=300012|error_code=300031/, why: '小红书风控（当前网络存在风险 / 笔记不可见）' },
  { re: /fe-verify-box|验证码|安全验证|环境异常/, why: '验证码或安全验证拦截' },
  { re: /website-login\/error|请切换可靠网络/, why: '被重定向到登录/错误页' },
  { re: /环境异常|完成验证后即可继续访问/, why: '需要人工验证' },
];
for (const b of BLOCKED) {
  if (b.re.test(html)) {
    console.error('✗ 抓到的是拦截页，不是文章正文：' + b.why);
    console.error('  最终地址 ' + redactUrl(finalUrl));
    console.error('  没保存。换一条分享链接，或在能正常打开该站的网络下重试。');
    process.exit(1);
  }
}

const dir = join(fixtureDir, ruleId);
await mkdir(dir, { recursive: true });
const file = join(dir, index + '.html');
await writeFile(file, html, 'utf8');

console.log('✓ 已保存 ' + file + '（' + Math.round(html.length / 1024) + ' KB）');
console.log('  最终地址 ' + redactUrl(finalUrl));
console.log('  下一步：node scripts/rules-check.mjs ' + ruleId);
