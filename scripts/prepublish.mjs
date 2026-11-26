#!/usr/bin/env node
/**
 * 发布前检查（DEV-31）。
 *
 *   node scripts/prepublish.mjs          # 全部检查
 *   node scripts/prepublish.mjs --pack   # 附带 npm pack 内容清单核对
 *
 * 只读本地，不联网、不发布。任何一项不过就以非零退出。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { findChrome } from '../lib/browser.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const withPack = process.argv.includes('--pack');

const rows = [];
const check = (name, ok, detail) => {
  rows.push({ name, ok: !!ok, detail: detail || '' });
};

/* ---------- 1. 运行时环境 ---------- */

const needMajor = Number((String(pkg.engines?.node || '>=20').match(/\d+/) || [20])[0]);
const major = Number(process.versions.node.split('.')[0]);
check('Node >= ' + needMajor, major >= needMajor, 'current ' + process.version);

const chrome = findChrome();
check('Chrome 可用（抓取需要）', !!chrome, chrome || '没找到，抓取会失败');

// 没有构建步骤：源码即产物
const buildless = !existsSync(join(root, 'tsconfig.json')) && !existsSync(join(root, 'rollup.config.js')) && !existsSync(join(root, 'vite.config.js'));
check('无构建步骤（源码直接可跑）', buildless, buildless ? '' : '发现构建配置，与本包约定不符');

/* ---------- 2. 规则与样本随包 ---------- */

const rulesPath = join(root, 'lib', 'rules.js');
const rulesSrc = existsSync(rulesPath) ? readFileSync(rulesPath, 'utf8') : '';
check('规则表存在', !!rulesSrc);
check('规则自带 samples（离线可用）', /samples\s*:/.test(rulesSrc), 'DEV-13 要求样本随包');

/* ---------- 3. 模块完整 ---------- */

const mustHave = [
  'lib/index.js',
  'lib/client.js',
  'lib/rules.js',
  'lib/rules-extract.js',
  'lib/rules-check.js',
  'lib/redact.js',
  'lib/annotations.js',
  'lib/annot-markdown.js',
  'lib/annot-html.js',
  'lib/body-text.js',
  'lib/project.js',
  'lib/store.js',
  'lib/ingest.js',
];
const lacking = mustHave.filter((f) => !existsSync(join(root, f)));
check('核心模块齐全', lacking.length === 0, lacking.join(', '));

/* ---------- 4. 测试基线 ---------- */

const testDir = join(root, 'test');
check('测试目录存在', existsSync(testDir));

/* ---------- 5. 打包清单 ---------- */

if (withPack) {
  let out = '';
  try {
    out = execFileSync('npm', ['pack', '--dry-run', '--json'], { cwd: root, encoding: 'utf8' });
  } catch (err) {
    out = '';
  }
  let files = [];
  try {
    const meta = JSON.parse(out);
    files = (meta[0]?.files || []).map((f) => f.path);
  } catch {
    // npm 版本差异：退化为解析文本行
    files = out.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('lib/'));
  }
  const packed = new Set(files);
  const missingInPack = mustHave.filter((f) => !packed.has(f));
  check('打包含全部核心模块', files.length > 0 && missingInPack.length === 0, missingInPack.length ? '缺 ' + missingInPack.join(', ') : files.length + ' 个文件');
}

/* ---------- 输出 ---------- */

let bad = 0;
for (const r of rows) {
  if (!r.ok) bad += 1;
  console.log((r.ok ? '✓' : '✗') + ' ' + r.name + (r.detail ? ' — ' + r.detail : ''));
}
console.log('');
console.log(bad === 0 ? '发布前检查全部通过' : bad + ' 项未通过');
process.exit(bad === 0 ? 0 : 1);
