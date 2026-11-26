#!/usr/bin/env node
/**
 * 面板静态预览：用 __ModuleLoader__ 垫片把 client.js 跑起来，取 Main 组件渲染成 HTML。
 *
 *   node test/panel.mjs        → 写 .tmp/readlater-preview/panel.html
 *
 * 这不是真浏览器验收（交互、iframe、轮询都没跑），只是把静态结构和样式渲染出来，
 * 好在接入 DSH 之前先看一眼排版有没有崩。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const src = fs.readFileSync(path.join(repo, 'lib/client.js'), 'utf8');

/* ---------- 迷你 React ---------- */

const Mini = {
  createElement(type, props, ...children) {
    const p = { ...(props || {}) };
    const kids = children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false);
    if (kids.length) p.children = kids.length === 1 ? kids[0] : kids;
    return { type, props: p };
  },
  useState(init) {
    // 只对 useState 计数：与 useEffect/useCallback/useRef 解耦，
    // 否则映射表会随「多加一个 useEffect」而整体错位（此前反复错位就是这么来的）
    const i = Mini.__stateIndex = (Mini.__stateIndex || 0) + 1;
    Mini.__hookIndex = (Mini.__hookIndex || 0) + 1;
    // Reader 的标注三连（annotCount / annotOpen / annotItems）——按「当前组件内序号」喂，Reader 每次渲染都从 1 重数

    // 确认框不再在这里猜：useConfirm 自己读 globalThis.SEED_CONFIRM
    // （靠 init===null 猜位置会猜到 active，之前确认框预览一直是空的）
    const v = typeof init === 'function' ? init() : init;
    return [v, () => {}];
  },
  useEffect() {},
  useRef(v) {
    return { current: v ?? null };
  },
  useCallback(fn) {
    return fn;
  },
  // client.js 用 h(React.Fragment, {key}, ...) 包分组；缺了 render() 会整块返回空串
  Fragment: '__fragment__',
  useMemo(fn) {
    return fn();
  },
};

/* ---------- 预览数据 ---------- */

const previewRoot = path.resolve(repo, '../.tmp/readlater-preview');
const fixtureDir = path.join(process.env.HOME, 'Work/dsh/default-workspace/.tmp/xhs/6aed25de000000000900f771');
const fixtureHas = fs.existsSync(path.join(fixtureDir, 'note.json'));

