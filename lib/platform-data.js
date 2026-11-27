/**
 * 平台私有数据归一（platformData）。
 *
 * 问题：小红书专有的 ipLocation / stats / authorId 直接摊在 meta 顶层，
 * 每加一个平台就往顶层加字段，schema 会一直膨胀，且没有版本号可供后续迁移。
 *
 * 改成 { platform, v, [platform]: raw }——新平台只要加一个键，顶层不动。
 *
 * 旧的顶层字段**继续写**（不删），因为投影、客户端、已有 269 篇数据都在用；
 * 过渡期两边并存，读的时候优先 platformData。
 */

export const PLATFORM_DATA_VERSION = 1;

/** 各平台从原始数据里抽哪些字段进 platformData。 */
const EXTRACTORS = {
  xhs: (raw) => ({
    authorId: raw.authorId || '',
    ipLocation: raw.ipLocation || '',
    stats: raw.stats || null,
  }),
  wechat: (raw) => ({ siteName: raw.siteName || '' }),
  zhihu: () => ({}),
  douyin: () => ({}),
};

/**
 * 把平台私有字段包进 platformData。
 * @param {string} platform
 * @param {object} raw 原始的平台数据（可以就是 meta 本身）
 * @returns {{platform: string, v: number, [key: string]: any}|null} 没有可存的东西时返回 null
 */
export function platformDataOf(platform, raw = {}) {
  const id = String(platform || '');
  if (!id) return null;
  const pick = EXTRACTORS[id];
  const fields = pick ? pick(raw || {}) : {};
  // 空值不算数据，别在 meta 里留一堆空对象
  const hasSomething = Object.values(fields).some((v) => {
    if (v === null || v === undefined || v === '') return false;
    if (Array.isArray(v)) return v.length > 0;
    if (typeof v === 'object') return Object.keys(v).length > 0;
    return true;
  });
  if (!hasSomething) return null;
  return { platform: id, v: PLATFORM_DATA_VERSION, [id]: fields };
}

/** 读：优先 platformData，回退到老的顶层字段（兼容 269 篇既有数据）。 */
export function platformFieldOf(meta, field) {
  const pdv = meta && meta.platformData;
  if (pdv && pdv[field] !== undefined) return pdv[field];
  if (pdv && pdv[pdv.platform] && pdv[pdv.platform][field] !== undefined) return pdv[pdv.platform][field];
  return meta ? meta[field] : undefined;
}
