/**
 * 在 Markdown 正文里插入 Obsidian 原生高亮与脚注（DEV-21）。
 *
 * 坐标系问题：标注锚在「渲染页的纯文本偏移」，而这里面对的是「body.html → Markdown」的结果，
 * 偏移完全不通。所以不信任 start/end，改用 quote + 前后文在 Markdown 里重新定位
 * （与 annotations.js#resolveAnchor 同一套三级策略，只是目标文本换成了 Markdown）。
 *
 * 插入顺序：从后往前，避免前面的插入让后面的偏移失效。
 */

/** 在 haystack 里定位 needle，优先用上下文夹住，其次要求唯一。返回 {start,end} 或 null */
function locate(haystack, quote, prefix, suffix) {
  const q = String(quote || '');
  if (!q) return null;

  // 1) 上下文夹住（最稳：正文里同一句出现多次时也能分清）
  const withCtx = String(prefix || '') + q + String(suffix || '');
  if ((prefix || suffix) && withCtx.length > q.length) {
    const at = haystack.indexOf(withCtx);
    if (at >= 0) {
      const start = at + String(prefix || '').length;
      return { start, end: start + q.length };
    }
  }

  // 2) 引文唯一
  const first = haystack.indexOf(q);
  if (first < 0) return null;
  if (haystack.indexOf(q, first + 1) < 0) return { start: first, end: first + q.length };

  // 3) 出现多次又没有上下文可用 → 放弃，交给「标注」段兜底（不猜）
  return null;
}

/**
 * 给 Markdown 正文加高亮/脚注。
 * 返回 { md, applied: [{ index, n, hasNote }], unresolved: [{ index, quote }] }
 *   applied 里 n 是脚注编号（从 1 起，只给有批注的编号）
 */
export function applyAnnotations(md, annots = []) {
  const src = String(md || '');
  const list = (annots || []).filter((a) => a && a.quote);
  if (!src || !list.length) {
    return { md: src, applied: [], unresolved: list.map((a, i) => ({ index: i, quote: a.quote })) };
  }

  // 先全部定位，再过掉区间互相重叠的（保留前面那条）
  const hits = [];
  list.forEach((a, index) => {
    if (a.orphaned) return; // 已知失效的不再尝试
    const pos = locate(src, a.quote, a.prefix, a.suffix);
    if (!pos) return;
    hits.push({ index, annot: a, ...pos });
  });
  hits.sort((x, y) => x.start - y.start);
  const kept = [];
  for (const h of hits) {
    const prev = kept[kept.length - 1];
    if (prev && h.start < prev.end) continue; // 重叠：跳过，不产生嵌套 ==
    kept.push(h);
  }

  // 编号只给有批注的
  let n = 0;
  const applied = [];
  const inserts = [];
  for (const h of kept) {
    const hasNote = !!String(h.annot.note || '').trim();
    const label = hasNote ? '[' + '^' + (++n) + ']' : '';
    inserts.push({ at: h.end, text: '==' + label });
    inserts.push({ at: h.start, text: '==' });
    applied.push({ index: h.index, n: hasNote ? n : 0, hasNote });
  }

  // 从后往前插
  inserts.sort((x, y) => y.at - x.at || (x.text.length - y.text.length));
  let out = src;
  for (const ins of inserts) out = out.slice(0, ins.at) + ins.text + out.slice(ins.at);

  const unresolved = list
    .map((a, index) => ({ a, index }))
    .filter(({ index }) => !applied.some((x) => x.index === index))
    .map(({ a, index }) => ({ index, quote: a.quote, orphaned: !!a.orphaned }));

  return { md: out, applied, unresolved };
}

/** 生成脚注定义（Obsidian 原生语法），只给有批注的。 */
export function footnoteDefs(annots, applied) {
  const lines = [];
  for (const ap of applied) {
    if (!ap.hasNote) continue;
    const a = annots[ap.index];
    const text = String(a.note || '').trim().replace(/\n+/g, ' ');
    if (text) lines.push('[^' + ap.n + ']: ' + text);
  }
  return lines;
}
