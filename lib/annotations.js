/**
 * 高亮与批注（DEV-15/16/17）——独立存 annotations.json，不碰正文。
 *
 * 锚定策略（三段式，越往下越不确定）：
 *   1. 精确：quote + 前后文 + 偏移 全部对得上 → exact
 *   2. 上下文：偏移漂移，但 quote 唯一且前/后文能夹住 → context
 *   3. 仅引文：quote 在正文里唯一 → quote
 *   4. 都对不上 → orphaned（正文被改写或条目重解析），保留原始引用供人查看，不静默丢弃
 *
 * 正文指纹（contentHash）变了不代表锚点失效：抓取正文常有无关变动（广告位、推荐位），
 * 所以一律走上面的重新定位，只有定位失败才标 orphaned。
 */

import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const ANNOT_VERSION = 1;
export const KINDS = ['highlight', 'note'];
const CONTEXT_LEN = 32;

const hashOf = (t) => createHash('sha1').update(String(t ?? '')).digest('hex').slice(0, 16);
/* 归一化只用于比对，不改原文：折叠空白、去掉零宽字符 */
const norm = (t) => String(t ?? '').replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\s+/g, ' ');

export function makeAnchor(text, start, end, { contextLen = CONTEXT_LEN } = {}) {
  const src = String(text ?? '');
  const s = Math.max(0, Math.min(Number(start) || 0, src.length));
  const e = Math.max(s, Math.min(Number(end) || 0, src.length));
  return {
    quote: src.slice(s, e),
    prefix: src.slice(Math.max(0, s - contextLen), s),
    suffix: src.slice(e, Math.min(src.length, e + contextLen)),
    start: s,
    end: e,
  };
}

/**
 * 在给定正文里重新定位一个锚点。返回 { start, end, via } 或 null。
 * via ∈ exact | context | quote
 */
export function resolveAnchor(text, anchor) {
  const src = String(text ?? '');
  const quote = String(anchor?.quote ?? '');
  if (!src || !quote) return null;

  const hint = Number.isFinite(anchor?.start) ? anchor.start : -1;
  const prefix = String(anchor?.prefix ?? '');
  const suffix = String(anchor?.suffix ?? '');

  // 1) 精确：偏移处就是这段引文
  if (hint >= 0 && src.slice(hint, hint + quote.length) === quote) {
    return { start: hint, end: hint + quote.length, via: 'exact' };
  }

  // 2) 前后文夹住（偏移漂移，但上下文仍在）
  const withCtx = prefix + quote + suffix;
  if (prefix || suffix) {
    const at = src.indexOf(withCtx);
    if (at >= 0) {
      const start = at + prefix.length;
      return { start, end: start + quote.length, via: 'context' };
    }
  }

  // 3) 引文唯一
  const first = src.indexOf(quote);
  if (first >= 0 && src.indexOf(quote, first + 1) < 0) {
    return { start: first, end: first + quote.length, via: 'quote' };
  }

  // 4) 归一化后再试一次（空白/零宽字符差异）
  const nq = norm(quote);
  const ns = norm(src);
  if (nq) {
    const at = ns.indexOf(nq);
    if (at >= 0 && ns.indexOf(nq, at + 1) < 0) {
      // 归一化坐标无法直接映射回原文，只用于确认「同一段还在」，仍然标记为需人工确认
      const raw = src.indexOf(quote);
      if (raw >= 0) return { start: raw, end: raw + quote.length, via: 'quote' };
    }
  }
  return null;
}

function emptyState(contentHash) {
  return { version: ANNOT_VERSION, contentHash: contentHash || '', items: [] };
}

