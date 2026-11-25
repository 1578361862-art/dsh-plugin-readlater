/* 高亮与批注：注入到 /view/<slug> iframe 内运行（同源 script，非内联）。
   只做三件事：读已存标注并还原、把选区变成标注、把改动写回 API。
   不引任何第三方、不 eval、不改原文 DOM 结构（只在文本节点外包 <span>）。 */
(function () {
  'use strict';
  if (window.__rlAnnot) return;
  window.__rlAnnot = true;

  var slug = decodeURIComponent((location.pathname.split('/view/')[1] || '').split('?')[0]);
  if (!slug) return;
  var API = '/readlater/api/annotations/' + encodeURIComponent(slug);

  /* ---------- 文本坐标：把 DOM 里的字符偏移映射到 Range ---------- */
  function textNodes(root) {
    var out = [];
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var n;
    while ((n = walker.nextNode())) {
      if (!n.nodeValue) continue;
      var p = n.parentNode;
      if (!p || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(p.nodeName)) continue;
      out.push(n);
    }
    return out;
  }
  function offsetOf(nodes, node, offset) {
    var acc = 0;
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i] === node) return acc + offset;
      acc += nodes[i].nodeValue.length;
    }
    return -1;
  }
  function rangeAt(nodes, start, end) {
    var acc = 0, s = null, e = null;
    for (var i = 0; i < nodes.length; i++) {
      var len = nodes[i].nodeValue.length;
      if (s === null && acc + len > start) s = { node: nodes[i], off: start - acc };
      if (e === null && acc + len >= end) { e = { node: nodes[i], off: end - acc }; break; }
      acc += len;
    }
    if (!s || !e) return null;
    var r = document.createRange();
    try { r.setStart(s.node, s.off); r.setEnd(e.node, e.off); } catch (err) { return null; }
    return r;
  }

  /* ---------- 渲染：用 span 包住区间（不重建 DOM） ---------- */
  function paint(item) {
    if (item.orphaned) return;
    var nodes = textNodes(document.body);
    var range = rangeAt(nodes, item.start, item.end);
    if (!range) return;
    var span = document.createElement('span');
    span.className = 'rl-hl' + (item.note ? ' rl-hl--note' : '');
    span.setAttribute('data-annot', item.id);
    if (item.color) span.style.backgroundColor = item.color;
    try { range.surroundContents(span); } catch (err) { return; } // 跨元素节点时放弃，不破坏结构
    span.addEventListener('click', function (ev) {
      ev.stopPropagation();
      openPopover(span, item);
    });
  }

  function clearPainted() {
    var list = document.querySelectorAll('span.rl-hl');
    for (var i = 0; i < list.length; i++) {
      var sp = list[i];
      var parent = sp.parentNode;
      if (!parent) continue;
      while (sp.firstChild) parent.insertBefore(sp.firstChild, sp);
      parent.removeChild(sp);
      parent.normalize();
    }
  }

  /* ---------- 批注浮层 ---------- */
  var pop = null;
  function closePopover() {
    if (pop && pop.parentNode) pop.parentNode.removeChild(pop);
    pop = null;
  }
  function openPopover(anchorEl, item) {
    closePopover();
    pop = document.createElement('div');
    pop.className = 'rl-annot-pop';
    var ta = document.createElement('textarea');
    ta.className = 'rl-annot-input';
    ta.placeholder = '写点批注…';
    ta.value = item.note || '';
    var row = document.createElement('div');
    row.className = 'rl-annot-row';
    var save = document.createElement('button');
    save.textContent = '保存批注';
    save.className = 'rl-annot-btn rl-annot-btn--main';
    var del = document.createElement('button');
    del.textContent = '删除';
    del.className = 'rl-annot-btn';
    var quote = document.createElement('p');
    quote.className = 'rl-annot-quote';
    quote.textContent = item.quote.slice(0, 60);
    row.appendChild(del);
    row.appendChild(save);
    pop.appendChild(quote);
    pop.appendChild(ta);
    pop.appendChild(row);
    document.body.appendChild(pop);

    var rect = anchorEl.getBoundingClientRect();
    var top = rect.bottom + window.scrollY + 8;
    var left = Math.max(8, Math.min(rect.left + window.scrollX, document.documentElement.clientWidth - 280));
    pop.style.top = top + 'px';
    pop.style.left = left + 'px';
    ta.focus();

    save.onclick = function () {
      call('PATCH', '/' + encodeURIComponent(item.id), { note: ta.value }).then(function () {
        item.note = ta.value;
        if (anchorEl) anchorEl.classList.toggle('rl-hl--note', !!ta.value);
        closePopover();
        notify();
      });
    };
    del.onclick = function () {
      call('DELETE', '/' + encodeURIComponent(item.id)).then(function () {
        clearPainted();
        state.items = state.items.filter(function (x) { return x.id !== item.id; });
        state.items.forEach(paint);
        closePopover();
        notify();
      });
    };
  }

  /* ---------- API ---------- */
  function call(method, suffix, body) {
    return fetch(API + (suffix || ''), {
      method: method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    }).then(function (r) { return r.json(); });
  }

  var state = { items: [] };
  function notify() {
    try {
      parent.postMessage({ type: 'readlater:annot', slug: slug, count: state.items.length }, '*');
    } catch (e) { /* 不在 iframe 里 */ }
  }

  function load() {
    return call('GET').then(function (r) {
      if (r && r.ok) {
        state.items = r.items || [];
        state.items.forEach(paint);
        notify();
      }
    }).catch(function () { /* 离线也不影响阅读 */ });
  }

  /* ---------- 选区 → 新标注 ---------- */
  document.addEventListener('mouseup', function () {
    var sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    var text = String(sel);
    if (!text.trim()) return;
    var range = sel.getRangeAt(0);
    var nodes = textNodes(document.body);
    var start = offsetOf(nodes, range.startContainer, range.startOffset);
    var end = offsetOf(nodes, range.endContainer, range.endOffset);
    if (start < 0 || end <= start) return;
    call('POST', '', { start: start, end: end }).then(function (r) {
      if (!r || !r.ok) return;
      state.items = state.items.filter(function (x) { return x.id !== r.item.id; });
      state.items.push(r.item);
      clearPainted();
      state.items.forEach(paint);
      notify();
      sel.removeAllRanges();
    }).catch(function () {});
  });

  document.addEventListener('scroll', closePopover, { passive: true });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closePopover(); });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', load);
  else load();
})();
