/**
 * 小红书适配器。
 *
 * 为什么必须走浏览器（2026-11 实测，见 scripts/xhs.mjs 头注释）：
 *   裸 note URL 一律被风控 —— curl 404 / error_code 300031；
 *   无登录无头 Chrome 报 300012「当前网络存在风险」。
 *   只有 App/网页**分享出来的**链接带 xsec_token，那个 token 就足够匿名读全文。
 *
 * 所以这里的职责很窄：拿一条带 token 的 URL，开无头 Chrome，读 __INITIAL_STATE__，
 * 把图/视频抓下来。判断"能不能读"不在这里，在 waitFor 的超时里。
 */

import fs from 'node:fs';
import path from 'node:path';
import { withSession } from './browser.js';
import { download, sniffExt, extFromMime, extOfUrl, UA_DESKTOP } from './media.js';
import { safeLogValue } from './redact.js';

export { sniffExt, extFromMime, extOfUrl };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 读笔记页里的 __INITIAL_STATE__。字段名跟着小红书内部结构走，改版时会失效。 */
const EXTRACT = `(() => {
  const s = window.__INITIAL_STATE__ || {};
  const dm = (s.note && s.note.noteDetailMap) || {};
  const k = Object.keys(dm).find((x) => dm[x] && dm[x].note);
  if (!k) return null;
  const n = dm[k].note;
  // 空壳（被踢回发现页时 noteDetailMap["undefined"] 就是个空对象）不算命中，
  // 否则 waitFor 立刻返回，URL 还没跳走，后面就判不出"被墙"。
  if (!n || !n.noteId) return null;
  if (!n.title && !n.desc && !(n.imageList || []).length) return null;
  return {
    id: n.noteId,
    title: n.title || '',
    desc: n.desc || '',
    type: n.type || 'normal',
    time: n.time || null,
    ipLocation: n.ipLocation || null,
    user: { name: n.user?.nickname || '', id: n.user?.userId || '' },
    interact: {
      liked: n.interactInfo?.likedCount || '',
      collected: n.interactInfo?.collectedCount || '',
      comment: n.interactInfo?.commentCount || '',
      share: n.interactInfo?.shareCount || '',
    },
    tags: (n.tagList || []).map((t) => t.name).filter(Boolean),
    images: (n.imageList || []).map((i) => ({
      w: i.width || 0, h: i.height || 0,
      url: i.urlDefault || i.urlPre || i.url || '',
    })).filter((i) => i.url),
    video: n.video ? {
      duration: n.video.capa?.duration ?? null,
      cover: n.video.image?.thumbnailFileid || null,
      url: n.video.media?.stream?.h264?.[0]?.masterUrl || null,
    } : null,
    comments: (dm[k].comments?.list || []).slice(0, 20).map((c) => ({
      user: c.userInfo?.nickname || '', text: c.content || '', likeCount: c.likeCount || 0,
    })),
  };
})()`;

/** 一次求值同时拿笔记与页面文案，省一半往返；也为"立刻识别登录墙"提供依据。 */
/** 只看 pathname：被踢走时会被重定向到 /404 或 /explore，
 *  而 redirectPath 这类查询参数里往往还原样带着笔记 id，不能用整条 URL 判断。 */
function isKicked(finalUrl, noteIdHint) {
  if (!noteIdHint) return false;
  let pathname = '';
  try {
    pathname = new URL(String(finalUrl)).pathname;
  } catch {
    return false;
  }
  if (/^\/404(\/|$)/.test(pathname)) return true;
  return !pathname.includes(String(noteIdHint));
}

const POLL = `(() => {
  const n = ${EXTRACT};
  return JSON.stringify({ n, t: (document.body.innerText || '').slice(0, 240) });
})()`;

/**
 * 打开笔记页并读出结构化数据。
 * @returns {Promise<{note: object, finalUrl: string}>}
 */
