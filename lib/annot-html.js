/**
 * 把标注高亮注入到已渲染的 HTML 里（弹框用）。
 *
 * 为什么不直接对 HTML 做字符串替换：引文可能跨越内联标签（<strong>/<em>），
 * 字符串替换会切断标签。这里用 linkedom 走文本节点，按节点区间包 <mark>。
 *
 * 找不到的引文不硬插——留在右侧批注栏里显示（与投影侧同一条原则：不猜位置）。
 */

import { parseHTML } from 'linkedom';

const escAttr = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** 收集 body 下的文本节点（跳过 script/style），并记录它们在纯文本里的区间。 */
function collectTextNodes(root) {
  const nodes = [];
  let pos = 0;
  const walk = (el) => {
    for (const child of Array.from(el.childNodes || [])) {
      if (child.nodeType === 3) {
        const text = String(child.nodeValue || '');
        if (!text) continue;
        nodes.push({ node: child, start: pos, end: pos + text.length, text });
        pos += text.length;
      } else if (child.nodeType === 1) {
        if (/^(SCRIPT|STYLE|NOSCRIPT)$/i.test(child.tagName || '')) continue;
        walk(child);
      }
    }
  };
  walk(root);
  return { nodes, total: pos };
}

/**
 * @param {string} html  已渲染的正文 HTML
 * @param {Array} annots 标注（quote/note/orphaned/id）
 * @returns {{html:string, placed:string[]}} placed 是成功落到正文的 annot id
 */
export function annotateHtml(html, annots = []) {
  const src = String(html || '');
  const list = (annots || []).filter((a) => a && a.quote && !a.orphaned);
  if (!src || !list.length) return { html: src, placed: [] };

  const { document } = parseHTML('<html><body>' + src + '</body></html>');
  const body = document.body;
  const { nodes, total } = collectTextNodes(body);
  if (!total) return { html: src, placed: [] };

  const flat = nodes.map((n) => n.text).join('');

  // 先定位（引文唯一才认，重复的不猜）
  const hits = [];
  for (const a of list) {
    const q = String(a.quote);
    const at = flat.indexOf(q);
    if (at < 0) continue;
    if (flat.indexOf(q, at + 1) >= 0) continue; // 出现多次 → 跳过，交给右侧栏
    hits.push({ annot: a, start: at, end: at + q.length });
  }
  hits.sort((x, y) => x.start - y.start);

  // 去掉重叠（保留靠前的），避免嵌套 mark
  const kept = [];
  for (const h of hits) {
    const prev = kept[kept.length - 1];
    if (prev && h.start < prev.end) continue;
    kept.push(h);
  }
  if (!kept.length) return { html: src, placed: [] };

  // 编号只给有批注的，按正文顺序
  let num = 0;
  const numOf = new Map();
  for (const h of kept) if (String(h.annot.note || '').trim()) numOf.set(h.annot.id, ++num);

  // 每个区间可能跨多个文本节点：逐节点取交集包 mark，序号加在最后一段
  const perNode = new Map(); // node -> [{s,e,annot,isLast}]
  for (const h of kept) {
    const hitNodes = nodes.filter((n) => n.end > h.start && n.start < h.end);
    hitNodes.forEach((n, i) => {
      const s = Math.max(h.start, n.start) - n.start;
      const e = Math.min(h.end, n.end) - n.start;
      if (e <= s) return;
      if (!perNode.has(n.node)) perNode.set(n.node, []);
      perNode.get(n.node).push({ s, e, annot: h.annot, isLast: i === hitNodes.length - 1 });
    });
  }

  // 从后往前改每个文本节点（避免前面插入影响后面偏移）
  for (const [node, ranges] of perNode) {
    ranges.sort((a, b) => b.s - a.s);
    for (const r of ranges) {
      const full = String(node.nodeValue || '');
      const before = full.slice(0, r.s);
      const mid = full.slice(r.s, r.e);
      const after = full.slice(r.e);
      const mark = document.createElement('mark');
      mark.setAttribute('data-annot', String(r.annot.id));
      mark.textContent = mid;
      const n = numOf.get(r.annot.id);
      if (r.isLast && n) {
        const sup = document.createElement('span');
        sup.setAttribute('class', 'rl-msup');
        sup.textContent = String(n);
        mark.appendChild(sup);
      }
      const afterNode = document.createTextNode(after);
      node.parentNode.insertBefore(afterNode, node.nextSibling);
      node.parentNode.insertBefore(mark, afterNode);
      node.parentNode.insertBefore(document.createTextNode(before), mark);
    }
    node.parentNode.removeChild(node);
  }

  return { html: body.innerHTML, placed: kept.map((h) => h.annot.id) };
}