const MODE = process.env.PREVIEW || 'read';
const THEME = process.env.THEME || 'light'; // light | dark
const BATCH = MODE === 'select';
const EDIT = MODE === 'edit';
const SEED = {
  active: 'xhs-6aed25de000000000900f771',
  jobs: [
    { id: 'j1', label: '用 Codex 优化网速狂飙 900Mbps…', status: 'running', step: '缓存图片 12/21' },
    { id: 'j2', label: 'Magepie 订阅共享思路…', status: 'queued', step: '排队中' },
  ],
  jobStats: { running: 1, queued: 1, done: 0 },
  openJobs: MODE === 'jobs',
  selMode: BATCH || MODE === 'sel' || MODE === 'gallery-sel',
  settings: {
    video: true,
    vault: '/Users/yee/Library/Mobile Documents/iCloud~md~obsidian/Documents/Obs_Yee',
    vaultIsDefault: true,
    vaultDetected: '/Users/yee/Library/Mobile Documents/iCloud~md~obsidian/Documents/Obs_Yee',
    subdir: '90.同步/ReadLater',
    dataDir: '/Users/yee/Data/readlater',
  },
  openSettings: MODE === 'settings',
  toast: MODE === 'toast' ? { title: '已收藏 · 用 Codex 优化网速狂飙 900Mbps…' } : null,
  listMode: MODE === 'day' ? 'day' : MODE === 'gallery' || MODE === 'gallery-sel' ? 'gallery' : 'list',
  confirm: MODE === 'confirm'
    ? { title: '删除《两个颜色，把照片印成海报》？', body: '本地图片会一起删掉。这篇已同步到 Obsidian，那边也会一起撤下。', okText: '删除', danger: true }
    // DEV-20：重新解析的确认框——两段话要说清「编辑会丢」与「高亮批注会失去位置」
    : MODE === 'confirm-refresh'
      ? {
          title: '重新解析这一篇？',
          body: '你编辑过的正文会被原文覆盖，改动不会保留。\n\n这篇的 3 条高亮与批注会失去位置（引文会保留在标注列表里，需要重新核对）。',
          okText: '覆盖编辑',
          danger: true,
        }
      : null,
  anno: MODE === 'annot' ? [
    { id: 'a1', quote: '把一张彩色风景照，压成只有纸和墨两个颜色', note: '这句话是整篇的题眼：减法比加法难。', orphaned: false },
    { id: 'a2', quote: '靠一张固定网格上的小圆点说话', note: '', orphaned: false },
    { id: 'a3', quote: '旧版的一句引言（正文改过了）', note: '留个记录', orphaned: true },
  ] : null,
  editing: EDIT ? 'xhs-6aed25de000000000900f771' : null,
  draft: EDIT
    ? {
        title: '两个颜色，把照片印成海报',
        blocks: [
          { type: 'p', text: '把一张彩色风景照，压成只有纸和墨两个颜色，反而比原来更耐看。' },
          { type: 'p', text: '这期讲的是半调网屏：照片不再靠千万种颜色过渡，而是靠一张固定网格上的小圆点说话。' },
          { type: 'img', file: 'img-01.webp' },
          { type: 'img', file: 'img-02.webp' },
          { type: 'h', text: '四张对比图' },
        ],
      }
    : null,
  selected: BATCH ? ['xhs-6aed25de000000000900f771', 'xhs-demo2'] : undefined,
  items: MODE === 'empty' ? [] : [
    { slug: 'xhs-6aed25de000000000900f771', title: '两个颜色，把照片印成海报', author: '羔羊',
      saved: new Date(Date.now() - 3600e3).toISOString(), layout: 'gallery', platformLabel: '小红书',
      mediaBytes: 4192680, assetCount: 9, projectedAt: null, thumb: 'img-01.webp',
      tags: ['半调网屏', '印刷', '海报设计'] },
    { slug: 'wechat-demo1', title: 'Codex 负责人回应缓存问题', author: '发现明日产品',
      saved: new Date(Date.now() - 5 * 3600e3).toISOString(), layout: 'article', platform: 'wechat', platformLabel: '微信公众号',
      mediaBytes: 0, assetCount: 0, projectedAt: null, tags: ['Codex'] },
    { slug: 'zhihu-demo1', title: '有什么 vibecoding 神器？', author: '快乐王子',
      saved: new Date(Date.now() - 8 * 3600e3).toISOString(), layout: 'article', platform: 'zhihu', platformLabel: '知乎',
      mediaBytes: 0, assetCount: 0, projectedAt: null, tags: ['vibecoding'] },
    { slug: 'xhs-demo2', title: 'AI 生成的版式，为什么一眼假', author: '设计杂货铺',
      saved: new Date(Date.now() - 30 * 3600e3).toISOString(), layout: 'gallery', platformLabel: '小红书',
      mediaBytes: 1820000, assetCount: 6, projectedAt: new Date().toISOString(), thumb: null },
    { slug: 'xhs-demo3', title: '用一张网屏，把整面墙印成一张图', author: '半调研究所',
      saved: new Date(Date.now() - 5 * 86400e3).toISOString(), layout: 'video', platformLabel: '小红书',
      mediaBytes: 22600000, assetCount: 1, projectedAt: null, thumb: null },
  ],
};

/* ---------- 假 window / document ---------- */

let captured = null;
const fakeWindow = {
  __ModuleLoader__: { load: (def) => { captured = def; } },
  confirm: () => false,
};
const fakeDocument = {
  head: { appendChild() {} },
  createElement: () => ({ set textContent(v) {}, remove() {}, id: '' }),
};
const fakeFetch = () => Promise.reject(new Error('preview 不联网'));

/* ---------- 装载插件 ---------- */

new Function('window', 'document', 'fetch', 'console', src)(fakeWindow, fakeDocument, fakeFetch, console);
if (!captured) {
  console.error('client.js 没有调用 __ModuleLoader__.load');
  process.exit(1);
}
const mod = captured.factory((id) => {
  if (id === 'react') return Mini;
  throw new Error(`unexpected require: ${id}`);
});

let Main = null;
let SideIcon = null;
const ctx = {
  effect() {},
  slots: {
    inject(_name, fn) { fn(); },
    register(_opts, Comp) {
      if (Comp && Comp.name === 'Main') Main = Comp;
      else if (Comp && Comp.name === 'SidebarIcon') SideIcon = Comp;
      return () => {};
    },
  },
};
mod.apply(ctx);