export async function readNote(url, { profileDir, timeoutMs = 30000, log = () => {}, noteIdHint = '' } = {}) {
  return withSession({ profileDir, log }, async (page) => {
    await page.open(url, { ua: UA_DESKTOP, platform: 'MacIntel' });
    // 轮询：拿到笔记就停；一旦认出登录墙也立刻停，不白等到超时
    const deadline = Date.now() + timeoutMs;
    let note = null;
    let pageText = '';
    while (Date.now() < deadline) {
      await sleep(900);
      let parsed = {};
      try {
        parsed = JSON.parse(String((await page.evaluate(POLL)) || '{}'));
      } catch {
        parsed = {};
      }
      note = parsed.n || null;
      pageText = String(parsed.t || '');
      if (note) break;
      // 匿名页的 DOM 里永远有登录面板文案，拿它当"被墙"信号会误杀每一条。
      // 唯一可靠的信号是 URL —— 被踢回发现页时不再带笔记 id。
      const here = (await page.url()) || '';
      if (isKicked(here, noteIdHint)) break;
    }
    const finalUrl = (await page.url()) || url;
    if (!note) {
      // 被墙的指纹（2026-11-09 实测）：
      //   1. URL 被踢回 /explore，不再带笔记 id
      //   2. noteDetailMap 只剩一个 "undefined" 空壳
      //   3. 正文是「登录后推荐更懂你的笔记 / 手机号登录 / 获取验证码」
      // 注意：匿名页导航里本来就写着「登录」两个字，不能拿它当信号。
      const kicked = isKicked(finalUrl, noteIdHint);
      if (kicked) {
        const err = new Error('小红书要求登录/验证（笔记页被踢回发现页）');
        err.throttled = true;
        throw err;
      }
      if (/暂时无法浏览|笔记不存在|已删除|内容无法查看|该笔记已被/.test(pageText)) {
        throw new Error('笔记不可见（可能已删除或设为私密）');
      }
      // DEV-33：finalUrl 是带 xsec_token 的分享链，直接拼进错误会随日志漏出去。
      // 报错只需要「停在哪」，不需要 token——路径部分足够定位。
      let where = '';
      try {
        const u = new URL(finalUrl);
        where = u.origin + u.pathname;
      } catch {
        where = '(地址无法解析)';
      }
      throw new Error(`笔记内容为空（token 可能已过期）。停在：${where}`);
    }
    return { note, finalUrl };
  });
}

/**
 * 把笔记里的图片（和可选视频）落到 assets/，返回清单。
 * 单张失败不算整体失败：记到 failed 里，正文仍然可用。
 */
export async function saveAssets(note, dir, { wantVideo = false, maxVideoBytes = 300 * 1024 * 1024, log = () => {} } = {}) {
  const assets = [];
  const failed = [];
  fs.mkdirSync(dir, { recursive: true });

  for (let i = 0; i < (note.images?.length || 0); i += 1) {
    const img = note.images[i];
    const stem = `img-${String(i + 1).padStart(2, '0')}`;
    try {
      const { buf, contentType } = await download(img.url, { ua: UA_DESKTOP, referer: 'https://www.xiaohongshu.com/' });
      const ext = sniffExt(buf) || extFromMime(contentType) || extOfUrl(img.url);
      const file = `${stem}${ext}`;
      fs.writeFileSync(path.join(dir, file), buf);
      assets.push({ file, bytes: buf.length, kind: 'image', mime: contentType || null, w: img.w, h: img.h });
      log(`img ${i + 1}/${note.images.length} ${Math.round(buf.length / 1024)}KB ${ext}`);
    } catch (err) {
      failed.push({ url: img.url, error: String(err?.message || err) });
      log(`img ${i + 1} 失败：${safeLogValue(err)}`);
    }
  }

  if (note.video) {
    if (!wantVideo) {
      assets.push({ file: null, kind: 'video', url: note.video.url, duration: note.video.duration, skipped: 'not-downloaded' });
    } else if (!note.video.url) {
      failed.push({ url: null, error: '没有可直接下载的视频地址（可能是分片流）' });
    } else {
      try {
        const { buf, contentType } = await download(note.video.url, { ua: UA_DESKTOP, referer: 'https://www.xiaohongshu.com/' });
        if (buf.length > maxVideoBytes) {
          assets.push({ file: null, kind: 'video', url: note.video.url, duration: note.video.duration, skipped: 'too-large', bytes: buf.length });
        } else {
          const ext = sniffExt(buf) || extFromMime(contentType) || '.mp4';
          const file = `video${ext}`;
          fs.writeFileSync(path.join(dir, file), buf);
          assets.push({ file, bytes: buf.length, kind: 'video', mime: contentType || null, duration: note.video.duration });
          log(`video ${Math.round(buf.length / 1024)}KB ${ext}`);
        }
      } catch (err) {
        failed.push({ url: note.video.url, error: String(err?.message || err) });
        log(`video 失败：${safeLogValue(err)}`);
      }
    }
  }

  return { assets, failed };
}
