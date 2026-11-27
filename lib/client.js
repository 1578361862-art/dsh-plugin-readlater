/**
 * 稍后阅读 — 浏览器半侧。
 *
 * 视觉跟随 dsh-panel-kit 的《自建面板设计规范》：
 *   同纸 · 同墨 · 同信号色 · 同刊头 · 同一套控制件几何（--pk-*）。
 * 版面语言按它是一个「待读堆 + 一页纸」来定：左边是剪报堆，右边是一张摊开的纸。
 *
 * 所有抓取与文件操作都在宿主半侧 /readlater/api/*，这里是纯 UI。
 */
window.__ModuleLoader__.load({
  id: 'dsh-plugin-readlater',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;

    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useCallback, useMemo } = React;

    const PANEL_ID = 'readlater';
    const API = '/readlater/api';
    const OPEN_MAGAZINE = 'dsh:readlater:magazine';

    /* ---------- 样式 ---------- */

    const CSS = `
/* @panel-kit:begin · 由 panel-kit/panel-kit.css 生成，勿手改 */
:root {
  /* —— 页面骨架 ——
     这六块面板挂在主面板内容区，容器已经让开窗口顶带；28px 与 Daily Report 同高。
     只有整页铺满、内容真正触到窗口左上角的自定义页面，才用 --pk-page-top-bleed。 */
  --pk-page-top: 28px;
  --pk-page-top-bleed: calc(28px + var(--dsh-frame-top-clearance, 0px));
  --pk-page-x: clamp(24px, 3.6vw, 56px);
  --pk-page-bottom: 64px;
  --pk-maxw: 1280px;

  /* —— 间距尺：只有六档 ——
     行内 2/4/8，结构 12/16/24；区块级另用 --pk-sec-gap。
     业务 CSS 里自创 5 / 7 / 9 / 10 / 14 / 18 一律算漂移。

     例外只有一处：刊头的光学节奏（--pk-eyebrow-gap 9 / --pk-title-gap 6 /
     --pk-head-pad-bottom 10）与 --pk-toolbar-gap 10 是**命名令牌**，
     不是布局间距——它们调的是字与字的视觉关系，不是元素间隙。
     允许存在，不允许在业务 CSS 里再手写这些数。 */
  --pk-space-1: 2px;
  --pk-space-2: 4px;
  --pk-space-3: 8px;
  --pk-space-4: 12px;
  --pk-space-5: 16px;
  --pk-space-6: 24px;

  /* —— 刊头节奏：眉标 → 标题 → 一行说明 → 发丝线 —— */
  --pk-head-gap: 32px;
  --pk-head-pad-bottom: 10px;
  --pk-title-gap: 6px;
  --pk-deck-gap: 4px;
  --pk-eyebrow-gap: 9px;

  /* —— 控制件：一个面板里所有可点的矩形共用一套高度 —— */
  --pk-control-h: 34px;
  --pk-control-h-sm: 28px;
  --pk-control-r: 8px;
  --pk-control-px: 13px;
  --pk-control-px-sm: 10px;
  --pk-control-font: 12.5px;
  --pk-control-font-sm: 11.5px;
  --pk-control-gap: 8px;

  /* —— 语义高度：面板里每个矩形都要能说出自己属于哪一槽 ——
     控件 34 / 小控件 28 / 页签 38 / 行 44 / 徽标 22 / 药丸 26。
     出现 39、35、30 之类的值，先问「这是哪个槽」，答不上来就不许写。 */
  --pk-row-h: 44px;
  --pk-badge-h: 22px;
  --pk-pill-h: 26px;

  /* —— 页签：同一页面切换视图（总览 / 对照 / 持仓…），下划线式 —— */
  --pk-tab-h: 38px;
  --pk-tab-gap: 26px;
  --pk-tab-font: 14px;
  --pk-tab-underline: 2px;

  /* —— 分段控件：同一位置切换取值（今日/本周/本月、卡片/列表） —— */
  --pk-seg-h: 34px;
  --pk-seg-item-h: 28px;
  /* 派生值：外层 8（= --pk-control-r），内层 5（= 8 − pad 3）。不要手填 9 / 6。 */
  --pk-seg-r: var(--pk-control-r);
  --pk-seg-item-r: calc(var(--pk-control-r) - var(--pk-seg-pad));
  --pk-seg-pad: 3px;
  --pk-seg-gap: 2px;

  /* —— 工具条、区块、焦点、动效 —— */
  --pk-toolbar-gap: 10px;
  --pk-toolbar-pt: 16px;
  --pk-toolbar-pb: 12px;
  --pk-sec-gap: 36px;
  --pk-focus-width: 2px;
  --pk-focus-offset: 2px;
  --pk-ease: cubic-bezier(.2, .8, .2, 1);
  --pk-fast: .15s;

  /* —— 图标：16 网格、1.5 描边、随字色 —— */
  --pk-icon: 16px;
  --pk-icon-sm: 14px;
  --pk-icon-stroke: 1.5;

  /* —— 字体：衬线管标题与数字，无衬线管正文与操作，等宽管标签与元信息 —— */
  --pk-serif: "Iowan Old Style", "Songti SC", "Source Han Serif SC", "Noto Serif SC", Georgia, serif;
  --pk-sans: -apple-system, "SF Pro Text", "PingFang SC", "Helvetica Neue", Inter, Arial, sans-serif;
  --pk-mono: "SF Mono", "JetBrains Mono", ui-monospace, Menlo, Consolas, monospace;

  /* —— 字号阶：主打七级；报纸变体另加导语/正文两级，仅 Daily Report —— */
  --pk-fs-title: 44px;
  --pk-fs-title-sm: 36px;   /* 窄容器 ≤760 */
  --pk-fs-title-xs: 32px;   /* 窄容器 ≤520 */
  --pk-fs-h2: 22px;
  --pk-fs-body: 14px;
  --pk-fs-sm: 13px;
  --pk-fs-xs: 11.5px;
  --pk-fs-mono: 10px;

  /* 版面变体：只给报纸/阅读型版面（Daily Report）——导语与正文可以比 UI 大一号 */
  --pk-fs-lead: 16.5px;
  --pk-fs-reading: 16px;

  --pk-lh-title: 1.02;

  /* —— 字距：一负四正，五档 ——
     负值只给大字（标题/区块头/大数字）；正值从 ui 到 wide，越小的字越松。 */
  --pk-ls-title: -0.022em;
  --pk-ls-ui: 0.02em;
  --pk-ls-mono: 0.04em;
  --pk-ls-label: 0.12em;
  --pk-eyebrow-track: 0.18em;

  /* —— 纸：三层，从底到抬升 —— */
  --pk-paper: #faf6ee;
  --pk-paper-2: #fffcf6;
  --pk-sunken: #f1eadc;

  /* —— 墨：四级 —— */
  --pk-ink: #1b1813;
  --pk-ink-2: #4b453a;
  --pk-ink-3: #6f675a;
  --pk-ink-4: #7f7666;

  /* —— 线：发丝线 / 署名线 —— */
  --pk-hair: rgba(27, 24, 19, 0.14);
  --pk-hair-2: rgba(27, 24, 19, 0.07);
  --pk-rule: rgba(27, 24, 19, 0.62);

  /* —— 信号：全站唯一强调色（红铜） —— */
  --pk-signal: #a8452f;
  --pk-signal-2: #c25c44;
  --pk-signal-plate: #f7e2d4;
  --pk-signal-ink: #5d2a1a;

  /* —— 版面材料：AI Daily 的蓝版 / 金版；不是第二个强调色 —— */
  --pk-editorial: #333a8c;
  --pk-gold: #f2cf72;
  --pk-gold-ink: #46340a;

  /* —— 数据语义：A 股红涨绿跌 —— */
  --pk-up: #a8452f;
  --pk-down: #3d6b4f;

  --pk-focus: #333a8c;
  --pk-overlay: rgba(27, 24, 19, 0.42);

  /* —— 圆角：印刷面 0；控件 8；浮层 12；药丸 999 —— */
  --pk-r-print: 0px;
  --pk-r-overlay: 12px;
  --pk-r-pill: 999px;

  --pk-shadow-overlay: 0 24px 64px -24px rgba(27, 24, 19, 0.34);
  --pk-host-bg: var(--dsw-alias-bg-base, #ffffff);
}

/* 宿主夜版：三个属性都在用，统一在这里收口。不要只写 prefers-color-scheme。 */
html[data-ds-dark-theme],
body[data-ds-dark-theme],
html[data-theme="dark"] {
  color-scheme: dark;

  --pk-paper: var(--dsw-alias-bg-base, #151517);
  --pk-paper-2: #232324;
  --pk-sunken: #2c2c2e;

  --pk-ink: #f9fafb;
  --pk-ink-2: #cfd3d6;
  --pk-ink-3: #adb2b8;
  --pk-ink-4: #81858c;

  --pk-hair: rgba(255, 255, 255, 0.06);
  --pk-hair-2: rgba(255, 255, 255, 0.03);
  --pk-rule: rgba(255, 255, 255, 0.12);

  --pk-signal: #ff6363;
  --pk-signal-2: #ff8585;
  --pk-signal-plate: #33191a;
  --pk-signal-ink: #ffb4ae;

  --pk-editorial: #9aa0ff;
  --pk-gold: #e6c368;
  --pk-gold-ink: #241b06;

  --pk-up: #ff7b6e;
  --pk-down: #64c08c;

  --pk-focus: #ff8f8f;
  --pk-overlay: rgba(0, 0, 0, 0.62);

  --pk-shadow-overlay: 0 30px 80px rgba(0, 0, 0, 0.72);
  --pk-host-bg: var(--dsw-alias-bg-base, #151517);
}
/* @panel-kit:end */
.rl-mag{flex:1;min-height:0;overflow:auto;width:100%;max-width:var(--pk-maxw);margin-inline:auto;padding:var(--pk-space-5);box-sizing:border-box}
.rl-mag-head,.rl-mag-controls{display:flex;flex-wrap:wrap;align-items:center;gap:var(--pk-space-3);justify-content:space-between}
.rl-mag-head{padding-block-end:var(--pk-space-4);border-bottom:1px solid var(--pk-hair)}
.rl-mag-controls{padding-block:var(--pk-space-4);justify-content:flex-start}
.rl-mag-controls select{width:auto;max-width:100%}
.rl-mag-section{border-top:1px solid var(--pk-hair);padding-block:var(--pk-space-4)}
.rl-mag-section h2,.rl-mag-entry h3{margin-block:0 var(--pk-space-3);text-wrap:balance}
.rl-mag-entry{padding:var(--pk-space-4) 0;overflow-wrap:anywhere}
.rl-mag-entry + .rl-mag-entry{border-top:1px solid var(--pk-hair)}
.rl-mag-entry p{margin-block:var(--pk-space-3);text-wrap:pretty}
.rl-mag-link{border:0;padding:0;background:transparent;font:inherit;color:inherit;text-decoration:underline;cursor:pointer;text-align:left}
.rl-mag-meta,.rl-day-heading{color:var(--pk-ink-2);font-variant-numeric:tabular-nums}
.rl-day-heading{margin:0;padding:var(--pk-space-4) var(--pk-space-3);font-size:var(--pk-control-font)}


/* 三层纸 · 三层墨 · 一支信号色（日版）—— v1.1 令牌，值同 design/tokens.css
   弱墨由 #7f7666(4.2:1) 提深到 #6a6153(5.7:1)：11px 元信息也会被读到，低于 AA 不行。 */
.rl-root{
  --rl-paper:#faf6ee; --rl-card:#fffcf6; --rl-paper-2:#f1eadc; --rl-paper-3:#f5eee2;
  --rl-ink:#1b1813; --rl-ink-soft:#4b453a; --rl-ink-faint:#6a6153; --rl-body-ink:#3f3a32;
  --rl-line:rgba(27,24,19,.14); --rl-ghost-line:rgba(27,24,19,.08); --rl-rule:rgba(27,24,19,.62);
  --rl-signal:#a8452f; --rl-on-signal:#fffcf6;
  --rl-hl:#f4e7d4; --rl-hl-edge:rgba(168,69,47,.18);
  --rl-serif:"LiSong Pro","Apple LiSung","Songti SC","Source Han Serif SC",Georgia,serif;
  --rl-mono:"SF Mono","JetBrains Mono",ui-monospace,Menlo,monospace;
  /* 字号阶梯 34 / 24 / 19 / 18 / 13 / 12 / 11 */
  --rl-fs-display:2.125rem; --rl-fs-xl:1.5rem; --rl-fs-lg:1.1875rem; --rl-fs-read:1.125rem;
  --rl-fs-md:.8125rem; --rl-fs-sm:.75rem; --rl-fs-xs:.6875rem;
  /* 阅读排版：约 30–32 汉字一行 */
  --rl-lh-read:1.9; --rl-ls-read:.02em; --rl-measure:32rem;
  /* 组件几何 */
  --rl-r:8px; --rl-r-card:12px; --rl-r-pill:999px;
  --rl-ctl:34px; --rl-ctl-sm:26px; --rl-ctl-xs:22px;
  --rl-list-w:320px;
  --rl-fast:.15s; --rl-ease:cubic-bezier(.2,.8,.2,1);
}
body[data-ds-dark-theme] .rl-root,
html[data-ds-dark-theme] .rl-root,
html[data-theme="dark"] .rl-root{
  --rl-paper:var(--dsw-alias-bg-base,#151517); --rl-card:#232324;
  --rl-paper-2:#1b1c1e; --rl-paper-3:#2c2c2e;
  --rl-ink:#f9fafb; --rl-ink-soft:#cfd3d6; --rl-ink-faint:#9aa0a8; --rl-body-ink:#d8dce0;
  --rl-line:rgba(255,255,255,.07); --rl-ghost-line:rgba(255,255,255,.04); --rl-rule:rgba(255,255,255,.12);
  --rl-signal:#ff6363; --rl-on-signal:#151517;
  --rl-hl:#473d2e; --rl-hl-edge:rgba(214,166,88,.26);
}

.rl-root{
  display:flex; flex-direction:column; height:100%; min-height:0;
  background:var(--rl-paper); color:var(--rl-ink-soft);
  font-family:-apple-system,"SF Pro Text","PingFang SC","Helvetica Neue",Arial,sans-serif;
  -webkit-font-smoothing:antialiased;
}
.rl-root *{box-sizing:border-box}
/* v1.1 硬约束：文本输入区只靠光标提示，不画边框、不加光晕（复选框/单选框除外——它们没有光标） */
.rl-root input:not([type=checkbox]):not([type=radio]):focus,
.rl-root input:not([type=checkbox]):not([type=radio]):focus-visible,
.rl-root textarea:focus,
.rl-root textarea:focus-visible{outline:none; box-shadow:none; border-color:var(--rl-line)}
.rl-root :focus-visible:not(input):not(textarea):not(select){
  outline:var(--pk-focus-width) solid var(--rl-signal);
  outline-offset:var(--pk-focus-offset); border-radius:0px;
}
.rl-root .rl-doc-sheet:focus, .rl-root .rl-doc-sheet:focus-visible{outline:none; box-shadow:none}
/* 输入框获得焦点时不画框：光标本身就够了 */
.rl-root input:focus, .rl-root textarea:focus{outline:none; box-shadow:none}

/* ---------- v1.1 #28：画廊视图（四列瀑布流 + 发丝线，无阴影） ---------- */
.rl-gallery{flex:1 1 auto; width:100%; min-width:0; overflow-y:auto; padding:14px 26px 28px}
/* 画廊模式下 .rl-body 的右内边距要去掉：那是给阅读页留的页边距，
   留着会让墙右边空出一条，加上画廊自己的 padding 就是双份留白 */
.rl-body--gallery{padding-right:0}
.rl-body--gallery .rl-list,
.rl-body--gallery .rl-read{display:none}
.rl-gallery-empty{margin:60px auto; text-align:center; font-family:var(--rl-serif); font-size:15px; color:var(--rl-ink-faint)}
/* v1.1 #4：画廊选择——勾选框浮在封面左上，选中格子加描边 */
.rl-tile{position:relative}
/* 勾选框：贴在图上也要看得清——实底 + 明确边框 + 一点投影 */
.rl-tile-pick{
  position:absolute; left:8px; top:8px; z-index:3;
  display:flex; align-items:center; justify-content:center;
  width:24px; height:24px; border-radius:7px;
  background:var(--rl-card);
  border:1px solid var(--rl-line);
  box-shadow:0 2px 8px -2px rgba(0,0,0,.45);
  cursor:pointer;
}
.rl-tile-pick:hover{border-color:var(--rl-ink-faint)}
.rl-tile-pick input{margin:0; cursor:pointer; accent-color:var(--rl-signal); width:15px; height:15px}
/* 选中时勾选框底色翻成信号色，远处也能看出哪几格被选中 */
.rl-tile--checked .rl-tile-pick{background:var(--rl-signal); border-color:var(--rl-signal)}
.rl-tile--checked .rl-tile-pick input{accent-color:var(--rl-on-signal)}
.rl-tile--checked .rl-tile-cover::after{box-shadow:inset 0 0 0 2px var(--rl-signal)}
.rl-tile--checked .rl-tile-cover{filter:saturate(.92)}
/* 画廊选择条：上下留足，控件垂直居中，按钮之间拉开一点 */
.rl-selbar--gallery{
  margin:0 0 16px;
  padding:10px 14px;
  min-height:46px;
  gap:8px;
  align-items:center;
  border-radius:10px;
  background:var(--rl-paper-3);
  border:1px solid var(--rl-line);
}
/* 左端「全选/已选 N」与右侧按钮组同高，避免视觉上浮 */
.rl-selbar--gallery .rl-selall{height:26px; font-size:12px}
.rl-selbar--gallery .rl-btn{height:26px}
.rl-selbar--gallery .rl-grow{flex:1 1 auto}

.rl-masonry{column-count:4; column-gap:18px}
@media (max-width:1180px){.rl-masonry{column-count:3}}
@media (max-width:860px){.rl-masonry{column-count:2}}
.rl-tile{break-inside:avoid; -webkit-column-break-inside:avoid; margin:0 0 18px; cursor:pointer; border-radius:4px; display:block; width:100%; text-align:left; padding:0; border:0; background:transparent}
.rl-tile-cover{position:relative; border-radius:4px; overflow:hidden; background:var(--rl-paper-2)}
.rl-tile-cover img{width:100%; height:auto; display:block; object-fit:cover}
.rl-tile-cover::after{content:""; position:absolute; inset:0; border-radius:4px; box-shadow:inset 0 0 0 1px var(--rl-line); pointer-events:none}
.rl-tile:hover .rl-tile-cover::after{box-shadow:inset 0 0 0 1px var(--rl-ink-faint)}
.rl-tile:focus-visible{outline:2px solid var(--rl-signal); outline-offset:3px}
.rl-tile-ph{display:flex; align-items:center; justify-content:center; font-family:var(--rl-serif); font-size:30px; color:var(--rl-ink-faint); background:var(--rl-paper-2); aspect-ratio:4/3}
.rl-tile-title{margin:8px 0 4px; font-family:var(--rl-serif); font-size:13px; line-height:1.55; color:var(--rl-ink); display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden}
.rl-tile-meta{margin:0; display:flex; gap:7px; align-items:center; flex-wrap:wrap; font-family:var(--rl-mono); font-size:10.5px; color:var(--rl-ink-faint)}
.rl-tile-badge{font-family:var(--rl-mono); font-size:9.5px; line-height:16px; padding:0 6px; border-radius:999px; border:1px solid var(--rl-line); color:var(--rl-ink-faint)}

/* ---------- v1.1 #28：卡片弹框（720 × ≤620，从被点卡片放大） ---------- */
.rl-modal-wrap{position:fixed; inset:0; z-index:70; display:flex; align-items:center; justify-content:center; padding:26px}
.rl-modal-scrim{position:absolute; inset:0; background:rgba(20,18,15,.46)}
.rl-mcard{position:relative; width:720px; max-width:100%; max-height:min(620px,100%); display:flex; flex-direction:column; background:var(--rl-card); border:1px solid var(--rl-line); border-radius:14px; overflow:hidden; box-shadow:0 24px 60px -20px rgba(0,0,0,.55); will-change:transform,opacity}
/* 封面在左栏滚动区里：用负边距吃掉 rl-mmain 的 padding，做成通栏 */
.rl-mcover{position:relative; margin:-20px -26px 18px; height:168px; background:var(--rl-paper-2); overflow:hidden}
.rl-mcover img{width:100%; height:100%; object-fit:cover; display:block}
.rl-mcover-k{position:absolute; left:20px; bottom:14px; font-family:var(--rl-mono); font-size:11px; color:#fff; text-shadow:0 1px 10px rgba(0,0,0,.55)}
/* 关闭键固定在卡片右上角内侧：封面会滚走，留在封面里就会跟右栏批注标题重叠。
   卡片有 overflow:hidden（圆角需要），所以按钮只能内收，不能放到边框外 */
.rl-mclose{position:absolute; right:12px; top:12px; z-index:5; width:30px; height:30px; border-radius:999px; border:1px solid var(--rl-line); background:var(--rl-card); color:var(--rl-ink-soft); cursor:pointer; display:flex; align-items:center; justify-content:center; box-shadow:0 4px 14px -4px rgba(0,0,0,.35)}
.rl-mclose:hover{color:var(--rl-ink); border-color:var(--rl-ink-faint)}
/* 右栏头部右侧留出关闭键的位置，避免文字被压 */
.rl-mannots-head{padding-right:38px}
.rl-mbody{padding:20px 26px 8px; overflow-y:auto; min-height:0}
.rl-mtitle{margin:0 0 8px; font-family:var(--rl-serif); font-weight:500; font-size:23px; line-height:1.34; color:var(--rl-ink)}
.rl-mmeta{margin:0 0 12px; font-family:var(--rl-mono); font-size:11px; color:var(--rl-ink-faint)}
.rl-mtags{display:flex; gap:6px; flex-wrap:wrap; margin-bottom:16px}
.rl-mtags span{display:inline-flex; align-items:center; height:22px; padding:0 9px; border-radius:999px; background:var(--rl-paper-2); font-size:11px; color:var(--rl-ink-soft)}
.rl-mtext{margin:0; font-family:var(--rl-serif); font-size:15px; line-height:1.85; letter-spacing:.015em; color:var(--rl-body-ink)}
.rl-mfoot{display:flex; align-items:center; gap:8px; padding:12px 26px; border-top:1px solid var(--rl-line); background:var(--rl-paper-2); flex:none}
/* v1.1 #1：弹框正文排版——mdToHtml 产出的块级元素要有呼吸感，行宽也不能太宽 */
.rl-mtext{font-family:var(--rl-serif); font-size:15.5px; line-height:1.9; letter-spacing:.012em; color:var(--rl-body-ink); max-width:34rem}
.rl-mtext p{margin:0 0 1.05em}
.rl-mtext p:last-child{margin-bottom:0}
.rl-mtext h1,.rl-mtext h2,.rl-mtext h3,.rl-mtext h4{margin:1.5em 0 .6em; font-family:var(--rl-serif); font-weight:600; line-height:1.4; color:var(--rl-ink)}
.rl-mtext h1{font-size:1.35em}
.rl-mtext h2{font-size:1.22em}
.rl-mtext h3,.rl-mtext h4{font-size:1.08em}
.rl-mtext h1:first-child,.rl-mtext h2:first-child,.rl-mtext h3:first-child{margin-top:0}
.rl-mtext ul,.rl-mtext ol{margin:0 0 1.05em; padding-left:1.35em}
.rl-mtext li{margin:0 0 .4em}
.rl-mtext li::marker{color:var(--rl-ink-faint)}
.rl-mtext blockquote{margin:0 0 1.05em; padding:.2em 0 .2em 1em; border-left:2px solid var(--rl-line); color:var(--rl-ink-soft)}
.rl-mtext img{display:block; max-width:100%; height:auto; margin:1.1em 0; border-radius:6px; background:var(--rl-paper-2)}
.rl-mtext a{color:var(--rl-signal); text-underline-offset:2px}
.rl-mtext code{font-family:var(--rl-mono); font-size:.9em; padding:.1em .35em; border-radius:4px; background:var(--rl-paper-2); color:var(--rl-ink)}
.rl-mtext pre{margin:0 0 1.05em; padding:12px 14px; overflow-x:auto; border-radius:8px; background:var(--rl-paper-2)}
.rl-mtext pre code{padding:0; background:transparent}
.rl-mtext hr{margin:1.6em 0; border:0; border-top:1px solid var(--rl-line)}
.rl-mtext strong{font-weight:600; color:var(--rl-ink)}
.rl-mtext figcaption{margin:.4em 0 1.1em; font-family:var(--rl-ui,inherit); font-size:12px; color:var(--rl-ink-faint); text-align:center}
/* v1.1 #21：弹框内左右分栏——左正文、右批注栏（Office 批注式） */
.rl-mcard--annot{width:960px}
.rl-mpanes{display:flex; min-height:0; flex:1}
.rl-mmain{flex:1 1 auto; min-width:0; overflow-y:auto; padding:20px 26px 8px}
.rl-mannots{flex:none; width:300px; overflow-y:auto; padding:18px 18px 8px; border-left:1px solid var(--rl-line); background:var(--rl-paper-3)}
.rl-mannots-head{display:flex; align-items:center; justify-content:space-between; gap:8px; margin:0 0 10px; font-family:var(--rl-mono); font-size:10.5px; letter-spacing:.04em; text-transform:uppercase; color:var(--rl-ink-faint)}
.rl-mannot{margin:0 0 10px; padding:10px 11px; border-radius:8px; background:var(--rl-card); border:1px solid var(--rl-line); cursor:pointer; transition:border-color .15s ease, box-shadow .15s ease}
.rl-mannot:hover{border-color:var(--rl-ink-faint)}
.rl-mannot.is-on{border-color:var(--rl-signal); box-shadow:0 0 0 1px var(--rl-signal) inset}
.rl-mannot.is-orphan{opacity:.7; border-style:dashed}
.rl-mannot-n{font-family:var(--rl-mono); font-size:10px; color:var(--rl-signal)}
.rl-mannot-q{margin:2px 0 0; font-size:12px; line-height:1.6; color:var(--rl-ink-soft); border-left:2px solid var(--rl-hl-edge); padding-left:7px; display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden}
.rl-mannot-note{margin:7px 0 0; font-size:12.5px; line-height:1.7; color:var(--rl-ink)}
.rl-mannot-warn{margin:6px 0 0; font-size:10.5px; color:var(--rl-signal)}
.rl-mtext mark{background:var(--rl-hl); color:inherit; padding:0 1px; border-radius:2px; scroll-margin-top:20px}
.rl-mtext mark.is-on{background:var(--rl-signal); color:var(--rl-on-signal)}
.rl-msup{font-family:var(--rl-mono); font-size:9.5px; vertical-align:super; color:var(--rl-signal); margin-left:1px}
/* v1.1 #9：应用内确认框（遮罩 + 卡片） */
.rl-scrim{position:fixed; inset:0; z-index:80; display:flex; align-items:center; justify-content:center; background:rgba(20,17,12,.34)}
.rl-modal{width:min(420px, calc(100vw - 48px)); padding:22px 24px 18px; border-radius:var(--rl-r-card); background:var(--rl-card); border:1px solid var(--rl-line); box-shadow:0 24px 60px -20px rgba(0,0,0,.55)}
.rl-modal-title{margin:0; font-family:var(--rl-serif); font-size:var(--rl-fs-xl); font-weight:600; line-height:1.35; color:var(--rl-ink)}
.rl-modal-body{margin:10px 0 0; font-size:var(--rl-fs-md); line-height:1.75; color:var(--rl-ink-soft); white-space:pre-line}
.rl-modal-actions{display:flex; justify-content:flex-end; gap:8px; margin-top:18px}
/* v1.1 #5：标注抽屉（阅读区里、正文上方，不遮挡 iframe） */
/* 回收站（软删除）：设置面板里的一段列表 */
.rl-trash{margin:8px 0 4px; padding:10px 12px; border-radius:8px; background:var(--rl-paper-3); border:1px solid var(--rl-line); max-height:280px; overflow:auto}
.rl-trash ul{list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:8px}
.rl-trash li{padding:8px 10px; border-radius:6px; background:var(--rl-card); border:1px solid var(--rl-line)}
.rl-trash-title{margin:0; font-size:var(--rl-fs-md); color:var(--rl-ink); line-height:1.5; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden}
.rl-trash-meta{margin:3px 0 0; font-family:var(--rl-mono); font-size:10.5px; color:var(--rl-ink-faint)}
.rl-trash-acts{display:flex; gap:6px; justify-content:flex-end; margin-top:6px}
.rl-trash-empty{margin:0; font-size:var(--rl-fs-sm); color:var(--rl-ink-faint); line-height:1.7}
/* v1.1 DEV-19：错位标注——纸面提示条 + 抽屉里的单独一组 */
.rl-misplace{
  flex:none; display:flex; align-items:center; gap:10px;
  margin:0 var(--pk-page-x) 0; padding:9px 12px;
  border-radius:10px; border:1px solid var(--rl-line);
  background:var(--rl-paper-3);
}
.rl-misplace-dot{flex:none; width:6px; height:6px; border-radius:999px; background:var(--rl-signal)}
.rl-misplace-text{margin:0; flex:1 1 auto; min-width:0; font-size:var(--rl-fs-sm); line-height:1.6; color:var(--rl-ink-soft)}
.rl-misplace-text b{margin-right:6px; color:var(--rl-ink); font-weight:500}
.rl-annot-group{margin-top:10px; padding-top:10px; border-top:1px dashed var(--rl-line)}
.rl-annot-group-head{display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:4px; font-size:var(--rl-fs-sm); color:var(--rl-signal)}
.rl-annot-group-note{margin:0 0 8px; font-size:var(--rl-fs-xs); line-height:1.6; color:var(--rl-ink-faint)}
.rl-annot-actions{display:flex; justify-content:flex-end; gap:6px; margin-top:6px}

.rl-annot-list{flex:none; max-height:46%; overflow:auto; padding:10px 16px 12px; border-bottom:1px solid var(--rl-line); background:var(--rl-paper-3)}
.rl-annot-list-head{display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:6px; font-size:var(--rl-fs-sm); color:var(--rl-ink-faint)}
.rl-annot-list ul{list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:8px}
.rl-annot-list li{padding:8px 10px; border-radius:var(--rl-r); background:var(--rl-card); border:1px solid var(--rl-line)}
.rl-annot-list li.is-orphan{opacity:.72; border-style:dashed}
.rl-annot-q{margin:0; font-size:var(--rl-fs-sm); line-height:1.6; color:var(--rl-ink-soft); border-left:2px solid var(--rl-hl-edge); padding-left:8px}
.rl-annot-n{margin:6px 0 0; font-size:var(--rl-fs-md); line-height:1.7; color:var(--rl-ink)}
.rl-annot-warn{margin:6px 0 0; font-size:var(--rl-fs-xs); color:var(--rl-signal)}

/* ---------- 刊头 ---------- */
.rl-head{position:relative;padding:12px var(--pk-page-x) 10px}
.rl-head::after{content:"";position:absolute;left:0;right:0;bottom:0;height:1px;background:var(--rl-line)} /* v1.1：报头线 3px 粗线 → 1px 发丝线 */
.rl-head-row{display:flex; align-items:center; justify-content:space-between; gap:16px}
/* v1.1 #18/#21：单行顶栏——粘贴口在主位，动作组靠右，整行上下居中 */
.rl-paste-inline{flex:1 1 auto; min-width:0; display:flex; align-items:center; gap:8px}
.rl-paste-inline .rl-input{flex:1 1 auto; min-width:0; height:var(--rl-ctl)}
.rl-paste-inline .rl-btn--primary{flex:none; height:var(--rl-ctl)}
.rl-brand{min-width:0}
.rl-eyebrow{
  display:flex; align-items:center; gap:var(--pk-eyebrow-gap); margin:0 0 var(--pk-title-gap); line-height:1.2;
  font-family:var(--rl-mono); font-size:var(--pk-fs-mono); font-weight:500;
  letter-spacing:var(--pk-eyebrow-track); text-transform:uppercase; color:var(--rl-ink-faint);
}
.rl-mark{width:5px; height:5px; background:var(--rl-signal); transform:rotate(45deg); flex:none}
.rl-title{
  margin:0; font-family:var(--rl-serif); font-size:var(--pk-fs-title); font-weight:600;
  line-height:var(--pk-lh-title); letter-spacing:var(--pk-ls-title); color:var(--rl-ink);
}
.rl-sub{margin:var(--pk-deck-gap) 0 0; font-size:var(--pk-fs-body); line-height:1.5; color:var(--rl-ink-faint); letter-spacing:var(--pk-ls-ui)}
.rl-stamp{
  flex:none; text-align:right; font-family:var(--rl-mono); font-size:11.5px;
  color:var(--rl-ink-faint); letter-spacing:var(--pk-ls-ui); line-height:1.6;
}
.rl-stamp b{display:block; color:var(--rl-ink-soft); font-weight:500}
.rl-stamp .rl-busy{color:var(--rl-signal)}

/* ---------- 收件口 ---------- */
/* 粘贴行不带下边线：靠间距分组，不靠线 */
.rl-paste{
  position:relative;
  display:flex; gap:var(--pk-control-gap);
  padding:0 var(--pk-page-x); min-height:56px; align-items:center;
}
.rl-paste::after{content:"";position:absolute;left:var(--pk-page-x);right:var(--pk-page-x);bottom:0;height:1px;background:var(--rl-line)}
.rl-input{
  flex:1; min-width:0; height:var(--pk-control-h); padding:0 var(--pk-control-px);
  border:1px solid var(--rl-line); border-radius:var(--pk-control-r);
  background:var(--rl-card); color:var(--rl-ink); font:inherit;
  font-size:var(--pk-control-font); outline:none;
  transition:border-color var(--pk-fast) var(--pk-ease), box-shadow var(--pk-fast) var(--pk-ease);
}
.rl-input::placeholder{color:var(--rl-ink-faint)}
.rl-input:focus{border-color:var(--rl-line); box-shadow:none}
.rl-input:disabled{background:var(--rl-paper-2); color:var(--rl-ink-faint)}

/* 按钮：一屏只有一个实心 */
.rl-btn{
  display:inline-flex; align-items:center; justify-content:center;
  height:var(--pk-control-h); padding:0 var(--pk-control-px);
  border:1px solid var(--rl-line); border-radius:var(--pk-control-r);
  background:var(--rl-card); color:var(--rl-ink-soft); font:inherit;
  font-size:var(--pk-control-font); font-weight:500; cursor:pointer; white-space:nowrap;
  transition:background var(--pk-fast) var(--pk-ease), border-color var(--pk-fast) var(--pk-ease),
             color var(--pk-fast) var(--pk-ease), transform var(--pk-fast) var(--pk-ease);
}
.rl-btn:hover{background:var(--rl-paper-3); border-color:var(--rl-line); color:var(--rl-ink)}
.rl-btn:active{transform:translateY(1px)}
.rl-btn:disabled{opacity:.45; cursor:default; transform:none}
.rl-btn--primary{
  background:var(--rl-ink); border-color:var(--rl-ink); color:var(--rl-paper);
}
.rl-btn--primary:hover{background:var(--rl-ink-soft); border-color:var(--rl-ink-soft); color:var(--rl-paper)}
.rl-btn--quiet{
  border-color:transparent; background:transparent; height:var(--pk-control-h-sm);
  font-size:var(--pk-control-font-sm); padding:0 var(--pk-control-px-sm);
  color:var(--rl-ink-faint);
}
.rl-btn--quiet:hover{background:var(--rl-paper-3); color:var(--rl-ink)}
.rl-btn--danger:hover{color:var(--rl-signal)}

.rl-hint{
  margin:0; padding:0 var(--pk-page-x) 12px; font-size:11.5px; letter-spacing:var(--pk-ls-ui);
  color:var(--rl-ink-faint); min-height:0;
}
.rl-hint--err{color:var(--rl-signal)}
.rl-hint b{font-weight:500; color:var(--rl-ink-soft)}


/* ---------- 工具条 / 筛选 / 多选 ---------- */
.rl-list{display:flex; flex-direction:column; overflow:hidden; padding:10px 12px 0 16px}
.rl-tools{display:flex; gap:4px; align-items:center; padding-bottom:8px; flex:none}
.rl-search{
  flex:1; min-width:0; height:var(--pk-control-h-sm); padding:0 var(--pk-control-px-sm);
  border:1px solid var(--rl-line); border-radius:var(--pk-control-r);
  background:var(--rl-card); color:var(--rl-ink); font:inherit;
  font-size:var(--pk-control-font-sm); outline:none;
  transition:border-color var(--pk-fast) var(--pk-ease);
}
.rl-search::placeholder{color:var(--rl-ink-faint)}
.rl-search:focus{border-color:var(--rl-line); box-shadow:none}
.rl-btn--on{background:var(--rl-paper-3); color:var(--rl-ink); border-color:var(--rl-line)}

/* v1.1 #11：视图切换（列表 / 按天），两段式控件 */
.rl-viewseg{display:inline-flex; flex:none; height:var(--rl-ctl-sm); padding:2px; gap:2px; border:1px solid var(--rl-line); border-radius:var(--rl-r-pill); background:var(--rl-card)}
.rl-viewseg-btn{height:calc(var(--rl-ctl-sm) - 6px); padding:0 9px; border:0; border-radius:var(--rl-r-pill); background:transparent; color:var(--rl-ink-faint); font-size:var(--rl-fs-sm); cursor:pointer; transition:background-color var(--rl-fast) var(--rl-ease), color var(--rl-fast) var(--rl-ease)}
.rl-viewseg-btn:hover{color:var(--rl-ink-soft)}
.rl-viewseg-btn.is-on{background:var(--rl-paper-3); color:var(--rl-ink)}
.rl-viewseg-btn:focus-visible{outline:2px solid var(--rl-signal); outline-offset:1px}
/* 顶栏里的搜索输入：窄一些，不与粘贴口争位 */
.rl-search--bar{flex:0 1 200px; min-width:120px; height:var(--rl-ctl-sm)}
/* v1.1 #11：顶栏筛选下拉 */
.rl-select{
  height:var(--rl-ctl-sm); padding:0 26px 0 10px; flex:none;
  font-size:var(--rl-fs-md); color:var(--rl-ink-soft);
  background:var(--rl-card) url("data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%2210%22 height=%2210%22 viewBox=%220 0 10 10%22><path d=%22M2 4l3 3 3-3%22 fill=%22none%22 stroke=%22%236a6153%22 stroke-width=%221.2%22 stroke-linecap=%22round%22/></svg>") no-repeat right 8px center;
  border:1px solid var(--rl-line); border-radius:var(--rl-r-pill);
  appearance:none; -webkit-appearance:none; cursor:pointer;
  transition:background-color var(--rl-fast) var(--rl-ease), border-color var(--rl-fast) var(--rl-ease);
}
.rl-select:hover{background-color:var(--rl-paper-3); border-color:var(--rl-line)}
.rl-select:focus-visible{outline:2px solid var(--rl-signal); outline-offset:2px}
.rl-chips{display:flex; gap:4px; flex-wrap:wrap; padding-bottom:8px; flex:none}
.rl-chip{
  height:22px; padding:0 9px; border:1px solid transparent; border-radius:999px;
  background:transparent; color:var(--rl-ink-faint); font:inherit; font-size:11.5px;
  cursor:pointer; transition:background var(--pk-fast) var(--pk-ease), color var(--pk-fast) var(--pk-ease);
}
.rl-chip:hover{background:var(--rl-paper-3); color:var(--rl-ink-soft)}
.rl-chip--on{background:var(--rl-paper-3); border-color:var(--rl-line); color:var(--rl-ink)}

.rl-scroll{flex:1; min-height:0; overflow-y:auto; padding-bottom:8px; scrollbar-gutter:stable}
.rl-none{margin:0; padding:24px 8px; text-align:center; font-size:11.5px; color:var(--rl-ink-faint)}

.rl-tick{
  width:16px; height:16px; flex:none; margin-top:16px; border-radius:0px;
  border:1px solid var(--rl-line); background:var(--rl-card);
  display:flex; align-items:center; justify-content:center;
  font-size:10px; color:var(--rl-paper); line-height:1;
}
.rl-tick--on{background:var(--rl-ink); border-color:var(--rl-ink); color:var(--rl-paper)}
.rl-card--checked{background:var(--rl-paper-3)}

.rl-batch{
  position:sticky; bottom:0; display:flex; align-items:center; gap:8px;
  margin-top:4px; padding:8px 2px; background:var(--rl-paper);
  border-top:1px solid var(--rl-line);
}
.rl-batch-count{flex:1; text-align:right; font-size:11.5px; color:var(--rl-ink-faint)}

.rl-hintbar{display:flex; align-items:center; justify-content:space-between; gap:12px; padding:0 var(--pk-page-x) 10px}
.rl-toggle{display:inline-flex; align-items:center; gap:4px; font-size:11.5px; color:var(--rl-ink-faint); cursor:pointer; white-space:nowrap}
.rl-toggle input{width:13px; height:13px; accent-color:var(--rl-ink); margin:0}

/* ---------- 主体 ---------- */
.rl-body{display:flex; flex:1; min-height:0; padding-right:var(--pk-page-x)}
.rl-list{
  width:var(--rl-list-w); flex:none;
  border-right:1px solid var(--rl-line);
}

.rl-card{
  position:relative; display:flex; gap:8px; padding:8px;
  border-radius:var(--pk-control-r); cursor:pointer;
  transition:background var(--pk-fast) var(--pk-ease), transform var(--pk-fast) var(--pk-ease);
}
.rl-card:hover{background:var(--rl-paper-3); transform:translateY(-1px)}
.rl-card:active{transform:translateY(0)}
.rl-card--on{background:var(--rl-paper-3)}
.rl-thumb{
  width:56px; height:56px; flex:none; border-radius:var(--pk-control-r);
  object-fit:cover; background:var(--rl-paper-2); display:block;
}
.rl-thumb--empty{
  display:flex; align-items:center; justify-content:center;
  color:var(--rl-ink-faint); font-size:16px;
}
.rl-card-main{min-width:0; flex:1; padding-top:2px}
.rl-card-title{
  margin:0 0 5px; font-size:13px; line-height:1.45; font-weight:500;
  color:var(--rl-ink); display:-webkit-box; -webkit-line-clamp:2;
  -webkit-box-orient:vertical; overflow:hidden;
}
.rl-card-meta{
  margin:0; display:flex; align-items:center; gap:8px; flex-wrap:wrap;
  font-size:11.5px; color:var(--rl-ink-faint); letter-spacing:var(--pk-ls-ui);
}
.rl-badge{
  border:1px solid var(--rl-line); border-radius:999px; padding:0 7px;
  font-size:10px; line-height:16px; color:var(--rl-ink-faint);
}
.rl-badge--signal{border-color:var(--rl-signal); color:var(--rl-signal)}
.rl-badge--ok{border-color:color-mix(in srgb, var(--rl-ink-faint) 40%, transparent); color:var(--rl-ink-faint)}

/* ---------- 阅读区 ---------- */
.rl-read{flex:1; min-width:0; display:flex; flex-direction:column; background:var(--rl-paper-2)}

/* ---------- 全文编辑器（覆盖层） ---------- */
.rl-doc{position:fixed; inset:0; z-index:60; display:flex; flex-direction:column; background:var(--rl-paper)}
.rl-doc-head{position:relative; display:flex; align-items:center; gap:var(--pk-toolbar-gap); height:56px; padding:0 var(--pk-page-x) 0 calc(var(--pk-page-x) + 56px); border-bottom:1px solid var(--rl-line); flex:none}
.rl-doc-title{position:absolute; left:50%; top:50%; transform:translate(-50%,-50%); max-width:42vw; font-size:13px; color:var(--rl-ink); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; text-align:center; pointer-events:none}
.rl-doc-count{font-family:var(--rl-mono); font-size:11.5px; color:var(--rl-ink-faint); white-space:nowrap}
.rl-doc-actions{margin-left:auto; display:flex; align-items:center; gap:var(--pk-control-gap)}
.rl-doc-body{flex:1; min-height:0; overflow:auto; padding:28px var(--pk-page-x) 64px}
.rl-doc-sheet{
  max-width:var(--rl-measure); margin:0 auto; outline:none;
  font-size:var(--rl-fs-read); line-height:var(--rl-lh-read); letter-spacing:var(--rl-ls-read);
  color:var(--rl-body-ink);
}
.rl-doc-sheet p{margin:0 0 .92em}
.rl-doc-sheet h1,.rl-doc-sheet h2,.rl-doc-sheet h3{font-family:var(--rl-serif); margin:1.4em 0 .6em; line-height:1.3}
.rl-doc-sheet h1{font-size:24px}
.rl-doc-sheet h2{font-size:20px}
.rl-doc-sheet h3{font-size:17px}
.rl-doc-sheet blockquote{margin:1em 0; padding-left:14px; border-left:3px solid var(--rl-rule); color:var(--rl-ink-soft)}
.rl-doc-sheet ul,.rl-doc-sheet ol{margin:0 0 1em 1.2em; padding:0}
.rl-doc-sheet li{margin:.2em 0}
.rl-doc-sheet pre{margin:1em 0; padding:12px 14px; background:var(--rl-paper-2); border-radius:var(--pk-r-sm); overflow:auto}
.rl-doc-sheet code{font-family:var(--rl-mono); font-size:13px}
.rl-doc-sheet img{max-width:100%; height:auto; display:block; margin:18px auto; border-radius:6px}
.rl-doc-sheet figure{position:relative}
.rl-img-del{position:absolute; top:10px; right:10px; display:none; height:28px; padding:0 10px; border:1px solid var(--rl-line); border-radius:var(--pk-r-sm); background:var(--rl-paper); color:var(--rl-ink-soft); font:inherit; font-size:11.5px; cursor:pointer}
.rl-doc-sheet figure:hover .rl-img-del{display:inline-flex; align-items:center}
.rl-img-del:hover{color:var(--rl-signal); border-color:var(--rl-signal)}
.rl-doc-sheet figure{margin:18px 0}
.rl-doc-sheet hr{border:0; border-top:1px solid var(--rl-line); margin:24px 0}
.rl-doc-sheet a{color:var(--rl-signal)}
.rl-read-head{
  display:flex; align-items:center; gap:var(--pk-toolbar-gap);
  height:44px; padding:0 var(--pk-page-x); flex:none;
}
.rl-read-title{
  flex:1; min-width:0; font-size:11.5px; color:var(--rl-ink-faint);
  overflow:hidden; text-overflow:ellipsis; white-space:nowrap; letter-spacing:var(--pk-ls-ui);
}
.rl-stage{flex:1; min-height:0; padding:12px var(--pk-page-x) var(--pk-space-4)}
.rl-frame{
  width:100%; height:100%; border:0; border-radius:var(--pk-control-r);
  background:var(--rl-card); display:block;
  box-shadow:0 0 0 1px var(--rl-line), 0 1px 2px rgba(27,24,19,.04);
}

/* ---------- 标签条 ---------- */
.rl-tagbar{
  display:flex; align-items:center; gap:4px; flex-wrap:wrap; flex:none;
  padding:0 var(--pk-page-x) 8px;
  background:transparent;
}
.rl-tagchip{
  display:inline-flex; align-items:center; gap:4px; height:22px; padding:0 8px;
  border-radius:999px; background:var(--rl-card); border:1px solid var(--rl-line);
  font-size:11.5px; color:var(--rl-ink-soft); letter-spacing:var(--pk-ls-ui);
}
.rl-tagchip button{
  border:0; background:transparent; color:var(--rl-ink-faint); cursor:pointer;
  display:inline-flex; align-items:center; font-size:13px; line-height:1; padding:0 0 0 1px;
}
.rl-tagchip button:hover{color:var(--rl-signal)}
.rl-tagempty{font-size:11.5px; color:var(--rl-ink-faint)}
.rl-tagadd{
  height:22px; padding:0 8px; border:1px dashed var(--rl-line); border-radius:999px;
  background:transparent; color:var(--rl-ink-faint); font:inherit; font-size:11.5px; cursor:pointer;
}
.rl-tagadd:hover{border-color:var(--rl-ink-faint); color:var(--rl-ink-soft)}
.rl-taginput{
  height:22px; width:108px; padding:0 8px; border:1px solid var(--rl-line);
  border-radius:999px; background:var(--rl-card); color:var(--rl-ink);
  font:inherit; font-size:11.5px; outline:none;
}
.rl-taginput:focus{border-color:var(--rl-line)}


/* ---------- 设置 ---------- */
.rl-gear{
  display:inline-flex; align-items:center; justify-content:center;
  width:26px; height:26px; padding:0; border-radius:999px;
  border:1px solid var(--rl-line); background:var(--rl-card); color:var(--rl-ink-faint);
  cursor:pointer; transition:background var(--pk-fast) var(--pk-ease), color var(--pk-fast) var(--pk-ease);
}
.rl-gear:hover{background:var(--rl-paper-3); color:var(--rl-ink)}
.rl-gear.is-on{background:var(--rl-paper-3); color:var(--rl-ink); border-color:var(--rl-ink-faint)}
.rl-settings{
  position:absolute; top:calc(100% + 8px); right:0; z-index:6; width:390px;
  background:var(--rl-card); border:1px solid var(--rl-line); border-radius:var(--pk-control-r);
  box-shadow:0 12px 28px -12px rgba(0,0,0,.45); padding:12px 12px; text-align:left;
  display:flex; flex-direction:column; gap:8px;
}
.rl-set-row{display:flex; align-items:center; gap:8px; font-size:11.5px}
.rl-set-toggle{cursor:pointer; gap:8px}
.rl-set-toggle input{width:14px; height:14px; margin:0; accent-color:var(--rl-ink)}
.rl-set-toggle em{margin-left:auto; font-style:normal; font-size:10px; color:var(--rl-ink-faint)}
.rl-set-k{flex:none; width:56px; color:var(--rl-ink-faint)}
.rl-set-v{flex:1; min-width:0; font-family:var(--rl-mono); font-size:10px; color:var(--rl-ink-soft);
  overflow:hidden; text-overflow:ellipsis; white-space:nowrap}
.rl-set-edit{display:flex; gap:4px; align-items:center}
.rl-set-input{flex:1; height:28px; font-family:var(--rl-mono); font-size:11.5px}
.rl-set-foot{margin:0; font-size:10px; color:var(--rl-ink-faint); line-height:1.5}

/* ---------- 阅读区操作菜单 ---------- */
.rl-menu{position:relative; flex:none}
.rl-menu-btn{width:30px; padding:0; font-size:14px; line-height:1}
.rl-menu-pop{
  position:absolute; top:calc(100% + 6px); right:0; z-index:5; min-width:132px;
  display:flex; flex-direction:column; padding:4px;
  background:var(--rl-card); border:1px solid var(--rl-line); border-radius:var(--pk-control-r);
  box-shadow:0 10px 24px -12px rgba(0,0,0,.45);
}
.rl-menu-pop button{
  text-align:left; padding:8px 8px; border:0; border-radius:8px; background:transparent;
  color:var(--rl-ink-soft); font:inherit; font-size:11.5px; cursor:pointer;
}
.rl-menu-pop button:hover{background:var(--rl-paper-3); color:var(--rl-ink)}
.rl-menu-pop button.danger:hover{color:var(--rl-signal)}
.rl-menu-pop button:disabled{opacity:.45; cursor:default}

/* ---------- 错误行 ---------- */
.rl-error{
  display:flex; align-items:center; gap:8px; margin:0 var(--pk-page-x) 8px; padding:8px 8px;
  border-radius:var(--pk-control-r); background:var(--rl-paper-2);
  font-size:11.5px; color:var(--rl-ink-soft);
}
.rl-error::before{content:""; width:5px; height:5px; border-radius:50%; background:var(--rl-signal); flex:none}

/* ---------- 任务指示器 ---------- */
.rl-root{position:relative}
.rl-headright{display:flex; align-items:center; gap:10px; flex:1 1 auto; min-width:0; position:relative}
.rl-jobs{
  display:inline-flex; align-items:center; gap:4px; height:26px; padding:0 9px;
  border:1px solid var(--rl-line); border-radius:999px; background:var(--rl-card);
  color:var(--rl-ink-soft); font:inherit; font-size:11.5px; cursor:pointer;
  transition:background var(--pk-fast) var(--pk-ease);
}
.rl-jobs:hover{background:var(--rl-paper-3)}
.rl-jobs[aria-expanded=true]{background:var(--rl-paper-3); border-color:var(--rl-ink-faint)}
.rl-jobs--run{color:var(--rl-signal); border-color:color-mix(in srgb, var(--rl-signal) 45%, transparent)}
.rl-spin{animation:rl-spin 2.4s linear infinite}
@keyframes rl-spin{to{transform:rotate(360deg)}}
.rl-ok{font-size:11.5px}
.rl-jobpop{
  position:absolute; top:calc(100% + 8px); right:0; z-index:6; width:306px;
  background:var(--rl-card); border:1px solid var(--rl-line); border-radius:var(--pk-control-r);
  box-shadow:0 12px 28px -12px rgba(0,0,0,.45); padding:12px 12px; text-align:left;
}
.rl-jp-title{margin:0 0 8px; font-size:11.5px; color:var(--rl-ink-faint)}
.rl-jp-empty{margin:6px 0; font-size:11.5px; color:var(--rl-ink-faint)}
.rl-jobpop ul{list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:8px}
.rl-jobpop li{display:flex; gap:8px; align-items:flex-start}
.rl-jobpop li.is-done{opacity:.55}
.rl-jobpop b{display:block; font-size:11.5px; font-weight:500; color:var(--rl-ink); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:236px}
.rl-jobpop li span{font-size:11.5px; color:var(--rl-ink-faint)}
.rl-jobpop i{width:10px; height:10px; margin-top:4px; flex:none; border-radius:50%; border:1.5px solid var(--rl-line)}
.rl-jobpop i.spin{border-top-color:var(--rl-signal); animation:rl-spin .9s linear infinite}
.rl-jobpop i.ok{border-color:var(--rl-signal); background:var(--rl-signal)}
.rl-jobpop i.wait{background:var(--rl-paper-3)}
.rl-jp-foot{margin:10px 0 0; padding-top:8px; border-top:1px solid var(--rl-line); font-size:11.5px; color:var(--rl-ink-faint)}

/* ---------- 完成提示 ---------- */
.rl-toast{
  position:absolute; right:20px; bottom:18px; z-index:7; max-width:min(420px, 70%);
  display:flex; flex-direction:column; gap:2px; padding:8px 12px;
  background:var(--rl-ink); color:var(--rl-paper); border-radius:8px;
  box-shadow:0 14px 30px -14px rgba(0,0,0,.6);
  animation:rl-rise .22s var(--pk-ease);
}
@keyframes rl-rise{from{opacity:0; transform:translateY(8px)} to{opacity:1; transform:none}}
.rl-toast span{font-size:11.5px; opacity:.7}
.rl-toast b{font-size:11.5px; font-weight:500; white-space:nowrap; overflow:hidden; text-overflow:ellipsis}

/* ---------- 行内选择 ---------- */
/* 选择模式：对勾从左侧滑入，方块整体右移让位 */
.rl-card{padding-left:8px; transition:padding-left .18s var(--pk-ease), background var(--pk-fast) var(--pk-ease)}
.rl-list--sel .rl-card{padding-left:24px}
.rl-pick{
  position:absolute; left:10px; top:50%;
  display:flex; align-items:center;
  opacity:0; transform:translateY(-50%) translateX(-8px);
  pointer-events:none;
  transition:opacity .16s var(--pk-ease), transform .18s var(--pk-ease);
}
.rl-list--sel .rl-pick{opacity:1; transform:translateY(-50%) translateX(0); pointer-events:auto}
.rl-pick input{width:14px; height:14px; margin:0; accent-color:var(--rl-ink); cursor:pointer}
@media (prefers-reduced-motion: reduce){
  .rl-card, .rl-pick{transition:none}
}
.rl-selbar{display:flex; align-items:center; gap:4px; padding:0 2px 8px; flex:none}
.rl-selall{display:inline-flex; align-items:center; gap:4px; font-size:11.5px; color:var(--rl-ink-soft); cursor:pointer; white-space:nowrap}
.rl-selall input{width:14px; height:14px; margin:0; accent-color:var(--rl-ink)}
.rl-selall b{color:var(--rl-ink); font-weight:500}
.rl-grow{flex:1}
.rl-x{border:0; background:transparent; color:var(--rl-ink-faint); cursor:pointer; font:inherit; font-size:13px; line-height:1; padding:0 0 0 8px; display:inline-flex; align-items:center}
.rl-x:hover{color:var(--rl-ink)}

/* ---------- 编辑器 ---------- */
.rl-editor{flex:1; min-height:0; display:flex; flex-direction:column; background:var(--rl-paper-2)}
.rl-ed-head{padding:8px 16px; border-bottom:1px solid var(--rl-line); flex:none}
.rl-ed-hint{margin:0; font-size:11.5px; color:var(--rl-ink-faint); letter-spacing:var(--pk-ls-ui)}
.rl-ed-title{
  margin:12px 16px 4px; height:38px; padding:0 12px; flex:none;
  border:1px solid var(--rl-line); border-radius:var(--pk-control-r);
  background:var(--rl-card); color:var(--rl-ink);
  font-family:var(--rl-serif); font-size:22px; outline:none;
}
.rl-ed-title:focus{border-color:var(--rl-line)}
.rl-ed-body{flex:1; min-height:0; overflow-y:auto; padding:8px 16px 16px}
.rl-ed-block{
  margin-bottom:8px; padding:8px; border-radius:var(--pk-control-r);
  background:var(--rl-card); border:1px solid var(--rl-line);
}
.rl-ed-block-head{display:flex; align-items:center; gap:8px; margin-bottom:4px}
.rl-ed-type{
  height:22px; padding:0 6px; border:1px solid var(--rl-line); border-radius:8px;
  background:var(--rl-paper-3); color:var(--rl-ink-soft); font:inherit; font-size:11.5px; cursor:pointer;
}
.rl-ed-actions{margin-left:auto; display:flex; gap:2px}
.rl-ed-text{
  width:100%; padding:4px 8px; border:1px solid transparent; border-radius:8px;
  background:transparent; color:var(--rl-ink-soft); font:inherit;
  font-family:var(--rl-serif); font-size:13px; line-height:1.7; resize:vertical; outline:none;
}
.rl-ed-text:hover{background:var(--rl-paper-3)}
.rl-ed-text:focus{background:var(--rl-card); border-color:var(--rl-line)}
.rl-ed-img{
  display:flex; align-items:center; gap:8px; margin-bottom:8px; padding:8px;
  border-radius:var(--pk-control-r); background:var(--rl-card); border:1px solid var(--rl-line);
}
.rl-ed-img img{
  width:72px; height:72px; flex:none; object-fit:cover; border-radius:8px; background:var(--rl-paper-2);
}
.rl-ed-img-name{flex:1; min-width:0; font-family:var(--rl-mono); font-size:10px; color:var(--rl-ink-faint); overflow:hidden; text-overflow:ellipsis}
.rl-ed-foot{
  display:flex; align-items:center; gap:8px; flex:none;
  padding:8px 16px; border-top:1px solid var(--rl-line); background:var(--rl-paper-2);
}
.rl-ed-grow{flex:1}

/* ---------- 空态：一句话 + 一个出口 ---------- */
.rl-empty{
  flex:1; display:flex; flex-direction:column; align-items:center; justify-content:center;
  gap:4px; padding:24px; text-align:center;
}
.rl-empty-title{margin:0; font-family:var(--rl-serif); font-size:22px; color:var(--rl-ink); letter-spacing:var(--pk-ls-title)}
.rl-empty-note{margin:0; font-size:13px; line-height:1.7; color:var(--rl-ink-faint); max-width:30ch}
.rl-empty .rl-btn{margin-top:8px}

@media (max-width:820px){
  /* 窄屏的批量条：计数让位给按钮本身（按钮文案里已经带数字） */
  .rl-batch{gap:4px}
  .rl-batch-count{display:none}
  .rl-batch .rl-btn{padding:0 8px; font-size:11.5px}
  .rl-batch .rl-btn--quiet{padding:0 6px}
}
@media (max-width:900px){
  .rl-list{width:min(264px, 32vw)}
  .rl-head{padding:var(--pk-page-top) 22px var(--pk-head-pad-bottom)}
  .rl-paste{padding:12px 24px}
  .rl-hint{padding:0 22px 10px}
}
@media (max-width:760px){
  .rl-title{font-size:var(--pk-fs-title-sm)}
}
@media (max-width:520px){
  .rl-title{font-size:var(--pk-fs-title-xs)}
}
@media (max-width:720px){
  .rl-body{flex-direction:column}
  .rl-list{width:auto; max-height:42%; border-right:0; border-bottom:1px solid var(--rl-line)}
  .rl-head-row{gap:16px}
  .rl-stamp{display:none}
}
@media (prefers-reduced-motion: reduce){
  .rl-root *{transition:none!important; animation:none!important}
  .rl-card:hover{transform:none}
}
`;

    let styleEl = null;
    function mountCss() {
      if (styleEl) return;
      styleEl = document.createElement('style');
      styleEl.id = 'readlater-panel-css';
      styleEl.textContent = CSS;
      document.head.appendChild(styleEl);
    }
    function unmountCss() {
      try {
        styleEl?.remove();
      } catch {
        /* 已卸载 */
      }
      styleEl = null;
    }

    /* ---------- 图标 ---------- */

    function CloseIcon({ size = 12 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', 'aria-hidden': true,
      },
        h('path', { d: 'M4 4l8 8' }),
        h('path', { d: 'M12 4l-8 8' }));
    }

    function CheckIcon({ size = 12 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      }, h('path', { d: 'M3.5 8.5 6.5 11.5 12.5 4.5' }));
    }

    /* ---------- 数据 ---------- */

    const bytes = (n) => {
      const v = Number(n) || 0;
      if (v < 1024) return v + ' B';
      if (v < 1024 * 1024) return Math.round(v / 1024) + ' KB';
      return (v / 1024 / 1024).toFixed(1) + ' MB';
    };

    const when = (iso) => {
      if (!iso) return '';
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      const diff = (Date.now() - d.getTime()) / 86400000;
      if (diff < 1) return '今天';
      if (diff < 2) return '昨天';
      if (diff < 30) return `${Math.floor(diff)} 天前`;
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };

    const isDirty = (it) =>
      !!(it.projectedAt && it.contentHash && it.projectedHash && it.contentHash !== it.projectedHash);

    /**
     * 列表的搜索与筛选。抽成纯函数是为了能单测——
     * 这段逻辑藏在渲染里的话，只能靠肉眼点。
     */
    function filterItems(items, q, filter) {
      const needle = String(q || '').trim().toLowerCase();
      return (items || []).filter((it) => {
        if (filter === 'unread' && it.status !== 'unread') return false;
        if (filter === 'synced' && !it.projectedAt) return false;
        if (filter === 'dirty' && !isDirty(it)) return false;
        if (!needle) return true;
        const hay = [it.title, it.author, it.siteName, it.snippet, (it.tags || []).join(' ')]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return hay.includes(needle);
      });
    }

    async function api(p, init) {
      const r = await fetch(API + p, init);
      const body = await r.json().catch(() => ({ ok: false, error: '返回不是 JSON' }));
      if (!r.ok || body.ok === false) throw new Error(body.error || `HTTP ${r.status}`);
      return body;
    }

    /* 预览/测试用：在这之前由 test/panel.mjs 注入 var SEED_ANNOT；运行时不定义 */
    /* ---------- 组件 ---------- */

    /**
     * v1.1 #9：应用内确认框——替换 window.confirm（系统框样式不统一，也写不进「丢什么」）。
     * 用法：const [ask, confirmNode] = useConfirm(); if (!(await ask({title, body}))) return;
     * 再把 confirmNode 渲染进树一次。Esc / 点遮罩 = 取消。
     */
    function useConfirm() {
      // 预览用：test/panel.mjs 注入 globalThis.SEED_CONFIRM（运行时为 undefined）。
      // 之前垫片靠「第一个 init===null 的 useState」猜这里，结果猜到了 active，确认框预览一直是空的。
      const [state, setState] = useState(globalThis.SEED_CONFIRM || null);
      const ask = useCallback((opts) => new Promise((resolve) => setState({ ...opts, resolve })), []);
      const settle = (ok) => {
        setState((cur) => { if (cur) cur.resolve(ok); return null; });
      };
      useEffect(() => {
        if (!state) return;
        const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); settle(false); } };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
      }, [state]);
      const node = state
        ? h('div', { className: 'rl-scrim', onClick: () => settle(false) },
            h('div', {
              className: 'rl-modal',
              role: 'dialog',
              'aria-modal': 'true',
              'aria-label': state.title,
              onClick: (e) => e.stopPropagation(),
            },
              h('h2', { className: 'rl-modal-title' }, state.title),
              state.body ? h('p', { className: 'rl-modal-body' }, state.body) : null,
              h('div', { className: 'rl-modal-actions' },
                h('button', { className: 'rl-btn rl-btn--sm', onClick: () => settle(false) }, state.cancelText || '取消'),
                h('button', {
                  className: 'rl-btn rl-btn--sm ' + (state.danger ? 'rl-btn--danger' : 'rl-btn--primary'),
                  onClick: () => settle(true),
                }, state.okText || '确定'),
              ),
            ),
          )
        : null;
      return [ask, node];
    }

    /** v1.1 #8：无封面时的平台字形——四个站点要能一眼分开（列表不另标平台名）。 */
    // 每个平台一个可区分的字形。web 原来也用 ◍，和小红书分不开；vault 缺字形会落到默认 ◍ 上，
    // 库里 5 条 vault + 1 条 web 会看着像小红书 —— DEV-14 收的就是这个
    const PLATFORM_GLYPH = { xhs: "◍", wechat: "▤", douyin: "♪", zhihu: "知", web: "⊕", vault: "❑" };
    function platformGlyph(item) {
      if (!item) return "◍";
      if (item.layout === "video") return "♪";
      // platform 字段优先；否则从 slug 前缀或 platformLabel 推断（老数据可能没有 platform）
      if (item.platform && PLATFORM_GLYPH[item.platform]) return PLATFORM_GLYPH[item.platform];
      const bySlug = String(item.slug || "").split("-")[0];
      if (PLATFORM_GLYPH[bySlug]) return PLATFORM_GLYPH[bySlug];
      const label = String(item.platformLabel || "");
      if (/公众号|微信/.test(label)) return PLATFORM_GLYPH.wechat;
      if (/知乎/.test(label)) return PLATFORM_GLYPH.zhihu;
      if (/抖音/.test(label)) return PLATFORM_GLYPH.douyin;
      if (/vault|笔记/i.test(label)) return PLATFORM_GLYPH.vault;
      if (/网页|web/i.test(label)) return PLATFORM_GLYPH.web;
      return PLATFORM_GLYPH.xhs;
    }
    /** v1.1 #28：画廊格子。没封面就用平台字形占位（库里 38% 条目无图）。 */
    function Tile({ item, onOpen, selMode, checked, onToggle }) {
      const activate = () => (selMode ? onToggle(item.slug) : onOpen(item));
      return h(
        // 用 div[role=button] 而不是 <button>：选择模式下要在里面嵌勾选框，
        // 交互元素嵌在 button 里是无效 HTML，点击行为会互相吃掉
        'div',
        {
          className: 'rl-tile' + (checked ? ' rl-tile--checked' : '') + (selMode ? ' rl-tile--sel' : ''),
          'data-slug': item.slug,
          role: 'button',
          tabIndex: 0,
          'aria-pressed': selMode ? !!checked : undefined,
          onClick: activate,
          onKeyDown: (e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); }
          },
          'aria-label': (item.title || '无标题') + (item.author ? ' · ' + item.author : ''),
        },
        h(
          'div',
          { className: 'rl-tile-cover' },
          item.thumb
            ? h('img', { src: `${API}/asset/${item.slug}/${item.thumb}`, alt: '', loading: 'lazy' })
            : h('div', { className: 'rl-tile-ph' }, platformGlyph(item)),
          // 选择模式：勾选框浮在封面左上。
          // 只用 onChange 触发一次 toggle——之前 span.onClick 和 input.onChange 各调一次，
          // 两次互相抵消，表现就是「点不上 / 点掉后无法取消」
          selMode
            ? h(
                'label',
                {
                  className: 'rl-tile-pick',
                  onClick: (e) => e.stopPropagation(),
                },
                h('input', {
                  type: 'checkbox',
                  checked: !!checked,
                  'aria-label': '选择 ' + (item.title || ''),
                  onChange: () => onToggle(item.slug),
                }),
              )
            : null,
        ),
        h('p', { className: 'rl-tile-title' }, item.title || '(无标题)'),
        h(
          'p',
          { className: 'rl-tile-meta' },
          h('span', null, when(item.saved)),
          item.author ? h('span', null, item.author) : null,
          item.layout === 'video' ? h('span', { className: 'rl-tile-badge' }, '视频') : null,
          item.projectedAt ? h('span', { className: 'rl-tile-badge' }, '已同步') : null,
        ),
      );
    }

    /**
     * v1.1 #28：卡片弹框。
     * 动效用 FLIP：先量到被点格子的矩形，再算起始 transform，然后过渡到自然位置。
     * 关闭时反向缩回原格子；原格子已滚出视口就退化成居中淡出（不做位置猜测）。
     * 可达性：Esc 关闭、Tab 焦点圈在弹框内、关闭后焦点回到原格子。
     */
    /**
     * v1.1 #21：把正文按批注引文切段，供弹框左侧就地高亮。
     * 用引文直接搜（不做偏移换算）——标注锚在渲染页纯文本，正文来源可能是 body.html/Markdown，
     * 两套坐标不通；引文搜不到就跳过，交给右侧批注栏显示（不猜位置）。
     */
    function annotSegments(text, annots) {
      const src = String(text || '');
      if (!src) return [];
      const hits = [];
      (annots || []).forEach((a) => {
        if (!a || a.orphaned || !a.quote) return;
        const at = src.indexOf(a.quote);
        if (at < 0) return;
        hits.push({ a, start: at, end: at + a.quote.length });
      });
      hits.sort((x, y) => x.start - y.start);
      const kept = [];
      for (const h of hits) {
        const prev = kept[kept.length - 1];
        if (prev && h.start < prev.end) continue; // 重叠跳过，不叠嵌套高亮
        kept.push(h);
      }
      // 编号只给有批注的，按正文顺序
      let n = 0;
      const num = new Map();
      kept.forEach((h) => { if (String(h.a.note || '').trim()) num.set(h.a.id, ++n); });
      const out = [];
      let cur = 0;
      kept.forEach((h) => {
        if (h.start > cur) out.push({ text: src.slice(cur, h.start) });
        out.push({ text: src.slice(h.start, h.end), ann: h.a, num: num.get(h.a.id) || 0 });
        cur = h.end;
      });
      if (cur < src.length) out.push({ text: src.slice(cur) });
      return out;
    }

    function CardModal({ item, originRect, onClose, onRead, onEdit, onProject, busy, syncing }) {
      const cardRef = useRef(null);
      const closeRef = useRef(null);
      const [closing, setClosing] = useState(false);
      // v1.1 #21：正文与批注。批注用引文在正文里就地切分高亮（Office 批注栏式）
      // 直接拿服务端渲染好（已注入高亮）的 HTML——不要在弹框里拼 Markdown
      const [bodyHtml, setBodyHtml] = useState(globalThis.SEED_MODAL_HTML || '');
      // 预览用：test/panel.mjs 注入 globalThis.SEED_MODAL_ANNOTS（运行时为 undefined）
      const [annots, setAnnots] = useState(globalThis.SEED_MODAL_ANNOTS || []);
      const [activeAnnot, setActiveAnnot] = useState(null);
      const markRefs = useRef({});
      const bodyRef = useRef(null);

      // 拉正文（Markdown 纯文本）与该条的标注
      useEffect(() => {
        let alive = true;
        (async () => {
          try {
            const doc = await api('/doc?slug=' + encodeURIComponent(item.slug));
            if (alive) setBodyHtml(String(doc.htmlAnnotated || doc.html || ''));
          } catch { /* 取不到正文就退回摘要 */ }
          try {
            const r = await api('/annotations/' + encodeURIComponent(item.slug));
            if (alive) setAnnots(r.items || []);
          } catch { /* 没标注不影响阅读 */ }
        })();
        return () => { alive = false; };
      }, [item.slug]);

      // 点批注 → 滚到对应高亮并闪一下；点高亮 → 选中对应批注
      const focusAnnot = useCallback((ann) => {
        setActiveAnnot(ann.id);
        // 高亮来自 dangerouslySetInnerHTML，不能挂 React ref，按 data-annot 查
        const root = bodyRef.current;
        const el = root ? root.querySelector('[data-annot="' + ann.id + '"]') : null;
        if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }, []);

      // 正文里的高亮是服务端注入的原始 DOM：用委托监听点击，点高亮联动右侧批注
      useEffect(() => {
        const root = bodyRef.current;
        if (!root) return;
        const onClick = (e) => {
          const mark = e.target && e.target.closest ? e.target.closest('mark[data-annot]') : null;
          if (!mark) return;
          const id = mark.getAttribute('data-annot');
          const ann = annots.find((a) => String(a.id) === String(id));
          if (ann) focusAnnot(ann);
        };
        root.addEventListener('click', onClick);
        return () => root.removeEventListener('click', onClick);
      }, [annots, focusAnnot]);

      // 选中态同步到 DOM（不能靠 React 改 className）
      useEffect(() => {
        const root = bodyRef.current;
        if (!root) return;
        root.querySelectorAll('mark[data-annot]').forEach((el) => {
          el.classList.toggle('is-on', String(el.getAttribute('data-annot')) === String(activeAnnot));
        });
      }, [activeAnnot, bodyHtml]);

      const requestClose = useCallback(() => {
        if (closing) return;
        setClosing(true);
        const el = cardRef.current;
        const card = originRect && el ? el.getBoundingClientRect() : null;
        const done = () => onClose();
        if (!card || !originRect) {
          // 没有原点（格子已不在视口）：直接交给 CSS 淡出
          setTimeout(done, 180);
          return;
        }
        el.style.transition = 'transform .42s cubic-bezier(.2,.8,.2,1), opacity .42s ease';
        el.style.transformOrigin = 'top left';
        const sx = originRect.width / card.width;
        const sy = originRect.height / card.height;
        const dx = originRect.left - card.left;
        const dy = originRect.top - card.top;
        el.style.transform = `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
        el.style.opacity = '0';
        setTimeout(done, 430);
      }, [closing, originRect, onClose]);

      // 入场：从原格子放大到自然位置（640ms，封面 +80ms、正文 +180ms 错峰）
      useEffect(() => {
        const el = cardRef.current;
        if (!el || !originRect) return;
        const card = el.getBoundingClientRect();
        const sx = originRect.width / card.width;
        const sy = originRect.height / card.height;
        const dx = originRect.left - card.left;
        const dy = originRect.top - card.top;
        el.style.transition = 'none';
        el.style.transformOrigin = 'top left';
        el.style.transform = `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
        el.style.opacity = '0';
        const id = requestAnimationFrame(() => {
          el.style.transition = 'transform .64s cubic-bezier(.2,.8,.2,1), opacity .64s ease';
          el.style.transform = 'translate(0,0) scale(1,1)';
          el.style.opacity = '1';
        });
        return () => cancelAnimationFrame(id);
      }, [originRect]);

      // 焦点：进来落在关闭键，Tab 圈在弹框里
      useEffect(() => {
        if (closeRef.current) closeRef.current.focus();
        const onKey = (e) => {
          if (e.key === 'Escape') { e.preventDefault(); requestClose(); return; }
          if (e.key !== 'Tab') return;
          const root = cardRef.current;
          if (!root) return;
          const focusables = root.querySelectorAll('button, [href], input, textarea, [tabindex]:not([tabindex="-1"])');
          if (!focusables.length) return;
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
      }, [requestClose]);

      const tags = (item.tags || []).slice(0, 6);
      return h(
        'div',
        { className: 'rl-modal-wrap' },
        h('div', { className: 'rl-modal-scrim', onClick: requestClose }),
        h(
          'div',
          {
            className: 'rl-mcard' + (annots.length ? ' rl-mcard--annot' : ''),
            ref: cardRef,
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': item.title || '收藏详情',
            onClick: (e) => e.stopPropagation(),
          },
          // 关闭键留在卡片上（固定），封面移进左栏滚动区——否则往下读时图一直钉在顶部占地方
          h('button', { className: 'rl-mclose', ref: closeRef, onClick: requestClose, 'aria-label': '关闭' }, h(CloseIcon)),
          h(
            'div',
            { className: 'rl-mpanes' },
            h(
              'div',
              { className: 'rl-mmain' },
              // 封面随正文一起滚走：往下读长文时不再长期占掉 168px
              item.thumb
                ? h(
                    'div',
                    { className: 'rl-mcover' },
                    h('img', { src: `${API}/asset/${item.slug}/${item.thumb}`, alt: '' }),
                    h('span', { className: 'rl-mcover-k' }, item.platformLabel || '链接'),
                  )
                : null,
              h('h2', { className: 'rl-mtitle' }, item.title || '(无标题)'),
              h(
                'p',
                { className: 'rl-mmeta' },
                [when(item.saved), item.author, item.siteName, bytes(item.mediaBytes)].filter(Boolean).join(' · '),
              ),
              tags.length ? h('div', { className: 'rl-mtags' }, tags.map((t) => h('span', { key: t }, '#' + t))) : null,
              // 正文：服务端已把高亮注入进 HTML，这里只负责挂事件与排版
              bodyHtml
                ? h('div', {
                    className: 'rl-mtext',
                    // eslint-disable-next-line react/no-danger
                    dangerouslySetInnerHTML: { __html: bodyHtml },
                    ref: bodyRef,
                  })
                : h('div', { className: 'rl-mtext' },
                    h('p', null, item.snippet || '（还没有正文摘要）')),
            ),
            // 右侧批注栏（Office 批注式）：点一条滚到左侧对应高亮
            annots.length
              ? h(
                  'div',
                  { className: 'rl-mannots', role: 'region', 'aria-label': '本条批注' },
                  h(
                    'div',
                    { className: 'rl-mannots-head' },
                    h('span', null, annots.length + ' 条标注'),
                    h('span', null, annots.filter((a) => String(a.note || '').trim()).length + ' 条批注'),
                  ),
                  annots.map((a) =>
                    h(
                      'div',
                      {
                        key: a.id,
                        className: 'rl-mannot' + (activeAnnot === a.id ? ' is-on' : '') + (a.orphaned ? ' is-orphan' : ''),
                        onClick: () => focusAnnot(a),
                        role: 'button',
                        tabIndex: 0,
                        onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); focusAnnot(a); } },
                      },
                      h('p', { className: 'rl-mannot-q' }, a.quote),
                      a.note ? h('p', { className: 'rl-mannot-note' }, a.note) : null,
                      a.orphaned
                        ? h('p', { className: 'rl-mannot-warn' }, '正文已变，位置对不上；引文保留在这里。')
                        : null,
                    ),
                  ),
                )
              : null,
          ),
          h(
            'div',
            { className: 'rl-mfoot' },
            // 两个动作都靠右下：编辑在左、同步在右（主操作贴边）
            h('span', { className: 'rl-grow' }),
            h('button', { className: 'rl-btn rl-btn--sm', onClick: () => onEdit(item.slug), disabled: busy }, '编辑'),
            h('button', { className: 'rl-btn rl-btn--sm rl-btn--primary', onClick: () => onProject(item.slug), disabled: busy || syncing },
              syncing ? '同步中…' : item.projectedAt ? '同步更新' : '同步到 Obsidian'),
          ),
        ),
      );
    }

    function Card({ item, active, onPick, checked, onToggle, selMode }) {
      const activate = () => (selMode ? onToggle(item.slug) : onPick(item.slug));
      return h(
        'div',
        {
          className: 'rl-card' + (active ? ' rl-card--on' : '') + (checked ? ' rl-card--checked' : ''),
          onClick: activate,
          role: 'button',
          tabIndex: 0,
          'aria-current': active ? 'true' : undefined,
          onKeyDown: (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              activate();
            }
          },
        },
        h(
          'span',
          { className: 'rl-pick', onClick: (e) => e.stopPropagation() },
          h('input', {
            type: 'checkbox',
            checked: !!checked,
            'aria-label': `选择 ${item.title || ''}`,
            onChange: () => onToggle(item.slug),
          }),
        ),
        item.thumb
          ? h('img', { className: 'rl-thumb', src: `${API}/asset/${item.slug}/${item.thumb}`, alt: '', loading: 'lazy' })
          : h('div', { className: 'rl-thumb rl-thumb--empty' }, platformGlyph(item)),
        h(
          'div',
          { className: 'rl-card-main' },
          h('p', { className: 'rl-card-title' }, item.title || '(无标题)'),
          h(
            'p',
            { className: 'rl-card-meta' },
            h('span', null, when(item.saved)),
            item.author ? h('span', null, item.author) : null,
            item.layout === 'video' ? h('span', { className: 'rl-badge' }, '视频') : null,
            item.projectedAt
              ? h(
                  'span',
                  {
                    className:
                      'rl-badge' +
                      (item.projectionConflict || (item.contentHash && item.projectedHash && item.contentHash !== item.projectedHash)
                        ? ' rl-badge--signal'
                        : ' rl-badge--ok'),
                  },
                  item.projectionConflict ? '需确认（笔记被手改）' : item.contentHash && item.projectedHash && item.contentHash !== item.projectedHash ? '有更新' : '已同步',
                )
              : null,
          ),
        ),
      );
    }

    /** 标签条：点 × 删，点「+ 标签」输入回车加。改完立刻落盘（已投影的会同步重投）。 */
    function TagStrip({ item, onChange }) {
      const [adding, setAdding] = useState(false);
      const [draft, setDraft] = useState('');
      if (!item) return null;
      const tags = item.tags || [];

      const commit = (next) => {
        onChange(next);
        setAdding(false);
        setDraft('');
      };

      return h(
        'div',
        { className: 'rl-tagbar' },
        tags.length
          ? tags.map((t) =>
              h(
                'span',
                { className: 'rl-tagchip', key: t },
                h('span', null, `#${t}`),
                h(
                  'button',
                  {
                    type: 'button',
                    'aria-label': `移除标签 ${t}`,
                    onClick: () => commit(tags.filter((x) => x !== t)),
                  },
                  h(CloseIcon),
                ),
              ),
            )
          : h('span', { className: 'rl-tagempty' }, '还没有标签'),
        adding
          ? h('input', {
              className: 'rl-taginput',
              autoFocus: true,
              value: draft,
              placeholder: '回车添加',
              'aria-label': '新标签',
              onChange: (e) => setDraft(e.target.value),
              onBlur: () => {
                if (draft.trim()) commit([...tags, draft.trim()]);
                else setAdding(false);
              },
              onKeyDown: (e) => {
                if (e.key === 'Enter' && draft.trim()) commit([...tags, draft.trim()]);
                if (e.key === 'Escape') {
                  setAdding(false);
                  setDraft('');
                }
              },
            })
          : h(
              'button',
              { className: 'rl-tagadd', type: 'button', onClick: () => setAdding(true) },
              '+ 标签',
            ),
      );
    }

    /** 路径太长时保留开头和最后一段，中间省略：~/…/Obs_Yee */
    function shortPath(p, max = 30) {
      const t = String(p || '').replace(/^\/Users\/[^/]+/, '~');
      if (t.length <= max) return t;
      const parts = t.split('/');
      const tail = parts.slice(-2).join('/');
      return `${parts[0]}/…/${tail}`;
    }

    const TYPE_LABEL = { p: '正文', h: '小标题', quote: '引用', img: '图片' };

    /** 块编辑器：删图、改字、调顺序、改标题。 */
    function DocEditor({ slug, onClose, onSaved }) {
      const [doc, setDoc] = useState({ loading: true, error: '', title: '', html: '' });
      const [saving, setSaving] = useState(false);
      const [chars, setChars] = useState(0);
      const [dirty, setDirty] = useState(false);
      const sheetRef = useRef(null);
      const histRef = useRef([]);
      const baseRef = useRef('');
      const timerRef = useRef(null);
      const [canUndo, setCanUndo] = useState(false);

      useEffect(() => {
        let alive = true;
        (async () => {
          try {
            const r = await api('/doc?slug=' + encodeURIComponent(slug));
            const html = String(r.html || '')
              .split('src="assets/').join('src="/readlater/api/asset/' + encodeURIComponent(slug) + '/');
            if (alive) setDoc({ loading: false, error: '', title: r.title || '', html });
          } catch (e) {
            if (alive) setDoc({ loading: false, error: String(e.message || e), title: '', html: '' });
          }
        })();
        return () => { alive = false; };
      }, [slug]);

      const plainHtml = useCallback(() => {
        const el = sheetRef.current;
        if (!el) return '';
        const clone = el.cloneNode(true);
        clone.querySelectorAll('.rl-img-del').forEach((n) => n.remove());
        return clone.innerHTML;
      }, []);

      const syncDirty = useCallback(() => {
        setDirty(plainHtml() !== baseRef.current);
      }, [plainHtml]);
      const decorateImages = useCallback(() => {
        const root = sheetRef.current;

        if (!root) return;
        root.querySelectorAll('img').forEach((img) => {
          let fig = img.closest('figure');
          if (!fig) {
            fig = document.createElement('figure');
            fig.className = 'rl-figure';
            img.parentNode.insertBefore(fig, img);
            fig.appendChild(img);
          }
          if (!fig.querySelector('.rl-img-del')) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'rl-img-del';
            btn.setAttribute('contenteditable', 'false');
            btn.textContent = '删除图片';
            fig.appendChild(btn);
          }
        });

      }, []);

      useEffect(() => {
        decorateImages();
        const el = sheetRef.current;
        if (el && !histRef.current.length) {
          histRef.current.push(el.innerHTML);
          baseRef.current = plainHtml();
        }
      }, [doc.html, decorateImages, plainHtml]);
      useEffect(() => {
        const el = sheetRef.current;
        if (el) setChars((el.innerText || '').replace(/\s/g, '').length);
      }, [doc.html]);

      const snapshot = useCallback(() => {
        const el = sheetRef.current;
        if (!el) return;
        const html = el.innerHTML;
        const hist = histRef.current;
        if (hist[hist.length - 1] === html) return;
        hist.push(html);
        if (hist.length > 60) hist.shift();
        setCanUndo(hist.length > 1);
      }, []);

      const undo = useCallback(() => {
        const el = sheetRef.current;
        const hist = histRef.current;
        if (!el || hist.length < 2) return;
        hist.pop();
        el.innerHTML = hist[hist.length - 1];
        decorateImages();
        syncDirty();
        setCanUndo(hist.length > 1);
        setChars((el.innerText || '').replace(/\s/g, '').length);
      }, [decorateImages]);
      const save = useCallback(async () => {
        const el = sheetRef.current;
        if (!el) return;
        const clone = el.cloneNode(true);
        clone.querySelectorAll('.rl-img-del').forEach((n) => n.remove());
        setSaving(true);
        try {
          await api('/doc', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ slug, html: clone.innerHTML }),
          });
          baseRef.current = plainHtml();
          setDirty(false);
          onSaved();
        } catch (e) {
          setDoc((d) => ({ ...d, error: String(e.message || e) }));
        } finally {
          setSaving(false);
        }
      }, [slug, onSaved, plainHtml]);

      const [ask, confirmNode] = useConfirm();
      const requestClose = useCallback(async () => {
        if (dirty && !(await ask({
          title: '还有未保存的修改',
          body: '关闭后，这次改的正文与图片顺序都会丢掉。',
          okText: '丢掉并关闭',
          cancelText: '回去继续编辑',
          danger: true,
        }))) return;
        onClose();
      }, [dirty, onClose, ask]);
      useEffect(() => {
        const onKey = (e) => {
          if (e.key === 'Escape') { e.preventDefault(); requestClose(); }
          if ((e.metaKey || e.ctrlKey) && String(e.key).toLowerCase() === 's') { e.preventDefault(); save(); }
          if ((e.metaKey || e.ctrlKey) && String(e.key).toLowerCase() === 'z') { e.preventDefault(); undo(); }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
      }, [requestClose, save, undo]);

      return h('div', { className: 'rl-doc' },
        confirmNode,
        h('div', { className: 'rl-doc-head' },
          h('span', { className: 'rl-doc-title' }, doc.title || '编辑'),
          h('span', { className: 'rl-doc-count' }, chars + ' 字'),
          doc.error ? h('span', { className: 'rl-doc-count' }, doc.error) : null,
          h('div', { className: 'rl-doc-actions' },
            h('button', { className: 'rl-btn rl-btn--quiet', disabled: !canUndo, onClick: undo }, '撤销'),
            h('button', { className: 'rl-btn rl-btn--quiet', onClick: requestClose }, '取消'),
            h('button', { className: 'rl-btn' + (dirty ? '' : ' rl-btn--quiet'), disabled: saving || !dirty, onClick: save }, saving ? '保存中' : '保存'))),
        h('div', { className: 'rl-doc-body' },
          doc.loading
            ? h('div', { className: 'rl-empty-note' }, '正在读取…')
            : h('div', {
              className: 'rl-doc-sheet',
              ref: sheetRef,
              contentEditable: true,
              suppressContentEditableWarning: true,
              spellCheck: false,
              dangerouslySetInnerHTML: { __html: doc.html },
              onClick: (event) => {
                const target = event.target;
                if (!target || !target.classList || !target.classList.contains('rl-img-del')) return;
                event.preventDefault();
                const fig = target.closest('figure');
                if (fig) {
                  snapshot();
                  fig.remove();
                  syncDirty();
                }
              },
              onInput: () => {
                const el = sheetRef.current;
                if (el) setChars((el.innerText || '').replace(/\s/g, '').length);
                syncDirty();
                if (timerRef.current) clearTimeout(timerRef.current);
                timerRef.current = setTimeout(snapshot, 500);
              },
            })));
    }
    function Reader({ slug, item, hasItems, onRefresh, onDelete, onProject, onUnproject, onTags, onRemoveAnnots, onFocusInput, busy, syncing, previewAnnot,
      editing, draft, setDraft, onStartEdit, onCancelEdit, saving }) {
      const [menu, setMenu] = useState(false);
      // v1.1 #5：标注入口——数字来自 iframe 上报 + 首次拉取
      const [annotCount, setAnnotCount] = useState(previewAnnot ? previewAnnot.length : 0);
      const [annotOpen, setAnnotOpen] = useState(!!previewAnnot);
      const [annotItems, setAnnotItems] = useState(previewAnnot || []);
      const loadAnnots = useCallback(async () => {
        if (!slug) return;
        try {
          const r = await api('/annotations/' + encodeURIComponent(slug));
          setAnnotItems(r.items || []);
          setAnnotCount((r.summary && r.summary.total) || 0);
        } catch { /* 没标注不影响阅读 */ }
      }, [slug]);

      useEffect(() => {
        if (!slug) { setAnnotCount(0); setAnnotItems([]); return; }
        setAnnotOpen(false);
        loadAnnots();
      }, [slug]);

      // iframe 里选中文字后上报条数，工具条即时更新（不轮询）
      useEffect(() => {
        const onMsg = (e) => {
          const d = e && e.data;
          if (!d || d.type !== 'readlater:annot' || d.slug !== slug) return;
          if (typeof d.count === 'number') setAnnotCount(d.count);
        };
        window.addEventListener('message', onMsg);
        return () => window.removeEventListener('message', onMsg);
      }, [slug]);

      if (!slug) {
        return hasItems
          ? h(
            'div',
            { className: 'rl-empty' },
            h('p', { className: 'rl-empty-title' }, '选一篇开始读'),
            h('p', { className: 'rl-empty-note' }, '左栏列表里已经有了，点标题就在这里打开。'),
          )
          : h(
            'div',
            { className: 'rl-empty' },
            h('p', { className: 'rl-empty-title' }, '还没有待读的'),
            h('p', { className: 'rl-empty-note' }, '把小红书的分享链接粘到上面，链接会在这里落成一页纸。'),
            h('button', { className: 'rl-btn', onClick: onFocusInput }, '粘贴链接'),
          );
      }
      // DEV-19：正文不绘制的那几条（annot-client 已跳过 orphaned），这里给纸面一个交代
      const orphaned = annotItems.filter((it) => it && it.orphaned);
      const placed = annotItems.filter((it) => it && !it.orphaned);
      return h(
        'div',
        { className: 'rl-read' },
        h(
          'div',
          { className: 'rl-read-head' },
          h(
            'span',
            { className: 'rl-read-title' },
            `${item?.platformLabel || '链接'} · ${bytes(item?.mediaBytes)} · ${(item?.assetCount || 0)} 张图`,
          ),
          annotCount > 0
            ? h(
                'button',
                {
                  className: 'rl-btn rl-btn--sm rl-btn--quiet' + (annotOpen ? ' rl-btn--on' : ''),
                  'aria-expanded': annotOpen,
                  onClick: () => { setAnnotOpen((v) => !v); loadAnnots(); },
                  title: '查看标注',
                },
                annotCount + ' 条标注',
              )
            : null,
          h(
            'button',
            { className: 'rl-btn rl-btn--sm', onClick: () => onStartEdit(slug), disabled: busy || syncing },
            item?.edited ? '编辑（已改）' : '编辑',
          ),
          h(
            'div',
            { className: 'rl-menu' },
            h(
              'button',
              {
                className: 'rl-btn rl-btn--sm rl-btn--quiet rl-menu-btn',
                'aria-expanded': menu,
                'aria-haspopup': 'menu',
                'aria-label': '更多操作',
                onClick: () => setMenu((v) => !v),
              },
              '⋯',
            ),
            menu
              ? h(
                  'div',
                  { className: 'rl-menu-pop', role: 'menu' },
                  h(
                    'button',
                    { role: 'menuitem', onClick: () => { setMenu(false); onProject(slug); }, disabled: busy || syncing },
                    syncing ? '同步中…' : item?.projectedAt ? '同步更新' : '同步到 Obsidian',
                  ),
                  item?.projectedAt
                    ? h('button', { role: 'menuitem', onClick: () => { setMenu(false); onUnproject(slug); }, disabled: busy || syncing }, '撤销同步')
                    : null,
                  h('button', { role: 'menuitem', onClick: () => { setMenu(false); onRefresh(slug); }, disabled: busy }, '重新解析'),
                  h('button', { role: 'menuitem', className: 'danger', onClick: () => { setMenu(false); onDelete(slug, item?.title); }, disabled: busy }, '删除'),
                )
              : null,
          ),
        ),
        h(TagStrip, { item, onChange: (next) => onTags(slug, next) }),
        // v1.1 #5 / DEV-19：标注抽屉——正常的一列，错位的单列一组并可删除
        annotOpen && annotItems.length
          ? h(
              'div',
              { className: 'rl-annot-list', role: 'region', 'aria-label': '本条标注' },
              h(
                'div',
                { className: 'rl-annot-list-head' },
                h('span', null, annotItems.length + ' 条标注' + (orphaned.length ? ' · ' + orphaned.length + ' 条错位' : '')),
                h(
                  'button',
                  { className: 'rl-btn rl-btn--sm rl-btn--quiet', onClick: () => setAnnotOpen(false) },
                  '收起',
                ),
              ),
              placed.length
                ? h(
                    'ul',
                    null,
                    placed.map((it) =>
                      h(
                        'li',
                        { key: it.id },
                        h('p', { className: 'rl-annot-q' }, it.quote),
                        it.note ? h('p', { className: 'rl-annot-n' }, it.note) : null,
                      ),
                    ),
                  )
                : null,
              orphaned.length
                ? h(
                    'div',
                    { className: 'rl-annot-group' },
                    h(
                      'div',
                      { className: 'rl-annot-group-head' },
                      h('span', null, '可能错位 · ' + orphaned.length),
                      h(
                        'button',
                        {
                          className: 'rl-btn rl-btn--sm rl-btn--quiet',
                          onClick: () => onRemoveAnnots(slug, orphaned.map((it) => it.id)),
                          disabled: busy,
                        },
                        '全部删除',
                      ),
                    ),
                    h('p', { className: 'rl-annot-group-note' }, '正文变过，这些引文在纸面上找不到原位置，所以没有画高亮。引文与批注内容都还留着。'),
                    h(
                      'ul',
                      null,
                      orphaned.map((it) =>
                        h(
                          'li',
                          { key: it.id, className: 'is-orphan' },
                          h('p', { className: 'rl-annot-q' }, it.quote),
                          it.note ? h('p', { className: 'rl-annot-n' }, it.note) : null,
                          h(
                            'div',
                            { className: 'rl-annot-actions' },
                            h(
                              'button',
                              {
                                className: 'rl-btn rl-btn--sm rl-btn--quiet',
                                onClick: () => onRemoveAnnots(slug, [it.id]),
                                disabled: busy,
                              },
                              '删除这条',
                            ),
                          ),
                        ),
                      ),
                    ),
                  )
                : null,
            )
          : null,
        // v1.1 DEV-19：错位提示条——不点开抽屉也要知道有标注对不上位置
        orphaned.length
          ? h(
              'div',
              { className: 'rl-misplace', role: 'status' },
              h('span', { className: 'rl-misplace-dot', 'aria-hidden': 'true' }),
              h(
                'p',
                { className: 'rl-misplace-text' },
                h('b', null, orphaned.length + ' 条标注可能错位'),
                h('span', null, '正文变过，这几段引文在纸面上找不到原位置；引文本身还留着。'),
              ),
              h(
                'button',
                {
                  className: 'rl-btn rl-btn--sm',
                  onClick: () => setAnnotOpen(true),
                },
                '查看处理',
              ),
            )
          : null,
        h(
          'div',
          { className: 'rl-stage' },
          h('iframe', { className: 'rl-frame', src: `${API}/view/${encodeURIComponent(slug)}`, title: item?.title || '阅读视图' }),
        ),
      );
    }

    function groupBySaved(items) {
      const groups = new Map();
      for (const item of [...items].sort((a, b) => (Date.parse(b.saved) || 0) - (Date.parse(a.saved) || 0))) {
        const date = new Date(item.saved || '');
        const valid = !Number.isNaN(date.getTime());
        const key = valid ? date.toDateString() : 'unknown';
        if (!groups.has(key)) groups.set(key, {
          label: valid ? date.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }) : '收藏日期未知',
          items: [],
        });
        groups.get(key).items.push(item);
      }
      return [...groups.values()];
    }

    function MagazineView({ onClose, onArticle }) {
      const [archive, setArchive] = useState(null);
      const [week, setWeek] = useState('');
      const [topic, setTopic] = useState('');
      const [edition, setEdition] = useState(null);
      const [error, setError] = useState('');
      useEffect(() => {
        let current = true;
        async function load() {
          try {
            const result = await api('/magazine');
            if (current) { setArchive(result); setError(''); }
          } catch (err) {
            if (current) setError(err.message);
          }
        }
        void load();
        const timer = setInterval(load, 10000);
        return () => { current = false; clearInterval(timer); };
      }, []);
      const editions = archive?.editions || [];
      const topics = new Map(editions.flatMap((item) => item.topics.map(({ key, title }) => [key, title])));
      const filtered = topic ? editions.filter((item) => item.topics.some(({ key }) => key === topic)) : editions;
      const selected = filtered.find((item) => item.week === week)?.week || filtered[0]?.week || '';
      const [issueError, setIssueError] = useState('');
      useEffect(() => {
        let current = true;
        setIssueError('');
        setEdition(null);
        if (selected) api('/magazine/' + encodeURIComponent(selected)).then(
          (result) => { if (current) setEdition(result.edition); },
          (err) => { if (current) setIssueError(err.message); },
        );
        return () => { current = false; };
      }, [selected]);
      const status = {
        waiting: '启用 GitHub 雷达后开始编刊。',
        publishing: '正在准备合刊。',
        retrying: '暂时无法读取收藏，稍后会重试。',
        ready: '暂无合刊。',
      };
      return h('section', { className: 'rl-mag' },
        h('header', { className: 'rl-mag-head' },
          h('div', null,
            h('h1', { className: 'rl-title' }, '联合收藏杂志'),
            h('p', { className: 'rl-mag-meta' }, '每周一上午九点出刊 · 本机时间')),
          h('button', { className: 'rl-btn', onClick: onClose }, '返回收藏')),
        h('div', { className: 'rl-mag-controls' },
          editions.length > 0 ? h('select', {
            className: 'rl-input', 'aria-label': '往期杂志', value: selected, onChange: (event) => setWeek(event.target.value),
          }, filtered.map((item) => h('option', { key: item.week, value: item.week }, `第 ${item.number} 期 · ${item.week}`))) : null,
          topics.size > 0 ? h('select', {
            className: 'rl-input', 'aria-label': '主题索引', value: topic, onChange: (event) => { setTopic(event.target.value); setWeek(''); },
          }, h('option', { value: '' }, '所有主题'), [...topics].map(([key, title]) => h('option', { key, value: key }, title))) : null),
        error || issueError ? h('p', { role: 'alert' }, error || issueError) : null,
        !edition ? h('p', { className: 'rl-none' }, selected ? '正在读取合刊…' : (status[archive?.state] || '正在读取往期…')) : null,
        edition ? h('div', { className: 'rl-mag-issue' },
          h('p', { className: 'rl-mag-meta' }, `第 ${edition.number} 期 · ${edition.week} · ${edition.counts.articles} 篇文章 · ${edition.counts.repositories} 个仓库`),
          edition.retrospective ? h('p', { className: 'rl-mag-meta' }, '首期精选回顾') : null,
          edition.sections.length === 0 ? h('p', { className: 'rl-none' }, '本期没有新增或内容有变化的收藏。') : null,
          edition.digest ? h(DigestBlock, { digest: edition.digest, onOpen: (it) => {
            const slug = it && it.sourceId;
            if (slug) onArticle({ kind: 'article', id: slug, title: it.gist || slug, href: it.jump && it.jump.kind === 'web' ? it.jump.url : null });
          } }) : null,
          edition.sections.filter(({ key }) => !topic || key === topic).map((section) => h('section', { className: 'rl-mag-section', key: section.key },
            h('h2', null, section.title),
            section.items.map((item) => h('article', { key: item.kind + item.id, className: 'rl-mag-entry' },
              h('h3', null, item.kind === 'article'
                ? h('button', { className: 'rl-mag-link', onClick: () => onArticle(item) }, item.title)
                : h('a', { href: item.href, target: '_blank', rel: 'noreferrer' }, item.title)),
              h('p', { className: 'rl-mag-meta' }, [item.kind === 'article' ? '文章收藏' : item.language, item.recommendation,
                item.related ? '往期资料' : ''].filter(Boolean).join(' · ')),
              item.summary ? h('p', null, item.summary) : null,
              item.projects?.length ? h('ul', null, item.projects.map(({ name, reason }) => h('li', { key: name }, `${name} · ${reason}`))) : null,
              item.trial ? h('p', null, item.trial) : null))))
        ) : null);
    }

    /** 消化行动清单（T-13）：报告驱动状态——建议与用户确认分离，确认后才落消化状态。 */
    function DigestBlock({ digest, onOpen }) {
      const [busy, setBusy] = useState('');
      const [note, setNote] = useState('');
      const [states, setStates] = useState({});
      useEffect(() => {
        let live = true;
        api('/digestions').then((r) => { if (live) setStates(r.states || {}); }, () => {});
        return () => { live = false; };
      }, [digest.reportId]);
      if (!digest || !digest.actionLists) return null;
      const ACTION_LABEL = { distill: '待提炼', read: '待精读', reference: '参考留存', drop: '待归档' };
      const order = ['distill', 'read', 'reference', 'drop'];
      const act = async (sourceId, action, finish) => {
        setBusy(sourceId + ':' + action);
        setNote('');
        try {
          await api('/digestions/select', { method: 'POST', body: { sourceId, action } });
          if (finish) await api('/digestions/done', { method: 'POST', body: { sourceId } });
          const r = await api('/digestions');
          setStates(r.states || {});
          setNote(finish ? '已确认。' : '已选定动作，确认后完成。');
        } catch (err) {
          setNote('没能写入：' + (err.message || err));
        } finally {
          setBusy('');
        }
      };
      const undo = async (sourceId) => {
        setBusy(sourceId + ':undo');
        try {
          await api('/digestions/undismiss', { method: 'POST', body: { sourceId } });
          const r = await api('/digestions');
          setStates(r.states || {});
          setNote('已撤销归档。');
        } catch (err) { setNote('撤销失败：' + (err.message || err)); } finally { setBusy(''); }
      };
      const st = (id) => states[id] || { status: 'pending' };
      return h('section', { className: 'rl-mag-section', key: 'digest-actions' },
        h('h2', null, '行动清单'),
        h('p', { className: 'rl-mag-meta' }, '建议来自模型，确认后才计入消化状态；已确认的动作不会被重新分析覆盖。'),
        note ? h('p', { className: 'rl-mag-meta', role: 'status' }, note) : null,
        digest.editorPicks && digest.editorPicks.length
          ? h('div', { className: 'rl-mag-digest-picks' },
              h('h3', null, '本期精选'),
              h('ul', null, digest.editorPicks.map((it) => h('li', { key: it.sourceId },
                h('button', { className: 'rl-mag-link', onClick: () => onOpen && onOpen(it) }, it.gist || it.sourceId),
                h('span', { className: 'rl-mag-meta' }, ' · ' + (it.category || '') + ' · ' + (it.jump ? it.jump.kind : 'reader'))))))
          : null,
        order.map((action) => {
          const list = (digest.actionLists[action] || []).filter((it) => {
            const s0 = st(it.sourceId);
            return s0.status === 'pending' || s0.status === 'processing';
          });
          if (!list.length) return null;
          return h('div', { className: 'rl-mag-digest-actions', key: action },
            h('h3', null, ACTION_LABEL[action] + '（' + list.length + '）'),
            h('ul', null, list.map((it) => {
              const s0 = st(it.sourceId);
              const selected = s0.selectedAction;
              const isBusy = busy === it.sourceId + ':' + action;
              return h('li', { key: it.sourceId },
                h('span', null, it.gist || it.sourceId),
                h('span', { className: 'rl-mag-meta' }, ' · ' + (it.category || '')),
                selected === action && s0.status === 'processing'
                  ? h('button', { className: 'rl-btn rl-btn--sm', disabled: isBusy, onClick: () => act(it.sourceId, action, true) }, isBusy ? '写入中…' : '确认完成')
                  : h('button', { className: 'rl-btn rl-btn--sm rl-btn--quiet', disabled: isBusy, onClick: () => act(it.sourceId, action, false) }, '选定此动作'));
            })));
        }).filter(Boolean),
        Object.entries(states).some(([, v]) => v.status === 'dismissed')
          ? h('div', { className: 'rl-mag-digest-actions' },
              h('h3', null, '已归档（可撤销）'),
              h('ul', null, Object.entries(states).filter(([, v]) => v.status === 'dismissed').slice(0, 8).map(([id, v]) => h('li', { key: id },
                h('span', null, id),
                h('button', { className: 'rl-btn rl-btn--sm rl-btn--quiet', disabled: busy === id + ':undo', onClick: () => undo(id) }, busy === id + ':undo' ? '撤销中…' : '撤销归档'))))
            )
          : null);
    }

    /**
     * seed 只给 test/panel.mjs 的静态预览用（注入示例数据），运行时为 undefined。
     * 用 props 而不是「按 hook 序号注入」：Main 内部还有 useConfirm 这类嵌套 hook，
     * 序号会随任何一次增删整体错位，此前已因此反复出错（空错误条 / 列表空 / 弹框空）。
     */
    function Main({ seed } = {}) {
      const [items, setItems] = useState(seed?.items ?? []);
      const [view, setView] = useState(seed?.view ?? 'library');
      const [listMode, setListMode] = useState(seed?.listMode ?? 'list');
      // v1.1 #28：卡片弹框。originRect 是被点格子的矩形，供 FLIP 入场与关闭回缩用
      // 预览用：test/panel.mjs 在渲染前注入 globalThis.SEED_MODAL（运行时为 undefined）
      const [modalItem, setModalItem] = useState(() => globalThis.SEED_MODAL || null);
      const [modalOrigin, setModalOrigin] = useState(null);
      useEffect(() => {
        const openMagazine = () => {
          try { sessionStorage.removeItem(OPEN_MAGAZINE); } catch { /* storage unavailable */ }
          setView('magazine');
        };
        try { if (sessionStorage.getItem(OPEN_MAGAZINE)) openMagazine(); } catch { /* storage unavailable */ }
        window.addEventListener(OPEN_MAGAZINE, openMagazine);
        return () => window.removeEventListener(OPEN_MAGAZINE, openMagazine);
      }, []);
      const [active, setActive] = useState(seed?.active ?? null);
      const [q, setQ] = useState('');
      const [filter, setFilter] = useState('all');
      const [searchOpen, setSearchOpen] = useState(false); // v1.1 #19：搜索默认收起
      const [ask, confirmNode] = useConfirm(); // v1.1 #9：应用内确认框
      const [selected, setSelected] = useState(seed?.selected ? new Set(seed.selected) : null);
      const [video, setVideo] = useState(() => {
        try {
          return typeof localStorage !== 'undefined' && localStorage.getItem('readlater:video') === '1';
        } catch {
          return false;
        }
      });
      const [text, setText] = useState('');
      const [busy, setBusy] = useState(false);
      const [err, setErr] = useState('');
      const [info, setInfo] = useState('');
      const [syncing, setSyncing] = useState(false);
      const [jobs, setJobs] = useState(seed?.jobs ?? []);
      const [jobStats, setJobStats] = useState(seed?.jobStats ?? null);
      const [openJobs, setOpenJobs] = useState(!!seed?.openJobs);
      const [toast, setToast] = useState(seed?.toast ?? null);
      const [editing, setEditing] = useState(seed?.editing ?? null);
      const [draft, setDraft] = useState(seed?.draft ?? null);
      const [saving, setSaving] = useState(false);
      const [queue, setQueue] = useState(null);
      const [root, setRoot] = useState('');
      const [cool, setCool] = useState(null);
      const [selMode, setSelMode] = useState(!!seed?.selMode);
      const [settings, setSettings] = useState(seed?.settings ?? null);
      const [openSettings, setOpenSettings] = useState(!!seed?.openSettings);
      // 回收站（软删除）：只读列出已删除条目，可恢复或永久删除
      const [trashOpen, setTrashOpen] = useState(!!seed?.trashOpen);
      const [trashItems, setTrashItems] = useState(seed?.trashItems || []);
      const [trashBusy, setTrashBusy] = useState(false);
      const [vaultDraft, setVaultDraft] = useState('');
      const alive = useRef(true);
      const inputRef = useRef(null);

      const reload = useCallback(async () => {
        try {
          const [list, state] = await Promise.all([api('/list'), api('/state')]);
          if (!alive.current) return;
          setItems(list.items || []);
          setRoot(state.root || '');
          setQueue(state.queue || null);
          setCool(state.throttle || null);
        } catch (e) {
          if (alive.current) setErr(String(e.message || e));
        }
      }, []);

      useEffect(() => {
        alive.current = true;
        mountCss();
        reload();
        return () => {
          alive.current = false;
        };
      }, [reload]);

      // 任务轮询：既驱动"处理中"指示器，也负责在完成时弹一次提示
      const seenDone = useRef(new Set());
      useEffect(() => {
        let stop = false;
        const tick = async () => {
          try {
            const s = await api('/state');
            if (stop || !alive.current) return;
            setQueue(s.queue || null);
            setJobs(s.jobs || []);
            setJobStats(s.jobStats || null);
            setCool(s.throttle || null);
            const fresh = (s.jobs || []).filter(
              (j) => j.status === 'done' && !seenDone.current.has(j.id),
            );
            for (const j of fresh) seenDone.current.add(j.id);
            if (fresh.length === 1) setInfo(`已收藏 · ${fresh[0].title || fresh[0].label}`);
            else if (fresh.length > 1) setInfo(`已完成 ${fresh.length} 项`);
            if (fresh.length) await reload();
          } catch {
            /* 轮询失败不打扰用户 */
          }
        };
        tick();
        const t = setInterval(tick, 2500);
        return () => {
          stop = true;
          clearInterval(t);
        };
      }, [reload]);

      const pick = useCallback((slug) => setActive(slug), []);
      const focusInput = useCallback(() => inputRef.current?.focus(), []);

      const visible = useMemo(() => filterItems(items, q, filter), [items, q, filter]);

      const sel = selected || new Set();
      const toggleSel = useCallback((slug) => {
        setSelected((prev) => {
          const next = new Set(prev || []);
          if (next.has(slug)) next.delete(slug);
          else next.add(slug);
          return next;
        });
      }, []);
      const selectAllVisible = useCallback(() => {
        setSelected(new Set(visible.map((v) => v.slug)));
      }, [visible]);
      const clearSel = useCallback(() => {
        setSelected(new Set());
      }, []);

      const exitSel = useCallback(() => {
        setSelected(new Set());
        setSelMode(false);
      }, []);

      const syncBatch = useCallback(
        async (slugs) => {
          const list = Array.isArray(slugs) ? slugs : [...sel];
          if (!list.length) {
            setErr('先选几篇');
            return;
          }
          setSyncing(true);
          setErr('');
          try {
            const r = await api('/project-batch', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ slugs: list }),
            });
            if (alive.current) {
              const ok = (r.done || []).length;
              const bad = (r.failed || []).length;
              setInfo(bad ? `已同步 ${ok} 篇，${bad} 篇失败` : `已同步 ${ok} 篇到 Obsidian`);
            }
            await reload();
          } catch (e) {
            if (alive.current) setErr(String(e.message || e));
          } finally {
            if (alive.current) {
              setSyncing(false);
              setSelected(new Set());
            }
          }
        },
        [reload, sel],
      );

      const batchTag = useCallback(async () => {
        const list = [...sel];
        if (!list.length) return;
        const name = window.prompt(`给选中的 ${list.length} 篇加一个标签`);
        const tag = String(name || '').trim();
        if (!tag) return;
        setSyncing(true);
        setErr('');
        try {
          const r = await api('/tags-batch', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ slugs: list, add: [tag] }),
          });
          if (alive.current) setInfo(`已给 ${r.changed} 篇加上「${tag}」`);
          await reload();
        } catch (e) {
          if (alive.current) setErr(String(e.message || e));
        } finally {
          if (alive.current) setSyncing(false);
        }
      }, [reload, sel]);

      const deleteBatch = useCallback(async () => {
        const list = [...sel];
        if (!list.length) {
          setErr('先选几篇');
          return;
        }
        const projected = list.filter((s) => items.find((x) => x.slug === s)?.projectedAt).length;
        const extra = projected ? `\n其中 ${projected} 篇已同步，Obsidian 那边也会一起撤下。` : '';
        if (!(await ask({
          title: `删除选中的 ${list.length} 篇？`,
          body: `本地图片会一起删掉。${extra}`,
          okText: '删除',
          danger: true,
        }))) return;
        setSyncing(true);
        setErr('');
        try {
          const r = await api('/delete-batch', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ slugs: list }),
          });
          if (alive.current) {
            setInfo(`已删除 ${r.deleted} 篇${r.unprojected ? `，并撤下 ${r.unprojected} 篇投影` : ''}`);
            setSelected(new Set());
            setActive(null);
          }
          await reload();
        } catch (e) {
          if (alive.current) setErr(String(e.message || e));
        } finally {
          if (alive.current) setSyncing(false);
        }
      }, [items, reload, sel]);

      const submit = useCallback(async () => {
        const raw = text.trim();
        if (!raw) {
          setErr('先粘贴一条链接');
          inputRef.current?.focus();
          return;
        }
        setBusy(true);
        setErr('');
        setInfo('');
        try {
          const r = await api('/add', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text: raw, video }),
          });
          if (alive.current) {
            setText('');
            setInfo(r.duplicate ? '这篇已经收藏过了' : '已保存到本地');
            setActive(r.record?.slug || null);
          }
          await reload();
        } catch (e) {
          if (alive.current) setErr(String(e.message || e));
          await reload();
        } finally {
          if (alive.current) setBusy(false);
        }
      }, [text, video, reload]);

      const detach = useCallback(
        async (slug, title) => {
          const wasProjected = items.find((x) => x.slug === slug)?.projectedAt;
          const extra = wasProjected ? '\n它已同步到 Obsidian，那边也会一起撤下。' : '';
          if (!(await ask({
            title: `删除《${title || slug}》？`,
            body: `会移到回收站，之后可以恢复。${extra}`,
            okText: '移到回收站',
            danger: true,
          }))) return;
          setBusy(true);
          try {
            await api('/delete', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ slug }),
            });
            if (alive.current) {
              setInfo(wasProjected ? '已删除，并从 Obsidian 撤下' : '已删除');
              if (active === slug) setActive(null);
            }
            await reload();
          } catch (e) {
            if (alive.current) setErr(String(e.message || e));
          } finally {
            if (alive.current) setBusy(false);
          }
        },
        [active, reload, items],
      );

      const refresh = useCallback(
        async (slug) => {
          const cur = items.find((x) => x.slug === slug) || {};
          const edited = !!cur.edited;
          const annotCount = Number(cur.annotCount || 0);
          // 两种东西会在重解析时丢：编辑过的正文、以及锚在正文上的标注。
          // 原来只在 edited 时拦，有批注但没编辑过的条目会被静默重置锚点（DEV-20）。
          if ((edited || annotCount > 0) && !(await ask({
            title: '重新解析这一篇？',
            body: [
              edited ? '你编辑过的正文会被原文覆盖，改动不会保留。' : '',
              annotCount > 0
                ? `这篇的 ${annotCount} 条高亮与批注会失去位置（引文会保留在标注列表里，需要重新核对）。`
                : '',
            ].filter(Boolean).join('\n\n'),
            okText: edited ? '覆盖编辑' : '仍要重解析',
            danger: true,
          }))) return;
          setBusy(true);
          setErr('');
          try {
            await api('/refresh', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ slug, discardEdits: !!edited }),
            });
            if (alive.current) setInfo('已重新解析');
            await reload();
          } catch (e) {
            if (alive.current) setErr(String(e.message || e));
          } finally {
            if (alive.current) setBusy(false);
          }
        },
        [reload],
      );

      // DEV-19：删掉错位的标注（单条或一组）。删完刷新列表，annotCount 也要跟着降
      const removeAnnots = useCallback(
        async (slug, ids) => {
          const list = (ids || []).filter(Boolean);
          if (!slug || !list.length) return;
          setBusy(true);
          setErr('');
          try {
            if (list.length === 1) {
              await api('/annotations/' + encodeURIComponent(slug) + '/' + encodeURIComponent(list[0]), {
                method: 'DELETE',
              });
            } else {
              await api('/annotations/' + encodeURIComponent(slug), {
                method: 'DELETE',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ ids: list }),
              });
            }
            if (alive.current) setInfo('已删除 ' + list.length + ' 条标注');
            await reload();
          } catch (e) {
            if (alive.current) setErr(String(e.message || e));
          } finally {
            if (alive.current) setBusy(false);
          }
        },
        [reload],
      );


      // 回收站：打开时拉列表；恢复后刷新主列表，永久删除要二次确认
      const loadTrash = useCallback(async () => {
        try {
          const r = await api('/trash');
          if (alive.current) setTrashItems(r.items || []);
        } catch (e) {
          if (alive.current) setErr(String(e.message || e));
        }
      }, []);

      const restoreTrash = useCallback(
        async (slugs) => {
          if (!slugs.length) return;
          setTrashBusy(true);
          setErr('');
          try {
            const r = await api('/restore', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ slugs }),
            });
            if (alive.current) setInfo('已恢复 ' + (r.restored || 0) + ' 篇');
            await Promise.all([loadTrash(), reload()]);
          } catch (e) {
            if (alive.current) setErr(String(e.message || e));
          } finally {
            if (alive.current) setTrashBusy(false);
          }
        },
        [loadTrash, reload],
      );

      const purgeTrash = useCallback(
        async (slugs) => {
          if (!slugs.length) return;
          const ok = await ask({
            title: slugs.length === 1 ? '永久删除这一篇？' : '永久删除这 ' + slugs.length + ' 篇？',
            body: '正文、图片与标注会从磁盘上彻底移除，无法恢复。',
            okText: '永久删除',
            danger: true,
          });
          if (!ok) return;
          setTrashBusy(true);
          setErr('');
          try {
            const r = await api('/purge', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ slugs }),
            });
            if (alive.current) setInfo('已永久删除 ' + (r.purged || 0) + ' 篇');
            await loadTrash();
          } catch (e) {
            if (alive.current) setErr(String(e.message || e));
          } finally {
            if (alive.current) setTrashBusy(false);
          }
        },
        [ask, loadTrash],
      );
      const project = useCallback(
        async (slug) => {
          setSyncing(true);
          setErr('');
          try {
            const r = await api('/project', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ slug }),
            });
            if (alive.current) {
              const name = String(r.file || '').split('/').pop();
              setInfo(`已同步到 Obsidian：${name}`);
            }
            await reload();
          } catch (e) {
            if (alive.current) setErr(String(e.message || e));
          } finally {
            if (alive.current) setSyncing(false);
          }
        },
        [reload],
      );

      const unproject = useCallback(
        async (slug) => {
          if (!(await ask({
            title: '从 Obsidian 撤下这一篇？',
            body: '只删掉投影过去的笔记，本地库与图片不受影响。',
            okText: '撤下',
          }))) return;
          setSyncing(true);
          try {
            await api('/unproject', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ slug }),
            });
            if (alive.current) setInfo('已从 Obsidian 撤下');
            await reload();
          } catch (e) {
            if (alive.current) setErr(String(e.message || e));
          } finally {
            if (alive.current) setSyncing(false);
          }
        },
        [reload],
      );

      const saveTags = useCallback(
        async (slug, tags) => {
          try {
            const r = await api('/tags', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ slug, tags }),
            });
            if (alive.current) setInfo(r.reprojected ? '标签已保存，Obsidian 已同步' : '标签已保存');
            await reload();
          } catch (e) {
            if (alive.current) setErr(String(e.message || e));
          }
        },
        [reload],
      );

      useEffect(() => {
        if (!info) return undefined;
        setToast({ title: info });
        const t = setTimeout(() => {
          setToast(null);
          setInfo('');
        }, 4200);
        return () => clearTimeout(t);
      }, [info]);

      // 设置决定默认行为（是否缓存视频），所以进面板先拉一次
      useEffect(() => {
        let stop = false;
        api('/settings')
          .then((r) => {
            if (stop || !alive.current) return;
            setSettings(r.settings);
            setVideo(!!r.settings.video);
          })
          .catch(() => {});
        return () => {
          stop = true;
        };
      }, []);

      const saveSettings = useCallback(async (patch) => {
        setErr('');
        try {
          const r = await api('/settings', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(patch),
          });
          if (alive.current) {
            setSettings(r.settings);
            if (r.settings.video !== undefined) setVideo(!!r.settings.video);
            setInfo('设置已保存');
          }
        } catch (e) {
          if (alive.current) setErr(String(e.message || e));
        }
      }, []);

      const startEdit = useCallback((slug) => {
        setErr('');
        setEditing(slug);
      }, []);



      const jobsActive = (jobStats?.running || 0) + (jobStats?.queued || 0);
      const activeItem = useMemo(() => items.find((x) => x.slug === active) || null, [items, active]);
      // 计数与体积从列表算，不另存一份状态——两份数据迟早会漂
      const count = items.length;
      const totalBytes = useMemo(() => items.reduce((n, x) => n + (Number(x.mediaBytes) || 0), 0), [items]);
      const step = queue?.current?.step;

      const stamp = busy
        ? h('b', { className: 'rl-busy' }, step ? `解析中 · ${step}` : '解析中')
        : cool?.cooling
          ? h('b', { className: 'rl-busy' }, `冷却 · ${cool.remainsText}`)
          : h('b', null, `${count} 篇`);

      if (view === 'magazine') return h('div', { className: 'rl-root' }, confirmNode, h(MagazineView, {
        onClose: () => setView('library'),
        onArticle: (item) => {
          if (items.some(({ slug }) => slug === item.id)) {
            setActive(item.id);
            setView('library');
          } else if (item.href) window.open(item.href, '_blank', 'noopener,noreferrer');
        },
      }));
      return h(
        'div',
        { className: 'rl-root' },
        confirmNode,
        editing ? h(DocEditor, { slug: editing, onClose: () => setEditing(null), onSaved: () => { setEditing(null); setInfo('已保存'); reload(); } }) : null,
        h(
          'header',
          { className: 'rl-head' },
          h(
            'div',
            { className: 'rl-head-row' },
            h('div', { className: 'rl-brand' }), // v1.1 #20：面板名不重复
            h(
              'div',
              { className: 'rl-headright' },
              // v1.1 #18/#21：粘贴口并入刊头，单行顶栏
              h(
                'div',
                { className: 'rl-paste-inline' },
              h('input', {
                ref: inputRef,
                className: 'rl-input',
                placeholder: '粘贴小红书分享链接，或整段分享文案…',
                value: text,
                disabled: busy,
                'aria-label': '粘贴分享链接',
                onChange: (e) => setText(e.target.value),
                onKeyDown: (e) => {
                  if (e.key === 'Enter' && !busy) submit();
                },
              }),
              h('button', { className: 'rl-btn rl-btn--primary', onClick: submit, disabled: busy }, busy ? '解析中' : '收藏'),
            
              ),
              // v1.1 #19：搜索默认收起成按钮
              (searchOpen || q
                ? h('input', {
                    autoFocus: !q,
                    className: 'rl-search rl-search--bar',
                    placeholder: '搜标题、作者、正文…',
                    value: q,
                    'aria-label': '搜索收藏',
                    onChange: (e) => setQ(e.target.value),
                    onBlur: () => { if (!q) setSearchOpen(false); },
                    onKeyDown: (e) => { if (e.key === 'Escape' && !q) setSearchOpen(false); },
                  })
                : h('button', {
                    className: 'rl-btn rl-btn--quiet rl-btn--sm',
                    'aria-label': '搜索收藏',
                    onClick: () => setSearchOpen(true),
                  }, '搜索')),
              h('button', {
                className: 'rl-btn rl-btn--quiet rl-btn--sm' + (selMode ? ' rl-btn--on' : ''),
                'aria-pressed': selMode,
                onClick: () => (selMode ? exitSel() : setSelMode(true)),
              }, selMode ? '完成' : '选择'),
              // v1.1 #11：视图切换（列表 / 按天）
              h('div', { className: 'rl-viewseg' },
                [['list', '列表'], ['day', '按天'], ['gallery', '画廊']].map(([mode, label]) => h('button', {
                  key: mode,
                  className: 'rl-viewseg-btn' + (listMode === mode ? ' is-on' : ''),
                  'aria-pressed': listMode === mode,
                  onClick: () => setListMode(mode),
                }, label))),
              // v1.1 #11：四档筛选收进下拉（原生 select，键盘与读屏直接可用）
              h('select', {
                className: 'rl-select rl-select--filter',
                value: filter,
                'aria-label': '筛选收藏',
                onChange: (e) => setFilter(e.target.value),
              }, [['all', '全部'], ['unread', '未读'], ['synced', '已同步'], ['dirty', '有更新']].map(([id, label]) =>
                h('option', { key: id, value: id }, label))),
              h('button', { className: 'rl-btn', onClick: () => setView('magazine') }, '报告'),
              jobsActive > 0 || jobStats?.done
                ? h(
                    'button',
                    {
                      className: 'rl-jobs' + (jobsActive > 0 ? ' rl-jobs--run' : ''),
                      'aria-expanded': openJobs,
                      'aria-controls': 'rl-jobpop',
                      onClick: () => setOpenJobs((v) => !v),
                      title: jobsActive > 0 ? `${jobsActive} 项处理中` : `${jobStats?.done || 0} 项刚完成`,
                    },
                    jobsActive > 0
                      ? h(
                          'svg',
                          { width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true', className: 'rl-spin' },
                          h('circle', {
                            cx: 8, cy: 8, r: 6, stroke: 'currentColor', strokeWidth: 1.5,
                            strokeDasharray: '26 12', strokeLinecap: 'round',
                          }),
                        )
                      : h('span', { className: 'rl-ok', 'aria-hidden': 'true' }, h(CheckIcon)),
                    h('span', null, String(jobsActive || jobStats?.done || 0)),
                  )
                : null,
              // v1.1 #17：统计收进设置

              h(
                'button',
                {
                  className: 'rl-gear' + (openSettings ? ' is-on' : ''),
                  'aria-expanded': openSettings,
                  'aria-controls': 'rl-settings',
                  onClick: () => {
                    setVaultDraft(settings?.vault || '');
                    setOpenSettings((v) => !v);
                    setOpenJobs(false);
                  },
                  title: '设置',
                  'aria-label': '设置',
                },
                h(
                  'svg',
                  {
                    width: 14,
                    height: 14,
                    viewBox: '0 0 24 24',
                    fill: 'none',
                    stroke: 'currentColor',
                    strokeWidth: 1.5,
                    strokeLinecap: 'round',
                    strokeLinejoin: 'round',
                    'aria-hidden': 'true',
                  },
                  h('circle', { cx: 12, cy: 12, r: 3 }),
                  h('path', {
                    d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
                  }),
                ),
              ),
              openSettings && settings
                ? h(
                    'div',
                    { className: 'rl-settings', id: 'rl-settings', role: 'dialog', 'aria-label': '设置' },
                    h(
                      'label',
                      { className: 'rl-set-row rl-set-toggle' },
                      h('input', {
                        type: 'checkbox',
                        checked: !!settings.video,
                        onChange: (e) => saveSettings({ video: e.target.checked }),
                      }),
                      h('span', null, '收藏时默认缓存视频'),
                      h('em', null, '视频体积大，不建议常开'),
                    ),
                    // 回收站入口：软删除后的条目都在这里，可恢复或永久删除
                    h(
                      'div',
                      { className: 'rl-set-row' },
                      h('span', { className: 'rl-set-k' }, '回收站'),
                      h(
                        'span',
                        { className: 'rl-set-v' },
                        trashItems.length ? trashItems.length + ' 篇已删除' : '空',
                      ),
                      h(
                        'button',
                        {
                          className: 'rl-btn rl-btn--sm rl-btn--quiet',
                          onClick: () => {
                            setTrashOpen((v) => !v);
                            if (!trashOpen) loadTrash();
                          },
                          'aria-expanded': trashOpen,
                        },
                        trashOpen ? '收起' : '查看',
                      ),
                    ),
                    trashOpen
                      ? h(
                          'div',
                          { className: 'rl-trash', role: 'region', 'aria-label': '回收站' },
                          trashItems.length
                            ? h(
                                'ul',
                                null,
                                trashItems.map((it) =>
                                  h(
                                    'li',
                                    { key: it.slug },
                                    h('p', { className: 'rl-trash-title' }, it.title || '(无标题)'),
                                    h(
                                      'p',
                                      { className: 'rl-trash-meta' },
                                      [it.platformLabel, '删除于 ' + String(it.deletedAt || '').slice(0, 16).replace('T', ' ')].filter(Boolean).join(' · '),
                                    ),
                                    h(
                                      'div',
                                      { className: 'rl-trash-acts' },
                                      h('button', { className: 'rl-btn rl-btn--sm', onClick: () => restoreTrash([it.slug]), disabled: trashBusy }, '恢复'),
                                      h('button', { className: 'rl-btn rl-btn--sm rl-btn--danger', onClick: () => purgeTrash([it.slug]), disabled: trashBusy }, '永久删除'),
                                    ),
                                  ),
                                ),
                              )
                            : h('p', { className: 'rl-trash-empty' }, '回收站是空的。删除收藏会先移到这里，之后可以恢复。'),
                          trashItems.length > 1
                            ? h(
                                'div',
                                { className: 'rl-trash-acts' },
                                h('button', { className: 'rl-btn rl-btn--sm', onClick: () => restoreTrash(trashItems.map((x) => x.slug)), disabled: trashBusy }, '全部恢复'),
                                h('button', { className: 'rl-btn rl-btn--sm rl-btn--danger', onClick: () => purgeTrash(trashItems.map((x) => x.slug)), disabled: trashBusy }, '清空回收站'),
                              )
                            : null,
                        )
                      : null,
                    h(
                      'div',
                      { className: 'rl-set-row' },
                      h('span', { className: 'rl-set-k' }, '数据目录'),
                      h('code', { className: 'rl-set-v', title: settings.dataDir }, shortPath(settings.dataDir)),
                      h('button', { className: 'rl-btn rl-btn--sm rl-btn--quiet', onClick: () => api('/open', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ which: 'data' }) }).catch(() => {}) }, '打开'),
                    ),
                    h(
                      'div',
                      { className: 'rl-set-row' },
                      h('span', { className: 'rl-set-k' }, 'Obsidian'),
                      h('code', { className: 'rl-set-v', title: settings.vault }, shortPath(settings.vault)),
                      h('button', { className: 'rl-btn rl-btn--sm rl-btn--quiet', onClick: () => api('/open', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ which: 'vault' }) }).catch(() => {}) }, '打开'),
                    ),
                    h(
                      'div',
                      { className: 'rl-set-edit' },
                      h('input', {
                        className: 'rl-input rl-set-input',
                        value: vaultDraft,
                        placeholder: settings.vaultDetected,
                        'aria-label': 'Obsidian 库路径',
                        onChange: (e) => setVaultDraft(e.target.value),
                      }),
                      h(
                        'button',
                        {
                          className: 'rl-btn rl-btn--sm',
                          onClick: () => saveSettings({ vault: vaultDraft.trim() }),
                          disabled: vaultDraft.trim() === (settings.vault || ''),
                        },
                        '保存路径',
                      ),
                    ),
                    h('p', { className: 'rl-set-foot' }, `投影到 ${settings.subdir}，清空路径则回到自动探测。`),
                    h('p', { className: 'rl-set-foot' }, /* v1.1 #17 统计行 */ count ? count + ' 篇 · ' + bytes(totalBytes) : '本地库为空'),
                  )
                : null,
              openJobs
                ? h(
                    'div',
                    { className: 'rl-jobpop', id: 'rl-jobpop', role: 'dialog', 'aria-label': '处理中的链接' },
                    h(
                      'p',
                      { className: 'rl-jp-title' },
                      jobsActive ? `正在处理 ${jobsActive} 项` : '刚刚完成',
                    ),
                    jobs.length
                      ? h(
                          'ul',
                          null,
                          (() => {
                            // 排队/执行中的全量展示，只有终态才允许被挤掉（与宿主剪枝同一规则）
                            const live = jobs.filter((j) => j.status === 'running' || j.status === 'queued');
                            const done = jobs.filter((j) => j.status === 'done');
                            return [...live, ...done.slice(Math.max(0, done.length - 8 - live.length))];
                          })()
                            .map((j) =>
                              h(
                                'li',
                                { key: j.id, className: j.status === 'done' ? 'is-done' : '' },
                                h('i', { className: j.status === 'running' ? 'spin' : j.status === 'done' ? 'ok' : 'wait' }),
                                h(
                                  'div',
                                  null,
                                  h('b', null, j.title || j.label),
                                  h('span', null, j.status === 'running' ? j.step || '处理中' : j.status === 'done' ? '完成' : j.step || '排队中'),
                                ),
                              ),
                            ),
                        )
                      : h('p', { className: 'rl-jp-empty' }, '没有正在处理的任务'),
                  )
                : null,
            ),
          ),
        ),
        err
          ? h(
              'p',
              { className: 'rl-error' },
              err,
              h('button', { type: 'button', className: 'rl-x', onClick: () => setErr(''), 'aria-label': '关闭' }, h(CloseIcon)),
            )
          : null,
        h(
          'div',
          { className: 'rl-body' + (listMode === 'gallery' ? ' rl-body--gallery' : '') },
          // v1.1 #28：画廊模式全宽显示墙，列表与阅读区让位（设计稿 [data-view=grid] .read{display:none}）
          listMode === 'gallery'
            ? h(
                'div',
                { className: 'rl-gallery' },
                // 画廊里的选择条：与列表同一套选中集，操作按钮一致
                selMode
                  ? h(
                      'div',
                      { className: 'rl-selbar rl-selbar--gallery' },
                      h(
                        'label',
                        { className: 'rl-selall' },
                        h('input', {
                          type: 'checkbox',
                          checked: sel.size > 0 && sel.size === visible.length,
                          ref: (el) => {
                            if (el) el.indeterminate = sel.size > 0 && sel.size < visible.length;
                          },
                          onChange: (e) => (e.target.checked ? selectAllVisible() : clearSel()),
                          'aria-label': '全选',
                        }),
                        h('span', null, sel.size ? '已选 ' : '全选 '),
                        h('b', null, sel.size ? String(sel.size) : String(visible.length)),
                      ),
                      h('span', { className: 'rl-grow' }),
                      h('button', { className: 'rl-btn rl-btn--sm', onClick: batchTag, disabled: syncing }, '标签'),
                      h('button', { className: 'rl-btn rl-btn--sm', onClick: () => syncBatch(), disabled: syncing }, '同步'),
                      h('button', { className: 'rl-btn rl-btn--sm rl-btn--danger', onClick: deleteBatch, disabled: syncing }, '删除'),
                      // 与其他三个按钮同款（原来用 --quiet 显得像另一种控件）
                      h('button', { className: 'rl-btn rl-btn--sm', onClick: exitSel }, '取消'),
                    )
                  : null,
                h(
                  'div',
                  { className: 'rl-masonry' },
                  visible.map((it) =>
                    h(Tile, {
                      key: it.slug,
                      item: it,
                      selMode,
                      checked: sel.has(it.slug),
                      onToggle: toggleSel,
                      onOpen: (item) => {
                        // 量被点格子的矩形，供弹框 FLIP 入场与关闭回缩
                        const el = document.querySelector('.rl-tile[data-slug="' + item.slug + '"]');
                        const r = el ? el.getBoundingClientRect() : null;
                        setModalOrigin(r ? { left: r.left, top: r.top, width: r.width, height: r.height } : null);
                        setModalItem(item);
                      },
                    }),
                  ),
                ),
                visible.length === 0
                  ? h('p', { className: 'rl-gallery-empty' }, q.trim() ? '没搜到。换个词试试。' : '还没有收藏。')
                  : null,
              )
            : null,
          h(
            'div',
            { className: 'rl-list' + (selMode ? ' rl-list--sel' : '') },
            h(
              'div',
              { className: 'rl-scroll' },
              visible.length === 0
                ? h(
                    'p',
                    { className: 'rl-none' },
                    q.trim() ? '没搜到。换个词试试。' : filter === 'all' ? '还没有收藏。' : '这一档是空的。',
                  )
                : null,
              (listMode === 'day' ? groupBySaved(visible) : [{ items: visible }]).map(({ label, items: group }) =>
                h(React.Fragment, { key: label || 'all' },
                  label ? h('h3', { className: 'rl-day-heading' }, `${label} · ${group.length} 条`) : null,
                  group.map((it) => h(Card, {
                    key: it.slug,
                    item: it,
                    active: it.slug === active,
                    onPick: pick,
                    checked: sel.has(it.slug),
                    onToggle: toggleSel,
                    selMode,
                  })),
                ),
              ),
            ),
          ),
          // v1.1 #28：卡片弹框（画廊里点格子打开）
          modalItem
            ? h(CardModal, {
                item: modalItem,
                originRect: modalOrigin,
                onClose: () => {
                  setModalItem(null);
                  setModalOrigin(null);
                  // 焦点回到原格子
                  const back = document.querySelector('.rl-tile[data-slug="' + modalItem.slug + '"]');
                  if (back) back.focus();
                },
                onRead: (slug) => {
                  setModalItem(null);
                  setModalOrigin(null);
                  setActive(slug);
                  setListMode('list');
                },
                onEdit: (slug) => {
                  setModalItem(null);
                  setModalOrigin(null);
                  startEdit(slug);
                },
                onProject: project,
                busy: false,
                syncing,
              })
            : null,
          toast
            ? h(
                'div',
                { className: 'rl-toast is-on', role: 'status', 'aria-live': 'polite' },
                h('span', null, '已完成'),
                h('b', null, toast.title),
              )
            : null,
          h(Reader, {
            // 选中项已被删除/过滤掉时，active 还留着旧 slug；只用 activeItem 判定，避免右栏残留空壳纸面
            slug: activeItem ? active : null,
            previewAnnot: globalThis.SEED_ANNOT,
            item: activeItem,
            hasItems: visible.length > 0,
            onRefresh: refresh,
            onDelete: detach,
            onProject: project,
            onUnproject: unproject,
            onTags: saveTags,
            onRemoveAnnots: removeAnnots,
            editing: editing === active,
            draft,
            setDraft,
            onStartEdit: startEdit,
            onCancelEdit: () => {
              setEditing(null);
              setDraft(null);
            },
            saving,
            onFocusInput: focusInput,
            busy,
            syncing,
          }),
        ),
      );
    }

    function SidebarIcon() {
      return h(
        'span',
        { style: { display: 'inline-flex', width: 16, height: 16, alignItems: 'center', justifyContent: 'center' } },
        h(
          'svg',
          { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
          h('path', {
            d: 'M3 3.2A1.2 1.2 0 0 1 4.2 2h5.1L13 5.7v7.1A1.2 1.2 0 0 1 11.8 14H4.2A1.2 1.2 0 0 1 3 12.8V3.2Z',
            stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round',
          }),
          h('path', { d: 'M9 2v4h4', stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round' }),
          h('path', { d: 'M5.6 9.2h4.8M5.6 11.4h3.2', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
        ),
      );
    }

    /* ---------- 插件体 ---------- */

    function apply(ctx) {
      try {
        mountCss();
        if (ctx.effect) ctx.effect(() => () => unmountCss(), 'readlater: styles');

        ctx.slots.inject('main', () =>
          ctx.slots.register({ name: 'main', key: PANEL_ID, inject: () => ({}) }, Main),
        );

        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            { name: 'sidebar.panellist', id: PANEL_ID, order: 34, label: () => '稍后阅读' },
            SidebarIcon,
          ),
        );
      } catch (e) {
        // DEV-33：只打脱敏后的 message，不打整个对象
        console.error('[readlater] apply failed', String((e && e.message) || e).replace(/https?:\/\/\S+/g, (m) => m.split('?')[0]));
      }
    }

    exports.__test__ = { Card, Reader, Main, SidebarIcon, CSS, bytes, when, filterItems, isDirty, groupBySaved, MagazineView, DigestBlock };
    exports.PANEL_ID = PANEL_ID;
    exports.inject = ['slots'];
    exports.apply = apply;
    return module.exports;
  },
});