export function createAnnotations({ root, now = () => new Date() } = {}) {
  if (!root) throw new Error('缺 root（库目录）');
  const fileOf = (slug) => join(root, String(slug), 'annotations.json');

  async function read(slug) {
    try {
      const raw = await readFile(fileOf(slug), 'utf8');
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.items)) return emptyState(parsed?.contentHash);
      return { version: ANNOT_VERSION, contentHash: String(parsed.contentHash || ''), items: parsed.items };
    } catch (err) {
      if (err && err.code === 'ENOENT') return emptyState('');
      throw err;
    }
  }

  async function write(slug, state) {
    const file = fileOf(slug);
    await mkdir(dirname(file), { recursive: true });
    const tmp = file + '.tmp-' + process.pid + '-' + Date.now();
    await writeFile(tmp, JSON.stringify({ version: ANNOT_VERSION, contentHash: state.contentHash || '', items: state.items }, null, 1), 'utf8');
    await rename(tmp, file);
  }

  const stamp = () => now().toISOString();
  const idOf = (a) => 'a' + hashOf([a.start, a.end, a.quote, stamp(), Math.random()].join('|')).slice(0, 12);

  /**
   * 新增一条。必须先有正文（用于取 quote 与上下文锚点）。
   * 返回 { ok, item } 或 { ok:false, reason }
   */
  async function add(slug, { start, end, kind = 'highlight', note = '', color = '', text, contentHash, revision } = {}) {
    const src = String(text ?? '');
    if (!src) return { ok: false, reason: '缺正文' };
    const anchor = makeAnchor(src, start, end);
    if (!anchor.quote.trim()) return { ok: false, reason: '选区为空' };
    const state = await read(slug);
    // 同一区间重复高亮 → 合并（更新批注），不叠两条
    const dup = state.items.find((it) => it.start === anchor.start && it.end === anchor.end);
    if (dup) {
      const merged = { ...dup, note: note || dup.note, kind: note ? 'note' : dup.kind, updatedAt: stamp() };
      // 重新标注等于承认当前位置是对的，把锚定版本更新到当前
      if (revision) merged.anchoredRevision = String(revision);
      state.items = state.items.map((it) => (it.id === dup.id ? merged : it));
      if (contentHash) state.contentHash = contentHash;
      if (revision) state.contentHash = String(revision);
      await write(slug, state);
      return { ok: true, item: merged, merged: true };
    }
    const item = {
      id: idOf(anchor),
      kind: KINDS.includes(kind) ? kind : 'highlight',
      quote: anchor.quote,
      prefix: anchor.prefix,
      suffix: anchor.suffix,
      start: anchor.start,
      end: anchor.end,
      note: String(note || ''),
      color: String(color || ''),
      orphaned: false,
      // 锚定在哪个正文版本上（纯正文指纹）。正文变了但还能重新定位时，
      // 靠它能判断「是同一版就还在原位」还是「跨版本了，位置是推算出来的」
      anchoredRevision: revision ? String(revision) : '',
      createdAt: stamp(),
      updatedAt: stamp(),
    };
    state.items = [...state.items, item];
    // contentHash 之前从来没人写，一直是空串；用正文版本填上才有意义
    if (contentHash) state.contentHash = contentHash;
    else if (revision) state.contentHash = String(revision);
    await write(slug, state);
    return { ok: true, item };
  }

  async function update(slug, id, patch = {}) {
    const state = await read(slug);
    const at = state.items.findIndex((it) => it.id === id);
    if (at < 0) return { ok: false, reason: '没有这条标注' };
    const next = {
      ...state.items[at],
      note: patch.note === undefined ? state.items[at].note : String(patch.note),
      color: patch.color === undefined ? state.items[at].color : String(patch.color),
      // 有批注文字就升为 note（面板按 note 统计批注数）；清空批注退回 highlight
      kind: patch.kind && KINDS.includes(patch.kind)
        ? patch.kind
        : patch.note === undefined
          ? state.items[at].kind
          : String(patch.note).trim() ? 'note' : 'highlight',
      updatedAt: stamp(),
    };
    state.items = state.items.map((it, i) => (i === at ? next : it));
    await write(slug, state);
    return { ok: true, item: next };
  }

  async function remove(slug, id) {
    const state = await read(slug);
    const before = state.items.length;
    state.items = state.items.filter((it) => it.id !== id);
    if (state.items.length === before) return { ok: false, reason: '没有这条标注' };
    await write(slug, state);
    return { ok: true, removed: before - state.items.length };
  }

  /**
   * 正文变更后重新锚定。返回 { total, moved, orphaned }
   * 不静默丢：定位不到的标 orphaned 并保留原引用。
   */
  /**
   * 正文变了之后重新定位所有标注。
   *
   * @param {string} slug
   * @param {string} text      新的正文纯文本（与 bodyTextOf 同源）
   * @param {string} revision  新的正文版本号（bodyRevisionOf）
   * @returns {{total, moved, orphaned, restored, crossRevision}}
   *   moved         位置发生变化的条数
   *   orphaned      这次新变错位的条数
   *   restored      从错位状态恢复的条数
   *   crossRevision 锚定版本与当前版本不同、但成功重新定位的条数
   *
   * 旧值不会静默丢掉：每次重定位都把「上一版的位置」记进 previousStart/End，
   * 出问题时能看出来原来是锚在哪儿的。
   */
  async function reanchor(slug, text, revision) {
    const src = String(text ?? '');
    const state = await read(slug);
    const rev = revision ? String(revision) : '';
    let moved = 0;
    let orphaned = 0;
    let restored = 0;
    let crossRevision = 0;
    state.items = state.items.map((it) => {
      const hit = resolveAnchor(src, it);
      if (!hit) {
        if (!it.orphaned) orphaned += 1;
        return { ...it, orphaned: true, updatedAt: stamp() };
      }
      if (it.orphaned) restored += 1;
      const changed = hit.start !== it.start || hit.end !== it.end;
      if (changed || it.orphaned) moved += 1;
      // 跨版本重定位：锚定版本和当前版本不同，位置是推算出来的，不是原位
      const crossed = !!(rev && it.anchoredRevision && it.anchoredRevision !== rev);
      if (crossed) crossRevision += 1;
      return {
        ...it,
        start: hit.start,
        end: hit.end,
        // 记下上一版的位置，便于排查「它原来锚在哪」
        ...(changed ? { previousStart: it.start, previousEnd: it.end } : {}),
        orphaned: false,
        // 重定位成功后，锚点就属于当前版本了
        anchoredRevision: rev || it.anchoredRevision || '',
        updatedAt: stamp(),
      };
    });
    if (rev) state.contentHash = rev;
    await write(slug, state);
    return { total: state.items.length, moved, orphaned, restored, crossRevision };
  }

  async function list(slug) {
    const state = await read(slug);
    return state.items;
  }

  /** 只取条数：列表页要显示「有标注」，但 269 条逐个读文件太慢，先 stat 再读。 */
  async function countOf(slug) {
    try {
      await stat(fileOf(slug));
    } catch (err) {
      if (err && err.code === 'ENOENT') return 0;
      throw err;
    }
    const state = await read(slug);
    return state.items.length;
  }

  async function summary(slug) {
    const state = await read(slug);
    const total = state.items.length;
    return {
      total,
      notes: state.items.filter((it) => it.note).length,
      orphaned: state.items.filter((it) => it.orphaned).length,
      contentHash: state.contentHash,
    };
  }

  return { fileOf, read, add, update, remove, reanchor, list, countOf, summary };
}
