#!/usr/bin/env node
/**
 * 重新渲染所有已存文章的阅读页。
 *
 * 为什么需要：`content.html` 是渲染时把 CSS 一起写进去的整页，
 * 改排版模板不会自动影响旧文章。导入/收藏之后改过样式就跑一遍。
 *
 *   node scripts/rerender.mjs [--dry-run] [--derive] [--no-reanchor]
 *
 * 只读本地（body.html + meta.json），不联网、不碰 Obsidian。
 *
 * 关于标注（DEV-22）：重渲染会改正文的字符布局，而高亮与批注锚在「渲染页纯文本的偏移」上。
 * 不重映射的话，跑一次 rerender 就会把好好的高亮全变成「可能错位」。
 * 所以每篇渲染完都会拿新正文跑一遍 reanchor——它按 quote + 前后文重新定位，
 * 能找回的自动归位，真找不回的才标 orphaned。
 */
import { createStore } from '../lib/store.js';
import { renderNote } from '../lib/render.js';
import { deriveBlocks, blocksText } from '../lib/blocks.js';
import { createAnnotations } from '../lib/annotations.js';
import { bodyTextOf } from '../lib/body-text.js';

const dry = process.argv.includes('--dry-run');
// --derive：给"按站点 HTML 渲染"的旧文章补一份纯文本块（一次性迁移）
const derive = process.argv.includes('--derive');
// 明确关掉重映射（只想看纯渲染结果时用）
const reanchor = !process.argv.includes('--no-reanchor');

const store = createStore();
const annotations = createAnnotations({ root: store.libraryDir });
const items = await store.list();

let n = 0;
let n2 = 0;
let failed = 0;
let annDocs = 0;
let annMoved = 0;
let annOrphaned = 0;

for (const meta of items) {
  try {
    const body = meta.hasBody ? (await store.readBody(meta.slug)) || '' : '';
    let target = meta;
    if (derive && body && !meta.edited && !(meta.blocks || []).length) {
      const blocks = deriveBlocks(meta, body);
      if (blocks.length) {
        target = {
          ...meta,
          blocks,
          text: [meta.title, blocksText(blocks, 2000), (meta.tags || []).join(' ')].filter(Boolean).join('\n'),
        };
      }
    }
    const html = renderNote(target, { bodyHtml: body });
    if (!dry) await store.save(target, html, body || undefined);

    // 标注重映射：用刚渲染出的 html 取纯文本（与 iframe 内同一套规则）
    if (reanchor) {
      const count = await annotations.countOf(meta.slug).catch(() => 0);
      if (count > 0) {
        annDocs += 1;
        if (!dry) {
          const r = await annotations.reanchor(meta.slug, bodyTextOf(html));
          annMoved += r.moved;
          annOrphaned += r.orphaned;
        }
      }
    }

    if (target !== meta) n2 += 1;
    n += 1;
  } catch (err) {
    failed += 1;
    console.error(`✗ ${meta.slug}: ${err?.message || err}`);
  }
}

const annTail = reanchor
  ? `；${annDocs} 篇有标注（归位 ${annMoved} 条，新错位 ${annOrphaned} 条）`
  : '；跳过了标注重映射';
console.log(
  `${dry ? '将重渲染' : '已重渲染'} ${n} 篇${derive ? `（其中 ${n2} 篇补了纯文本块）` : ''}${failed ? `，失败 ${failed}` : ''}${annTail}`,
);