if (!Main) {
  console.error('没有注册 Main 组件');
  process.exit(1);
}

/* ---------- 序列化 ---------- */

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function styleOf(obj) {
  return Object.entries(obj || {})
    .map(([k, v]) => `${k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())}:${v}`)
    .join(';');
}

function render(node) {
  if (node === null || node === undefined || node === false) return '';
  if (typeof node === 'string' || typeof node === 'number') return esc(node);
  if (Array.isArray(node)) return node.map(render).join('');
  if (!node || !node.type) return '';
  const { type, props } = node;

  if (type === '__fragment__') return render(props.children);
  if (typeof type === 'function') {
    // 组件：直接调用（hooks 已被替换成无副作用的桩）
    return render(type(props));
  }

  // 真实 React 用 dangerouslySetInnerHTML 注入原始 HTML（弹框正文就是这条路），
  // 垫片必须同样处理，否则预览里正文永远是空的
  if (props.dangerouslySetInnerHTML && typeof props.dangerouslySetInnerHTML.__html === 'string') {
    const { dangerouslySetInnerHTML: _skip, ...rest } = props;
    const attrs0 = [];
    for (const [k, v] of Object.entries(rest)) {
      if (k === 'children' || v === undefined || v === null) continue;
      if (k === 'style' && typeof v === 'object') { attrs0.push('style="' + esc(styleOf(v)) + '"'); continue; }
      if (k === 'className') { attrs0.push('class="' + esc(v) + '"'); continue; }
      if (typeof v === 'function' || typeof v === 'boolean' || k === 'ref') continue;
      attrs0.push(k + '="' + esc(v) + '"');
    }
    const a0 = attrs0.length ? ' ' + attrs0.join(' ') : '';
    return '<' + type + a0 + '>' + props.dangerouslySetInnerHTML.__html + '</' + type + '>';
  }
  const attrs = [];
  let children = props.children;
  for (const [k, v] of Object.entries(props)) {
    if (k === 'children' || v === undefined || v === null) continue;
    if (k === 'style' && typeof v === 'object') { attrs.push(`style="${esc(styleOf(v))}"`); continue; }
    if (k === 'className') { attrs.push(`class="${esc(v)}"`); continue; }
    if (typeof v === 'function' || typeof v === 'boolean') continue;
    if (k === 'ref') continue;
    attrs.push(`${k}="${esc(v)}"`);
  }
  const a = attrs.length ? ' ' + attrs.join(' ') : '';
  if (type === 'textarea') {
    // textarea 的值是子节点，不是属性；预览要把它渲染进去才看得见
    const text = props.value === undefined || props.value === null ? '' : props.value;
    const withoutValue = attrs.filter((x) => !x.startsWith('value='));
    const aa = withoutValue.length ? ' ' + withoutValue.join(' ') : '';
    return `<textarea${aa}>${esc(text)}</textarea>`;
  }
  if (type === 'input' || type === 'img' || type === 'br') return `<${type}${a}>`;
  return `<${type}${a}>${render(children)}</${type}>`;
}

globalThis.SEED_ANNOT = SEED.anno || undefined;
globalThis.SEED_CONFIRM = SEED.confirm || undefined;
// 弹框预览：把某条塞进 modalItem（CardModal 才会渲染）
// 弹框预览的正文与批注（静态页面没有服务端，拿不到 /doc 与 /annotations）
// 弹框预览的正文：用服务端渲染后的 HTML 形态（含高亮 mark 与上标序号）
globalThis.SEED_MODAL_HTML = MODE === 'modal'
  ? [
      '<p>把一张彩色风景照，压成只有<mark data-annot="a1">纸和墨两个颜色<span class="rl-msup">1</span></mark>，反而比原来更耐看。</p>',
      '<p>这期讲的是半调网屏：照片不再靠千万种颜色过渡，而是靠一张<mark data-annot="a2">固定网格上的小圆点</mark>说话。亮的地方点小到几乎没有，暗的地方点大到连成片。</p>',
      '<h2>四张对比图</h2>',
      '<p>下面是这周的实测记录，包括失败的那几次。</p>',
      '<ul><li>压图前先转灰度，避免颜色抖动</li><li>网点角度 45°，肉眼看最舒服</li></ul>',
    ].join('')
  : undefined;
