/**
 * 资产清单升级：order / sha1 / role。
 *
 * 问题：现在资产只是 {file, bytes, kind, mime}，顺序靠数组下标隐式表达，
 * 文件名 img-01 又硬编码了序号——删掉一张图之后，后面的序号不会重排，
 * 「第几张」和「叫什么」就对不上了。
 *
 * 现在补三个字段：
 *   order  显式顺序（删图后重排，权威来源）
 *   sha1   内容指纹（同图去重、缓存失效、防串图）
 *   role   cover/body/video/audio（封面与正文图不再是同一种东西）
 */

import { createHash } from 'node:crypto';

/** 从文件名与 kind 推断 role（老数据迁移用）。 */
export function roleOf(asset, index = 0) {
  const kind = String(asset && asset.kind || '');
  if (kind === 'video') return 'video';
  if (kind === 'audio') return 'audio';
  // 第一张图当封面，这也是画廊与投影里缩略图的取法
  return index === 0 ? 'cover' : 'body';
}

export function sha1Of(buf) {
  return createHash('sha1').update(buf).digest('hex');
}

/**
 * 归一化一份资产清单：补 order/sha1/role，并按 order 重排。
 * 已有 sha1 的保留（不重算，避免读全部文件）。
 * @param {Array} assets
 * @param {(file:string)=>Promise<Buffer|null>} [readFile] 提供则补齐缺失的 sha1
 */
export async function normalizeAssets(assets, readFile = null) {
  const list = Array.isArray(assets) ? assets.filter((a) => a && a.file) : [];
  // 先按原有顺序定 order（老数据没有 order，就按数组下标）
  const withOrder = list.map((a, i) => ({
    ...a,
    order: Number.isInteger(a.order) ? a.order : i,
    role: a.role || roleOf(a, i),
  }));
  withOrder.sort((x, y) => x.order - y.order);
  // 重排后把 order 压实成 0..n-1，避免删图留下空洞
  const out = [];
  for (let i = 0; i < withOrder.length; i += 1) {
    const a = { ...withOrder[i], order: i };
    if (!a.role) a.role = roleOf(a, i);
    if (!a.sha1 && readFile) {
      try {
        const buf = await readFile(a.file);
        if (buf) a.sha1 = sha1Of(buf);
      } catch {
        /* 文件不在就算了，不阻塞 */
      }
    }
    out.push(a);
  }
  return out;
}

/** 取封面：优先 role=cover，回退到第一张图。 */
export function coverOf(assets) {
  const list = Array.isArray(assets) ? assets.filter((a) => a && a.file) : [];
  return list.find((a) => a.role === 'cover') || list.find((a) => a.kind === 'image') || null;
}

/**
 * 删掉某个资产后重排（供删图功能用）。
 * 关键：删掉封面后，下一张图要顶上成为新封面，不能留着一个没有 cover 的清单。
 */
export function removeAsset(assets, file) {
  const list = Array.isArray(assets) ? assets.filter((a) => a && a.file && a.file !== file) : [];
  const reordered = list.map((a, i) => ({ ...a, order: i }));
  // 没有任何 cover 时，把第一张图提为封面
  const hasCover = reordered.some((a) => a.role === 'cover');
  if (!hasCover) {
    const firstImage = reordered.find((a) => (a.kind || 'image') === 'image');
    if (firstImage) firstImage.role = 'cover';
  }
  return reordered.map((a) => ({ ...a, role: a.role || roleOf(a, a.order) }));
}
