/**
 * 纯正文指纹（正文版本号）。
 *
 * 为什么要单独一个：现有的 contentHash 混了 title/desc/tags/assets，
 * 改个标题也会被当成「正文变了」，标注跟着被误判错位。
 * 这个只覆盖正文纯文本，与标注锚定坐标系完全一致。
 *
 * 与 bodyTextOf 共用一套文本提取规则——两边不一致会让指纹对不上。
 */

import { createHash } from 'node:crypto';
import { bodyTextOf } from './body-text.js';

/**
 * @param {string} html  渲染后的正文 HTML（content.html 或 body.html 均可）
 * @returns {string}     16 位十六进制；空正文返回空串（空也算一个确定状态）
 */
export function bodyRevisionOf(html) {
  const text = bodyTextOf(html);
  if (!text) return '';
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/** 判断两个正文版本是否不同（空版本视为未知，不判为变化）。 */
export function revisionChanged(before, after) {
  if (!before || !after) return false;
  return String(before) !== String(after);
}
