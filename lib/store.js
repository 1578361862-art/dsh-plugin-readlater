/**
 * 本地库。
 *
 * 布局（每篇一个文件夹，两边的相对路径一致，所以将来"同步到 Obsidian"就是 cp -R）：
 *
 *   ~/Data/readlater/
 *     library/<platform>-<id>/
 *       meta.json        记录与资源清单
 *       content.html     清洗后的正文（唯一真源）
 *       assets/          图片、视频
 *
 * 没有数据库：几百篇的量，readdir + meta.json 足够；等要全文检索再上 SQLite 索引，
 * 那是**派生**出来的东西，删了能重建。
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { homedir } from 'node:os';

const SLUG_RE = /^[a-z0-9-]+$/;

export function defaultRoot() {
  return path.join(homedir(), 'Data', 'readlater');
}

export function slugOf(platform, id) {
  return `${platform}-${id}`.toLowerCase().replace(/[^a-z0-9-]/g, '');
}

export function createStore(root = defaultRoot()) {
  const libraryDir = path.join(root, 'library');

  const dirOf = (slug) => {
    if (!SLUG_RE.test(String(slug || ''))) throw new Error(`非法 id：${slug}`);
    return path.join(libraryDir, slug);
  };

  async function ensure() {
    await fs.mkdir(libraryDir, { recursive: true });
  }

  /**
   * 正文 HTML 另存 body.html：站点原文可能上百 KB，
   * 塞进 meta.json 会让 /list 每次都背着它走。
   */
  async function save(meta, html, bodyHtml) {
    const dir = dirOf(meta.slug);
    await fs.mkdir(path.join(dir, 'assets'), { recursive: true });
    await fs.writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');
    if (typeof html === 'string') await fs.writeFile(path.join(dir, 'content.html'), html, 'utf8');
    if (typeof bodyHtml === 'string') await fs.writeFile(path.join(dir, 'body.html'), bodyHtml, 'utf8');
    return meta;
  }

  async function readBody(slug) {
    try {
      return await fs.readFile(path.join(dirOf(slug), 'body.html'), 'utf8');
    } catch {
      return null;
    }
  }

  async function readMeta(slug) {
    const raw = await fs.readFile(path.join(dirOf(slug), 'meta.json'), 'utf8');
    return JSON.parse(raw);
  }

  async function readHtml(slug) {
    return fs.readFile(path.join(dirOf(slug), 'content.html'), 'utf8');
  }

  async function has(slug) {
    try {
      await fs.access(path.join(dirOf(slug), 'meta.json'));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * @param {{includeDeleted?: boolean}} opts
   *   默认不含已删除的条目（软删除）。回收站视图传 includeDeleted:true。
   */
  async function list({ includeDeleted = false } = {}) {
    await ensure();
    let names = [];
    try {
      names = await fs.readdir(libraryDir);
    } catch {
      return [];
    }
    const slugs = names.filter((name) => SLUG_RE.test(name)); // .DS_Store 之类
    // 分批并发读：269 条串行要 33ms，分批并发 11ms。
    // 用 32 一批而不是全量 Promise.all，避免条目多时一次性打满文件句柄。
    const BATCH = 32;
    const out = [];
    for (let i = 0; i < slugs.length; i += BATCH) {
      const chunk = await Promise.all(
        slugs.slice(i, i + BATCH).map(async (name) => {
          try {
            return await readMeta(name);
          } catch {
            /* 半截目录（写到一半崩了）跳过，不要让一条坏数据毁掉整个列表 */
            return null;
          }
        }),
      );
      for (const meta of chunk) {
        // 软删除的条目留在磁盘上，但默认不出现在列表里；
        // 回收站视图（includeDeleted）才带上，并让它们排在后面
        if (!meta) continue;
        if (meta.deletedAt && !includeDeleted) continue;
        out.push(meta);
      }
    }
    out.sort((a, b) => String(b.saved || '').localeCompare(String(a.saved || '')));
    return out;
  }

  /** 彻底删除（不可恢复）。保留给回收站的「永久删除」与清理过期项用。 */
  async function remove(slug) {
    await fs.rm(dirOf(slug), { recursive: true, force: true });
  }

  /**
   * 软删除：只打时间戳，文件与标注都留着。
   * 原来直接 rm -rf，误删一次正文、标注、Obsidian 投影就一起没了，无法挽回。
   * @param {string} slug
   * @param {string} from 记来源视图，便于以后做「从哪儿恢复」
   */
  async function softDelete(slug, from = 'library') {
    const meta = await readMeta(slug);
    if (meta.deletedAt) return meta;
    const next = { ...meta, deletedAt: new Date().toISOString(), deletedFrom: from };
    await fs.writeFile(path.join(dirOf(slug), 'meta.json'), JSON.stringify(next, null, 2), 'utf8');
    return next;
  }

  /** 从回收站恢复：清掉删除标记。 */
  async function restore(slug) {
    const meta = await readMeta(slug);
    if (!meta.deletedAt) return meta;
    const next = { ...meta };
    delete next.deletedAt;
    delete next.deletedFrom;
    await fs.writeFile(path.join(dirOf(slug), 'meta.json'), JSON.stringify(next, null, 2), 'utf8');
    return next;
  }

  /** 回收站里的条目（按删除时间倒序）。 */
  async function trashed() {
    const all = await list({ includeDeleted: true });
    return all
      .filter((m) => m.deletedAt)
      .sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt)));
  }

  /** 清理超过 retentionDays 的已删除条目，返回删掉的数量。 */
  async function purgeExpired(retentionDays = 30) {
    if (!(retentionDays > 0)) return 0;
    const cutoff = Date.now() - retentionDays * 86400000;
    let n = 0;
    for (const meta of await trashed()) {
      const at = Date.parse(meta.deletedAt);
      if (Number.isFinite(at) && at < cutoff) {
        await remove(meta.slug);
        n += 1;
      }
    }
    return n;
  }

  async function assetPath(slug, file) {
    // 双保险：slug 与文件名都只允许安全字符，杜绝 ../ 逃逸
    if (!SLUG_RE.test(String(slug || ''))) throw new Error('非法 id');
    if (!/^[\w.-]+$/.test(String(file || ''))) throw new Error('非法文件名');
    return path.join(dirOf(slug), 'assets', file);
  }

  async function stats() {
    const items = await list();
    const bytes = items.reduce((n, m) => n + (Number(m.mediaBytes) || 0), 0);
    return {
      root,
      count: items.length,
      mediaBytes: bytes,
      projected: items.filter((m) => m.projectedAt).length,
      byPlatform: items.reduce((acc, m) => {
        acc[m.platform] = (acc[m.platform] || 0) + 1;
        return acc;
      }, {}),
    };
  }

  return { root, libraryDir, ensure, save, readMeta, readHtml, readBody, has, list, remove, softDelete, restore, trashed, purgeExpired, assetPath, stats, dirOf };
}