globalThis.SEED_MODAL_ANNOTS = MODE === 'modal'
  ? [
      { id: 'a1', quote: '压成只有纸和墨两个颜色', note: '这句是题眼：减法比加法难。整期的取舍都围绕它。' },
      { id: 'a2', quote: '靠一张固定网格上的小圆点说话', note: '' },
      { id: 'a3', quote: '旧版的一句引言，正文改过了', note: '留个记录', orphaned: true },
    ]
  : undefined;
globalThis.SEED_MODAL = MODE === 'modal'
  ? (SEED.items || []).find((x) => x.slug === SEED.active) || (SEED.items || [])[0] || null
  : undefined;
Mini.__hookIndex = 0;
Mini.__stateIndex = 0;
const tree = Main({ seed: SEED });
const css = mod.__test__?.CSS || '';
const viewFile = path.join(previewRoot, SEED.active, 'content.html');
const withLocal = (h) => h
  .replace(/src="\/readlater\/api\/view\/[^"]*"/, `src="file://${viewFile}"`)
  .replace(/src="\/readlater\/api\/asset\/xhs-6aed25de000000000900f771\/img-01\.webp"/,
           `src="file://${path.join(previewRoot, SEED.active, 'assets', 'img-01.webp')}"`);

const themeAttr = THEME === 'dark' ? ' data-theme="dark"' : '';
const html = `<!doctype html><html lang="zh-CN"${themeAttr}><head><meta charset="utf-8">
<style>
html,body{margin:0;height:100%;font-family:-apple-system,"PingFang SC",sans-serif}
body{background:#f7f5f1}
${css}
/* 预览用：给个固定画布，模拟面板里的尺寸 */
/* 宽度交给窗口，才能验 900 / 720 断点；上限只是模拟大屏 */
.rl-root{width:100%;max-width:1080px;height:680px;border:1px solid #ddd;border-radius:10px;overflow:hidden;margin:16px auto}
</style></head><body>${withLocal(render(tree))}</body></html>`;

const outDir = path.resolve(repo, '../.tmp/readlater-preview');
fs.mkdirSync(outDir, { recursive: true });
const name = `panel-${MODE}${THEME === 'dark' ? '-dark' : ''}.html`;
fs.writeFileSync(path.join(outDir, name), html, 'utf8');
console.log(`面板预览：${outDir}/${name}`);
console.log(`节点数：${(html.match(/<[a-z]+/g) || []).length}`);

/* ---------- --all：一次渲染全部状态 ---------- */
if (process.argv.includes('--all')) {
  const { spawnSync } = await import('node:child_process');
  const STATES = [
    ['read', 'light', '阅读 · 日'],
    ['read', 'dark', '阅读 · 夜'],
    ['day', 'light', '按天 · 日'],
    ['sel', 'light', '选择模式'],
    ['empty', 'light', '空库'],
    ['settings', 'light', '设置'],
    ['jobs', 'light', '任务弹层'],
    ['confirm', 'light', '确认框'],
    ['gallery', 'light', '画廊'],
    ['modal', 'light', '卡片弹框'],
    ['gallery-sel', 'light', '画廊 · 选择'],
    ['confirm-refresh', 'light', '确认 · 重新解析'],
  ];
  const rows = [];
  for (const [mode, theme, label] of STATES) {
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
      env: { ...process.env, PREVIEW: mode, THEME: theme }, encoding: 'utf8',
    });
    const name = `panel-${mode}${theme === 'dark' ? '-dark' : ''}.html`;
    if (r.status !== 0) { console.error(`✗ ${name}: ${r.stderr.slice(0, 200)}`); continue; }
    rows.push(`<li><b>${label}</b> · ${name}</li>`);
    console.log(`✓ ${label} → ${name}`);
  }
  const index = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>稍后阅读 · 预览索引</title>
<style>body{font:14px/1.7 -apple-system,"PingFang SC",sans-serif;margin:32px;background:#faf6ee;color:#1b1813}
li{margin:6px 0}b{font-weight:600}code{font-family:ui-monospace,monospace;color:#6a6153}</style></head><body>
<h1>稍后阅读 · 面板预览索引</h1><p>用 PREVIEW / THEME 环境变量单独渲染：<code>PREVIEW=day THEME=dark node test/panel.mjs</code></p><ul>
  ${rows.join("")}</ul></body></html>`;
  fs.writeFileSync(path.join(outDir, 'index.html'), index, 'utf8');
  console.log(`
索引：${outDir}/index.html`);
}
