/**
 * 取「渲染页正文的纯文本」，服务端版（DEV-22）。
 *
 * 必须和 lib/annot-client.js 里的 textNodes() 用同一套规则：
 * 拼 body 下所有文本节点的 nodeValue，跳过 SCRIPT/STYLE/NOSCRIPT。
 * 两边规则一旦不同，标注偏移就会整体偏，重映射会把好好的高亮标成错位。
 */

import { parseHTML } from 'linkedom';

const SKIP = /^(SCRIPT|STYLE|NOSCRIPT)$/;

/**
 * @param {string} html  完整的 content.html（整页，含 <head> 与内联样式）
 * @returns {string}     与浏览器端一致的正文纯文本
 */
export function bodyTextOf(html) {
  const src = String(html || '');
  if (!src) return '';
  // 统一包一层完整的 <html><body>：linkedom 对片段式输入不建 document.body，
  // 直接 parse 半截 HTML 会得到空串——那会让 reanchor 把所有标注误判成错位。
  // 已带 <html>/<body> 的输入包一层也无害（浏览器解析时会忽略多余标签）。
  const { document } = parseHTML('<html><body>' + src + '</body></html>');
  const body = document.body;
  if (!body) return '';
  const parts = [];
  const walk = (el) => {
    for (const child of Array.from(el.childNodes || [])) {
      if (child.nodeType === 3) {
        if (child.nodeValue) parts.push(String(child.nodeValue));
      } else if (child.nodeType === 1) {
        if (SKIP.test(child.tagName || '')) continue;
        walk(child);
      }
    }
  };
  walk(body);
  return parts.join('');
}
