/**
 * 稍后阅读 — 宿主半侧。
 *
 * 浏览器做不了的事都在这里：
 *   - 展开分享短链、认平台（CORS 挡着浏览器）
 *   - 开无头 Chrome 读小红书笔记（需要真实浏览器环境）
 *   - 把图片视频抓到 ~/Data/readlater
 *   - 提供 /view 与 /asset 两个同源路由，给面板里的 iframe 用
 *
 * 浏览器半侧在 lib/client.js，只通过 /readlater/api/* 访问这里。
 */

import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { homedir } from 'node:os';
import { createStore, slugOf, defaultRoot } from './store.js';
import { normalize, canonicalUrlOf } from './normalize.js';
import { project, unproject, writeIndex, resolveVault, contentHash as baseHash, projectionHashOf, shortId, fileNameOf } from './project.js';
import { createThrottle } from './throttle.js';
import { createIngest, SUPPORTED, INGESTABLE, nowIso } from './ingest.js';
import { ruleOf, registry as ruleRegistry, applyVerification, verifyFromJson } from './rules.js';
import { safeLogValue, redactPath } from './redact.js';
import { renderNote } from './render.js';
import { deriveBlocks, normalizeBlocks, blocksText } from './blocks.js';
import { mdToHtml, htmlToMd, mdText } from './md.js';
import { readSettings, writeSettings } from './settings.js';
import { runLlmPoc } from './llm-poc.js';
import { createDigestTasks } from './digest-tasks.js';
import { createAnalyzer, CATEGORIES, levelOf as evidenceLevelOf } from './digest-analysis.js';
import { validateAnalysisRecord, commitAnalysisRecord } from './digest-gate.js';
import { createDigestion } from './digestion.js';
import { createAnnotations } from './annotations.js';
import { annotateHtml } from './annot-html.js';
import { bodyTextOf } from './body-text.js';
import { bodyRevisionOf } from './body-revision.js';
import { articleEntry, createMagazine, githubRefs } from './magazine.js';

/** Cordis 插件名。 */
export const name = 'readlater';

/** 需要 Web 服务器的具名路由表。 */
export const inject = ['webServer', 'llm'];

const PREFIX = '/readlater/api';
const PLATFORM_LABEL = { xhs: '小红书', wechat: '微信公众号', zhihu: '知乎', douyin: '抖音' };
const MIME = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.m4a': 'audio/mp4',
};

const send = (res, code, obj) => {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
};

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 2e6) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

/** 任何一步都不许无限等：超时就报错，队列继续往下走。 */
/** 给全文检索用的纯文本；只是索引料，不参与展示。 */
/** 读 rules-check 结论并套到规则表上；文件不存在/坏了都静默跳过。 */
function loadRuleVerification(file) {
  try {
    const raw = readFileSync(file, 'utf8');
    const verify = verifyFromJson(JSON.parse(raw));
    if (verify) applyVerification(verify);
  } catch {
    /* 没跑过自检，保持全部可用 */
  }
}

export function apply(ctx) {
  const store = createStore(process.env.READLATER_ROOT || defaultRoot());
  // DEV-12：启动时套用 rules-check 的结论——自检失败的站点从「能抓」里摘掉。
  // 读不到文件就什么都不改（本地没录 fixture 时不能把站点全关了）。
  loadRuleVerification(path.join(store.root, 'rules-check.json'));
  const profileDir = path.join(store.root, 'profile');
  let radarSource;
  let magazineState = 'waiting';
  const magazine = createMagazine({
    root: path.join(store.root, 'reports', 'weekly-magazine'),
    articles: async () => {
      const items = await store.list();
      const cards = [];
      // Only the currently saved body is used; original articles are never fetched here.
      for (const meta of items) {
        const html = await store.readBody(meta.slug);
        const edited = typeof meta.md === 'string' && meta.md.trim() ? meta.md
          : Array.isArray(meta.blocks) ? blocksToMd(meta.blocks) : '';
        const original = html ? htmlToMd(html) : '';
        const effective = edited || original;
        cards.push(articleEntry(meta, { text: mdText(effective, 1200), markdown: effective }));
      }
      return cards;
    },
    repositories: () => radarSource.repositories(),
    projects: async () => {
      const file = path.join(process.env.DSH_PROJECT_STUDIO_DATA_DIR || path.join(homedir(), 'Data', 'dsh-project-studio'), 'projects.json');
      try {
        const { state } = JSON.parse(await fs.readFile(file, 'utf8'));
        return (Array.isArray(state?.projects) ? state.projects : []).filter((project) => !project.archived && project.name)
          .map(({ name, desc, docs }) => ({ name, description: desc, repos: githubRefs((Array.isArray(docs) ? docs : []).map((doc) => doc.deployment?.repoUrl).join(' ')) }));
      } catch {
        return [];
      }
    },
  });
  /* ---------- 收藏消化（v2.1 T-07/T-08/T-09）：独立任务体系，不复用采集队列 ---------- */
  const digestTasks = createDigestTasks({ root: store.root });
  // 消化状态独立层：suggested/selected 分离，D24 保护（digestion.js）
  const digestion = createDigestion({ root: store.root });
  const annotations = createAnnotations({ root: store.libraryDir });
  let digestAnalyzer = null; // 惰性：ctx.llm 可用才建
  let digestAnalyzerRoute = '';
  const getDigestAnalyzer = () => {
    const llm = ctx.llm || (typeof ctx.get === 'function' ? ctx.get('llm') : undefined);
    if (!llm) return null;
    // 不指定具体模型：跟随宿主当前默认模型（agentDefaultModel.currentSelection）。
    const selection = typeof ctx.get === 'function' ? ctx.get('agentDefaultModel')?.currentSelection?.() : undefined;
    const provider = selection?.provider;
    const model = selection?.model;
    if (!provider || !model) return null;
    const route = provider + '\n' + model;
    if (!digestAnalyzer || digestAnalyzerRoute !== route) {
      digestAnalyzer = createAnalyzer({ root: store.root, llm, provider, model });
      digestAnalyzerRoute = route;
    }
    return digestAnalyzer;
  };
  /** scopeSnapshot 构建器：全库 meta → 证据分级 → 快照冻结。 */
  const buildScope = async (scopeType) => {
    const items = await store.list();
    const slugs = [];
    for (const m of items) {
      const bodyHtml = m.hasBody ? (await store.readBody(m.slug)) || '' : '';
      const text = [m.title, m.desc, String(m.text || '')].filter(Boolean).join(' ');
      const level = evidenceLevelOf(String(text).length);
      slugs.push({ sourceId: m.slug, contentHash: m.contentHash || '', evidenceLevel: level, inputChars: String(text).length, title: m.title || '', text, url: m.canonicalUrl || m.url || '' });
    }
    return { from: items.length ? String(items[items.length - 1].saved || '').slice(0, 10) : '', to: items.length ? String(items[0].saved || '').slice(0, 10) : '', scopeType, slugs, total: slugs.length };
  };
  /** 汇总任务的批执行器：Map 阶段逐条分析。 */
  const digestExecutor = async ({ batch, task }) => {
    const an = getDigestAnalyzer();
    if (!an) throw new Error('llm 服务或默认模型不可用——汇总暂不能执行');
    const metas = await store.list();
    const bySlug = new Map(metas.map((m) => [m.slug, m]));
    let analyzed = 0, reused = 0, failed = 0;
    for (const sourceId of batch.slugs) {
      const m = bySlug.get(sourceId);
      if (!m) continue;
      const bodyHtml = m.hasBody ? (await store.readBody(m.slug)) || '' : '';
      const edited = typeof m.md === 'string' && m.md.trim() ? m.md : '';
      const text = edited || [m.title, m.desc].filter(Boolean).join(' ');
      // 带上批注数：有批注的条目模型判什么都会被覆盖成 distill（人工信号优先）
      let annotationCount = 0;
      try { annotationCount = (await annotations.summary(sourceId)).total || 0; } catch { /* 没有标注文件就是 0 */ }
      const r = await an.analyzeOne({ sourceId, title: m.title || '', text: mdText(text, 1500), url: m.canonicalUrl || m.url || '', evidenceLevel: m.evidenceLevel || evidenceLevelOf(String(text).length), taskId: task.taskId, contentHash: m.contentHash, annotationCount });
      if (r.skip) continue;
      if (r.failed) failed += 1; else if (r.cached) reused += 1; else analyzed += 1;
      // 统一闸口：过校验才保留（T-09/D21）——analyzeOne 已走闸口语义，这里复验一次
      const gate = validateAnalysisRecord(r.record, { categories: CATEGORIES });
      if (gate.ok === false) { failed += 1; continue; }
      // 建议写入消化层：有 selectedAction 或已完成时由 digestion 内部拒绝（D24）
      if (r.record?.output?.suggestedAction) {
        await digestion.applySuggestion(sourceId, r.record.output.suggestedAction).catch(() => {});
      }
    }
    return { summary: { analyzed, reused, failed } };
  };
  // 启动清扫：上次宿主死亡遗留的 running → interrupted
  void digestTasks.recover().catch(() => {});
  if (typeof ctx.inject === 'function') {
    ctx.inject(['githubRadarMagazine'], (scope) => {
      const radar = scope.get?.('githubRadarMagazine') ?? scope.githubRadarMagazine;
      if (typeof radar?.repositories !== 'function') return;
      radarSource = radar;
      const run = () => {
        magazineState = 'publishing';
        void magazine.publish().then(
          () => { if (radarSource === radar) magazineState = 'ready'; },
          () => { if (radarSource === radar) magazineState = 'retrying'; },
        );
      };
      const start = setTimeout(run, 1000);
      const timer = setInterval(run, 5 * 60_000);
      start.unref?.();
      timer.unref?.();
      return () => {
        clearTimeout(start);
        clearInterval(timer);
        if (radarSource === radar) { radarSource = undefined; magazineState = 'waiting'; }
      };
    });
  }

  // 平台级刹车：微信的冷却状态落盘在数据目录里，重启不清零
  const throttle = createThrottle({ file: path.join(store.root, 'state', 'throttle.json'), label: '微信' });

  /** 串行队列：同时只跑一个链接，状态给面板轮询。 */
  const queue = { pending: 0, busy: false, current: null, lastError: null };
  /**
   * 任务清单。面板靠它画"处理中"列表：排队、进行到哪一步、完成了几条。
   * 数量上限（20）与完成保留期（60 秒）**只作用于终态历史**：
   * queued / running 的任务永不清理——积压超过 20 条时，前面的排队任务不能被挤掉。
   */
  const jobs = [];
  const JOB_KEEP = 20;
  const JOB_DONE_TTL = 60_000;
  let jobSeq = 0;

  const pruneJobs = () => {
    const t = Date.now();
    for (let i = jobs.length - 1; i >= 0; i -= 1) {
      const j = jobs[i];
      if (j.status === 'done' || j.status === 'failed') {
        if (t - (j.finishedAt || j.at) > JOB_DONE_TTL) jobs.splice(i, 1);
      }
    }
    // 只对终态条目做数量裁剪：从队头开始丢最旧的 done/failed，
    // 直到终态数量 ≤ JOB_KEEP。queued/running 一条不动。
    const finalStates = jobs.filter((j) => j.status === 'done' || j.status === 'failed');
    let excess = finalStates.length - JOB_KEEP;
    if (excess > 0) {
      for (let i = 0; i < jobs.length && excess > 0; i += 1) {
        const j = jobs[i];
        if (j.status === 'done' || j.status === 'failed') {
          jobs.splice(i, 1);
          excess -= 1;
          i -= 1; // splice 后补偿下标
        }
      }
    }
  };

  const activeJobs = () => jobs.filter((j) => j.status === 'queued' || j.status === 'running');
  let currentJobId = null;
  const ingestImpl = createIngest({
    store,
    throttle,
    profileDir,
    progress: (p) => {
      queue.current = p;
      const job = jobs.find((j) => j.id === currentJobId);
      if (job && p?.step) job.step = p.step;
    },
  });
  let chain = Promise.resolve();

  const enqueue = (fn, job) => {
    queue.pending += 1;
    const run = chain.then(async () => {
      queue.pending -= 1;
      queue.busy = true;
      if (job) {
        job.status = 'running';
        job.startedAt = Date.now();
        job.step = '准备中';
        currentJobId = job.id;
      }
      try {
        const out = await fn();
        if (job) {
          job.status = 'done';
          job.step = '完成';
          job.finishedAt = Date.now();
          job.title = out?.record?.title || job.label;
        }
        return out;
      } catch (err) {
        if (job) {
          job.status = 'failed';
          job.step = String(err?.message || err).slice(0, 60);
          job.finishedAt = Date.now();
        }
        throw err;
      } finally {
        queue.busy = false;
        queue.current = null;
        currentJobId = null;
        pruneJobs();
      }
    });
    // 队列不能因为一条失败就断掉
    chain = run.catch(() => {});
    return run;
  };

  /** 抓一篇小红书：解析 → 落资产 → 渲染 → 存盘。 */
  /** 把一篇投到 vault，并把投影信息写回 meta。 */
  async function projectOne(slug) {
    const meta = await store.readMeta(slug);
    const body = meta.hasBody ? (await store.readBody(slug)) || '' : '';
    const r = await project(meta, body, { libraryDir: store.libraryDir, annotations: await annotations.list(meta.slug) });
    if (r.conflict) {
      // 用户手改过 vault 笔记：不覆盖、不更新指纹，标记冲突供面板提示
      const flagged = { ...meta, projectionConflict: true };
      await store.save(flagged);
      return { ...r, conflict: true, record: flagged };
    }
    // 指纹来自实际写入 vault 的内容（含同长度替换）；project 抛错时 meta 完全不动
    const next = {
      ...meta,
      projectedAt: nowIso(),
      projectedHash: r.projectionHash,
      projectionHash: r.projectionHash,
      projectionConflict: false,
    };
    await store.save(next);
    return { ...r, record: next };
  }

  /** 索引始终按"当前所有已投影条目"重建，不维护增量。 */
  async function rebuildIndex() {
    const items = (await store.list())
      .filter((m) => m.projectedAt)
      .sort((a, b) => String(b.projectedAt).localeCompare(String(a.projectedAt)));
    return writeIndex(items);
  }

/** 块 → md（迁移旧数据用）。 */
const blocksToMd = (blocks) => (blocks || []).map((b) => {
  if (b.type === 'img') return b.file ? '![](assets/' + b.file + ')' : '';
  if (b.type === 'h') return '## ' + String(b.text || '').trim();
  if (b.type === 'quote') return '> ' + String(b.text || '').trim();
  return String(b.text || '').trim();
}).filter(Boolean).join('\n\n');

/** 编辑器打开时拿到的 md：有 md 用 md，否则把旧块换算一份。 */
async function loadDoc(slug) {
  const { meta, blocks, edited } = await loadBlocks(slug);
  const md = typeof meta.md === 'string' && meta.md.trim() ? meta.md : blocksToMd(blocks);
  return { meta, md, edited };
}

/** 保存整篇：html（来自所见即所得）或 md 都收，落盘成 md 后重渲染。 */
async function saveDoc(slug, payload, title) {
  const { meta, bodyHtml } = await loadBlocks(slug);
  const md = typeof payload.md === 'string' ? payload.md : htmlToMd(payload.html || '');
  const next = {
    ...meta,
    md,
    blocks: null,
    edited: true,
    title: String(title || meta.title || '').trim() || meta.title,
    updated: nowIso(),
  };
  next.text = [next.title, mdText(md, 2000), (next.tags || []).join(' ')].filter(Boolean).join('\n');
  next.contentHash = contentHashOf(next, bodyHtml);
  let reprojected = false;
  if (next.projectedAt) {
    try {
      const pr = await project(next, bodyHtml, { libraryDir: store.libraryDir, annotations: await annotations.list(next.slug) });
      if (pr.conflict) {
        // 手改保护：不覆盖用户笔记，保留本地编辑并标记待同步
        next.projectionConflict = true;
        reprojected = false;
      } else {
        // 成功才更新投影指纹（来自实际写入 vault 的内容）
        next.projectedHash = pr.projectionHash;
        next.projectionHash = pr.projectionHash;
        next.projectionConflict = false;
        next.projectedAt = nowIso();
        reprojected = true;
      }
    } catch {
      // 重投失败：本地编辑保留、旧 vault 笔记保留，面板会因 contentHash !== projectedHash 显示「有更新」
      reprojected = false;
    }
  }
  const rendered = renderNote(next, { bodyHtml });
  await store.save(next, rendered, next.hasBody ? bodyHtml : undefined);
  // 编辑正文同样会让标注漂移：拿刚渲染出的页面重算正文版本并重定位
  let annots = null;
  try {
    const count = await annotations.countOf(slug).catch(() => 0);
    if (count > 0) annots = await annotations.reanchor(slug, bodyTextOf(rendered), bodyRevisionOf(rendered));
  } catch {
    /* 重定位失败不该让保存失败 */
  }
  await rebuildIndex();
  return { slug, edited: true, reprojected, annotations: annots };
}
  /** blocks 也算内容：编辑过的文章要能和投影里的版本比对出差异 */
  const contentHashOf = (meta, bodyHtml) =>
    `${baseHash(meta, bodyHtml)}:${JSON.stringify(meta.blocks || null).length}:${(meta.md || '').length}`;

  /** 读取/生成块（不改盘）：编辑器打开时先看一份可编辑的草稿 */
  async function loadBlocks(slug) {
    const meta = await store.readMeta(slug);
    const bodyHtml = meta.hasBody ? (await store.readBody(slug)) || '' : '';
    const stored = Array.isArray(meta.blocks) && meta.blocks.length ? meta.blocks : null;
    return {
      meta,
      bodyHtml,
      blocks: stored || deriveBlocks(meta, bodyHtml),
      edited: !!meta.edited,
    };
  }

  /** 保存编辑结果：写回块、重渲染、必要时重投。 */
  async function saveBlocks(slug, rawBlocks, title) {
    const { meta, bodyHtml } = await loadBlocks(slug);
    const known = (meta.assets || []).filter((a) => a.kind === 'image' && a.file).map((a) => a.file);
    const blocks = normalizeBlocks(rawBlocks, known);

    const next = {
      ...meta,
      blocks,
      edited: true,
      title: String(title || meta.title || '').trim() || meta.title,
      updated: nowIso(),
    };
    next.text = [next.title, blocksText(blocks, 2000), (next.tags || []).join(' ')]
      .filter(Boolean)
      .join('\n');
    next.contentHash = contentHashOf(next, bodyHtml);

    let reprojected = false;
    if (next.projectedAt) {
      try {
        const pr = await project(next, bodyHtml, { libraryDir: store.libraryDir, annotations: await annotations.list(next.slug) });
        if (pr.conflict) {
          next.projectionConflict = true;
          reprojected = false;
        } else {
          next.projectedHash = pr.projectionHash;
          next.projectionHash = pr.projectionHash;
          next.projectionConflict = false;
          next.projectedAt = nowIso();
          reprojected = true;
        }
        await rebuildIndex();
      } catch (err) {
        // 重投失败：本地编辑与上次成功投影都保留，列表显示「有更新」
        console.error('[readlater] 编辑已存，但重投失败', safeLogValue(err, homedir()));
      }
    }

    await store.save(next, renderNote(next, { bodyHtml }), next.hasBody ? bodyHtml : undefined);
    return { record: next, reprojected };
  }

/** 写标签：重渲染 + 已投影的顺手重投。返回更新后的 meta（带 _reprojected 标记）。 */
  async function applyTags(slug, nextTags) {
    const meta = await store.readMeta(slug);
    const tags = [...new Set((nextTags || []).map((t) => String(t || '').trim()).filter(Boolean))].slice(0, 20);
    const next = { ...meta, tags, updated: nowIso() };
    const bodyHtml = next.hasBody ? (await store.readBody(slug)) || '' : '';
    next.contentHash = contentHashOf(next, bodyHtml);

    let reprojected = false;
    if (next.projectedAt) {
      try {
        const pr = await project(next, bodyHtml, { libraryDir: store.libraryDir, annotations: await annotations.list(next.slug) });
        if (pr.conflict) {
          next.projectionConflict = true;
          reprojected = false;
        } else {
          next.projectedHash = pr.projectionHash;
          next.projectionHash = pr.projectionHash;
          next.projectionConflict = false;
          next.projectedAt = nowIso();
          reprojected = true;
        }
      } catch (err) {
        console.error('[readlater] 标签已存，但重投失败', safeLogValue(err, homedir()));
      }
    }
    await store.save(next, renderNote(next, { bodyHtml }), next.hasBody ? bodyHtml : undefined);
    return { ...next, _reprojected: reprojected };
  }

  const handler = async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const route = url.pathname.slice(PREFIX.length);

    try {
      if (req.method === 'GET' && (route === '/magazine' || route.startsWith('/magazine/'))) {
        const connection = ctx.get?.('connection');
        if (typeof connection?.admit !== 'function') return send(res, 503, { ok: false, error: '收藏杂志需要宿主连接服务' });
        const admission = connection.admit(req);
        if (admission && 'rejection' in admission) return send(res, admission.rejection, { ok: false, error: '请从 Harness 内打开报告' });
        if (route === '/magazine') return send(res, 200, { ok: true, state: magazineState, editions: await magazine.archive() });
        const edition = await magazine.issue(route.slice('/magazine/'.length));
        return edition ? send(res, 200, { ok: true, edition }) : send(res, 404, { ok: false, error: '期刊不存在' });
      }

      /* ---------- 消化状态（v2.1 T-13/T-14）：suggested/selected 分离 ---------- */
      if (route === '/digestions' && req.method === 'GET') {
        const all = await digestion.all();
        const counts = Object.values(all).reduce((acc, s) => {
          const k = s.status || 'pending';
          acc[k] = (acc[k] || 0) + 1;
          return acc;
        }, {});
        return send(res, 200, { ok: true, states: all, counts });
      }
      if (route === '/digestions/select' && req.method === 'POST') {
        const body = await readJson(req);
        try {
          const state = await digestion.selectAction(String(body?.sourceId || ''), String(body?.action || ''));
          return send(res, 200, { ok: true, state });
        } catch (err) { return send(res, 400, { ok: false, error: String(err?.message || err) }); }
      }
      if (route === '/digestions/done' && req.method === 'POST') {
        const body = await readJson(req);
        try {
          const state = await digestion.confirmDone(String(body?.sourceId || ''), { outputRef: body?.outputRef || null });
          return send(res, 200, { ok: true, state });
        } catch (err) { return send(res, 400, { ok: false, error: String(err?.message || err) }); }
      }
      if (route === '/digestions/undismiss' && req.method === 'POST') {
        const body = await readJson(req);
        try {
          const state = await digestion.undismiss(String(body?.sourceId || ''));
          return send(res, 200, { ok: true, state });
        } catch (err) { return send(res, 400, { ok: false, error: String(err?.message || err) }); }
      }

      /* ---------- 收藏消化任务（v2.1） ---------- */
      if (route === '/digests' && req.method === 'GET') {
        return send(res, 200, { ok: true, tasks: await digestTasks.list(), analyzerReady: !!getDigestAnalyzer() });
      }
      if (route === '/digests' && req.method === 'POST') {
        const body = await readJson(req);
        const scope = await buildScope(body?.scopeType || 'incremental');
        const task = await digestTasks.create({ scopeType: scope.scopeType, scopeSnapshot: scope, allowDeferredExecutor: true });
        void digestTasks.run(task.taskId, digestExecutor).catch(() => {});
        return send(res, 200, { ok: true, task });
      }
      if (route.startsWith('/digests/') && req.method === 'GET') {
        const id = decodeURIComponent(route.slice('/digests/'.length));
        try { return send(res, 200, { ok: true, task: await digestTasks.readTask(id) }); }
        catch { return send(res, 404, { ok: false, error: '没有这个任务' }); }
      }
      if (route.startsWith('/digests/') && route.endsWith('/cancel') && req.method === 'POST') {
        const id = decodeURIComponent(route.slice('/digests/'.length, -'/cancel'.length));
        return send(res, 200, { ok: true, task: await digestTasks.cancel(id) });
      }
      if (route.startsWith('/digests/') && route.endsWith('/retry') && req.method === 'POST') {
        const body = await readJson(req);
        const id = decodeURIComponent(route.slice('/digests/'.length, -'/retry'.length));
        void digestTasks.retryBatch(id, Number(body?.batchIndex)).catch(() => {});
        return send(res, 200, { ok: true });
      }

      /* ---------- 状态 ---------- */
      if (route === '/state' && req.method === 'GET') {
        pruneJobs();
        const active = activeJobs();
        const recentDone = jobs.filter((j) => j.status === 'done' && Date.now() - (j.finishedAt || 0) < 60_000);
        return send(res, 200, {
          ok: true,
          ...(await store.stats()),
          queue,
          throttle: throttle.status(),
          // 全量返回排队/执行中的任务（可截断的只有终态历史）
          jobs: [...activeJobs(), ...jobs.filter((j) => j.status !== 'queued' && j.status !== 'running').slice(-12)],
          jobStats: { running: active.filter((j) => j.status === 'running').length, queued: active.filter((j) => j.status === 'queued').length, done: recentDone.length },
        });
      }

      /* ---------- 列表 ---------- */
      if (route === '/list' && req.method === 'GET') {
        const items = await store.list();
        // 标注数：前端要用它判断「重新解析会不会丢标注」，所以列表里就得带上。
        // 绝大多数条目没有 annotations.json，countOf 先 stat 再读，不会拖慢列表。
        const annotCounts = new Map(
          await Promise.all(items.map(async (m) => [m.slug, await annotations.countOf(m.slug).catch(() => 0)])),
        );
        return send(res, 200, {
          ok: true,
          items: items.map((m) => ({
            slug: m.slug, platform: m.platform, platformLabel: m.platformLabel,
            title: m.title, author: m.author, saved: m.saved, published: m.published,
            layout: m.layout, tags: m.tags, status: m.status, star: m.star,
            mediaBytes: m.mediaBytes, assetCount: (m.assets || []).length,
            projectedAt: m.projectedAt || null,
            projectedHash: m.projectedHash || null,
            contentHash: m.contentHash || null,
            hasBody: !!m.hasBody,
            edited: !!m.edited,
            annotCount: annotCounts.get(m.slug) || 0,
            siteName: m.siteName || '',
            // 摘要只给搜索用：两百字，几百条也才几十 KB
            snippet: String(m.text || '').slice(0, 200),
            thumb: (m.assets || []).find((a) => a.kind === 'image' && a.file)?.file || null,
          })),
          queue,
        });
      }

      /* ---------- 新增 ---------- */
      if (route === '/add' && req.method === 'POST') {
        const body = await readJson(req);
        const text = String(body.text || '').trim();
        if (!text) return send(res, 400, { ok: false, error: '先粘贴一条链接' });

        const norm = await normalize(text);
        if (!norm.ok) {
          return send(res, 400, {
            ok: false,
            error: norm.error,
            platform: norm.platform,
            url: norm.url,
            hops: norm.hops,
          });
        }
        // DEV-02/08：这里要问的是「能不能抓」，不是「认不认得出」。
        // SUPPORTED 含知乎/抖音（认得出但没接实现），用它会漏放，最后变成 500。
        if (!INGESTABLE.includes(norm.platform)) {
          const rule = ruleOf(norm.url);
          const why = rule && rule.needsToken ? '需要登录态或分享 token' : '抓取实现未接入';
          const labels = INGESTABLE.map((id) => (ruleRegistry.get(id) || {}).label || id).join('、');
          return send(res, 400, {
            ok: false,
            error: `${(rule && rule.label) || PLATFORM_LABEL[norm.platform] || norm.platform} 还没接上（${why}），当前支持${labels}`,
            platform: norm.platform,
            recognized: true,
          });
        }

        const job = {
          id: `j${++jobSeq}`,
          label: String(text).replace(/\s+/g, ' ').slice(0, 70),
          platform: norm.platform,
          status: 'queued',
          step: '排队中',
          at: Date.now(),
        };
        jobs.push(job);
        const st = await readSettings();
        const video = body.video === undefined ? st.video : !!body.video;
        const result = await enqueue(() => ingestImpl.ingest(norm, { video }), job);
        return send(res, 200, { ok: true, ...result, normalized: { url: norm.url } });
      }

      /* ---------- 重新解析 ---------- */
      if (route === '/refresh' && req.method === 'POST') {
        const body = await readJson(req);
        const old = await store.readMeta(String(body.slug || ''));
        // 改过的文章重新解析会把编辑冲掉，必须显式确认
        if (old.edited && !body.discardEdits) {
          return send(res, 409, {
            ok: false,
            error: '这篇你编辑过，重新解析会丢弃编辑。确认请带 discardEdits 再来。',
            edited: true,
          });
        }
        const norm = await normalize(old.sourceUrl || old.url);
        if (!norm.ok) return send(res, 400, { ok: false, error: norm.error || '无法重新解析' });
        if (!INGESTABLE.includes(norm.platform)) {
          const rule = ruleOf(norm.url);
          const why = rule && rule.needsToken ? '需要登录态或分享 token' : '抓取实现未接入';
          return send(res, 400, {
            ok: false,
            error: `${(rule && rule.label) || PLATFORM_LABEL[norm.platform] || norm.platform} 还没接上（${why}）`,
          });
        }
        const job = {
          id: `j${++jobSeq}`,
          label: `重新解析 · ${old.title || norm.id}`,
          platform: norm.platform,
          status: 'queued',
          step: '排队中',
          at: Date.now(),
        };
        jobs.push(job);
        const result = await enqueue(() => ingestImpl.ingest(norm, { refresh: true, video: !!body.video }), job);
        // 重解析会换掉正文，锚在旧正文上的标注必须重定位。
        // 之前这条只在 scripts/rerender.mjs 里调过，生产路径从不调用——等于有安全网却从不拉绳。
        let annots = null;
        try {
          const count = await annotations.countOf(old.slug).catch(() => 0);
          if (count > 0) {
            const fresh = await store.readBody(old.slug).catch(() => '');
            annots = await annotations.reanchor(old.slug, bodyTextOf(fresh || ''), bodyRevisionOf(fresh || ''));
          }
        } catch {
          /* 重定位失败不该让重解析整体失败 */
        }
        return send(res, 200, { ok: true, ...result, annotations: annots });
      }

      /* ---------- Obsidian 投影 ---------- */
      if (route === '/vault' && req.method === 'GET') {
        const vault = await resolveVault();
        let ok = false;
        try {
          await fs.access(vault);
          ok = true;
        } catch {
          /* 路径不存在 */
        }
        return send(res, 200, { ok, vault, subdir: '90.同步/ReadLater' });
      }

      if (route === '/project' && req.method === 'POST') {
        const body = await readJson(req);
        const r = await projectOne(String(body.slug || ''));
        const index = await rebuildIndex();
        return send(res, 200, { ok: true, ...r, index });
      }

      if (route === '/project-batch' && req.method === 'POST') {
        const body = await readJson(req);
        const every = await store.list();
        const wanted = Array.isArray(body.slugs) ? body.slugs : [];
        // 显式点名就按点名来（已同步的也能重投）；没点名才默认"所有未同步的"
        const targets = wanted.length
          ? every.filter((m) => wanted.includes(m.slug))
          : every.filter((m) => !m.projectedAt);
        const done = [];
        const failed = [];
        for (const m of targets) {
          try {
            const r = await projectOne(m.slug);
            done.push({ slug: m.slug, file: r.file });
          } catch (err) {
            failed.push({ slug: m.slug, error: String(err?.message || err) });
          }
        }
        const index = await rebuildIndex();
        return send(res, 200, { ok: true, done, failed, index });
      }

      if (route === '/unproject' && req.method === 'POST') {
        const body = await readJson(req);
        const meta = await store.readMeta(String(body.slug || ''));
        const r = await unproject(meta);
        const next = { ...meta, projectedAt: null, projectedHash: null };
        await store.save(next);
        const index = await rebuildIndex();
        return send(res, 200, { ok: true, ...r, index });
      }

      /* ---------- 详情 ---------- */
      if (route === '/item' && req.method === 'GET') {
        const meta = await store.readMeta(String(url.searchParams.get('slug') || ''));
        return send(res, 200, { ok: true, record: meta });
      }

      /* ---------- 删除 ---------- */
      if (route === '/delete' && req.method === 'POST') {
        const body = await readJson(req);
        const slug = String(body.slug || '');
        // 删本地也要删投影，否则 Obsidian 里留下指向空条目的孤儿
        let unprojected = 0;
        try {
          const meta = await store.readMeta(slug);
          if (meta.projectedAt) {
            const r = await unproject(meta);
            unprojected = r.removed;
            await rebuildIndex();
          }
        } catch {
          /* 记录不存在就没什么可撤销的 */
        }
        // 软删除：只打 deletedAt，正文/标注/资产都留在磁盘上，可从回收站恢复。
        // 投影仍然撤掉——Obsidian 里留一条指向已删条目的笔记没有意义。
        await store.softDelete(slug, String(body.from || 'library'));
        return send(res, 200, { ok: true, unprojected, soft: true });
      }

      /* ---------- 回收站（软删除） ---------- */
      if (route === '/trash' && req.method === 'GET') {
        const items = await store.trashed();
        return send(res, 200, {
          ok: true,
          items: items.map((m) => ({
            slug: m.slug, title: m.title, platform: m.platform, platformLabel: m.platformLabel,
            saved: m.saved, deletedAt: m.deletedAt, deletedFrom: m.deletedFrom || null,
            assetCount: (m.assets || []).length,
          })),
        });
      }

      if (route === '/restore' && req.method === 'POST') {
        const body = await readJson(req);
        const slugs = Array.isArray(body.slugs) ? body.slugs.map(String) : [String(body.slug || '')].filter(Boolean);
        let restored = 0;
        let reprojected = 0;
        for (const slug of slugs) {
          try {
            await store.restore(slug);
            restored += 1;
            // 恢复时重建投影：删除时撤过，这里补回来（手改保护照常生效）
            try {
              const meta = await store.readMeta(slug);
              const bodyHtml = meta.hasBody ? (await store.readBody(slug)) || '' : '';
              const r = await project(meta, bodyHtml, { libraryDir: store.libraryDir, annotations: await annotations.list(meta.slug) });
              if (!r.conflict) reprojected += 1;
            } catch {
              /* 投影失败不该让恢复失败 */
            }
          } catch {
            /* 单条失败不中断整批 */
          }
        }
        if (reprojected) await rebuildIndex();
        return send(res, 200, { ok: true, restored, reprojected });
      }

      if (route === '/purge' && req.method === 'POST') {
        const body = await readJson(req);
        const slugs = Array.isArray(body.slugs) ? body.slugs.map(String) : [];
        let purged = 0;
        for (const slug of slugs) {
          try {
            await store.remove(slug);
            purged += 1;
          } catch {
            /* 单条失败不中断整批 */
          }
        }
        return send(res, 200, { ok: true, purged });
      }
      if (route === '/delete-batch' && req.method === 'POST') {
        const body = await readJson(req);
        const slugs = Array.isArray(body.slugs) ? body.slugs.map(String) : [];
        let deleted = 0;
        let unprojected = 0;
        for (const slug of slugs) {
          try {
            const meta = await store.readMeta(slug);
            if (meta.projectedAt) {
              const r = await unproject(meta);
              unprojected += r.removed;
            }
            await store.softDelete(slug, 'batch');
            deleted += 1;
          } catch {
            /* 单条失败不中断整批 */
          }
        }
        if (unprojected) await rebuildIndex();
        return send(res, 200, { ok: true, deleted, unprojected, soft: true });
      }

      /* ---------- 设置 ---------- */
      if (route === '/settings' && req.method === 'GET') {
        return send(res, 200, { ok: true, settings: await readSettings() });
      }

      if (route === '/settings' && req.method === 'POST') {
        try {
          const body = await readJson(req);
          const settings = await writeSettings(body || {});
          return send(res, 200, { ok: true, settings });
        } catch (err) {
          return send(res, 400, { ok: false, error: String(err?.message || err) });
        }
      }

      /* ---------- 在访达里打开目录 ---------- */
      if (route === '/open' && req.method === 'POST') {
        const body = await readJson(req);
        const which = String(body.which || 'data');
        if (which !== 'data' && which !== 'vault') {
          return send(res, 400, { ok: false, error: '未知的目录' });
        }
        const st = await readSettings();
        const target = which === 'vault' ? st.vault : st.dataDir;
        if (!target) return send(res, 400, { ok: false, error: '没有这个目录' });
        try {
          await fs.stat(target);
        } catch {
          return send(res, 400, { ok: false, error: '目录不存在' });
        }
        // 只开目录，不执行参数里的任何内容
        spawn('open', [target], { detached: true, stdio: 'ignore' }).unref();
        return send(res, 200, { ok: true, path: target });
      }

      /* ---------- 内容编辑 ---------- */
      if (route === '/doc' && req.method === 'GET') {
        const slugParam = String(url.searchParams.get('slug') || '');
        if (!slugParam) return send(res, 400, { ok: false, error: '缺少 slug' });
        try {
          const doc = await loadDoc(slugParam);
          // mdToHtml 产出的是 assets/<file> 相对路径——那是给 iframe 用的：
          // /view 路由会把它重写成绝对 API 地址，所以阅读页正常。
          // 但 /doc 的 HTML 是被弹框直接注入宿主页面的，相对路径会解析成
          // http://host/assets/... → 404，图片全裂。这里必须同样绝对化。
          const absolutize = (markup) =>
            String(markup || '')
              .replace(/(src|poster|href)="assets\//g, `$1="${PREFIX}/asset/${encodeURIComponent(slugParam)}/`)
              .replace(/(src|poster|href)='assets\//g, `$1='${PREFIX}/asset/${encodeURIComponent(slugParam)}/`);
          const html = absolutize(mdToHtml(doc.md, { assets: doc.meta.assets || [] }));
          // 弹框要「直接看全文 + 正文内高亮」：把标注接到渲染好的 HTML 上（不在前端拼 Markdown）
          let annots = [];
          try { annots = await annotations.list(slugParam); } catch { /* 没标注就走原样 */ }
          const ann = annotateHtml(html, annots);
          return send(res, 200, {
            ok: true,
            edited: doc.edited,
            md: doc.md,
            html,
            htmlAnnotated: ann.html,
            placedAnnots: ann.placed,
            annotations: annots,
            title: doc.meta.title,
            layout: doc.meta.layout,
          });
        } catch {
          return send(res, 404, { ok: false, error: '没有这篇' });
        }
      }

      if (route === '/doc' && req.method === 'POST') {
        const body = await readJson(req);
        const slug = String(body.slug || '');
        if (!slug) return send(res, 400, { ok: false, error: '缺少 slug' });
        if (typeof body.html !== 'string' && typeof body.md !== 'string') return send(res, 400, { ok: false, error: '没有内容' });
        const r = await saveDoc(slug, body, body.title);
        return send(res, 200, { ok: true, ...r });
      }
      if (route === '/blocks' && req.method === 'GET') {
        const slugParam = String(url.searchParams.get('slug') || '');
        if (!slugParam) return send(res, 400, { ok: false, error: '缺少 slug' });
        let blocks;
        let edited;
        let meta;
        try {
          ({ blocks, edited, meta } = await loadBlocks(slugParam));
        } catch {
          return send(res, 404, { ok: false, error: '没有这篇' });
        }
        return send(res, 200, {
          ok: true,
          edited,
          blocks,
          title: meta.title,
          layout: meta.layout,
          // 站点长文第一次进编辑器时格式会被简化，前端据此提示
          derived: !!(meta.layout === 'article' && !edited),
        });
      }

      if (route === '/blocks' && req.method === 'POST') {
        const body = await readJson(req);
        const r = await saveBlocks(String(body.slug || ''), body.blocks, body.title);
        return send(res, 200, { ok: true, ...r });
      }

      if (route === '/blocks/reset' && req.method === 'POST') {
        const body = await readJson(req);
        const slug = String(body.slug || '');
        const meta = await store.readMeta(slug);
        const bodyHtml = meta.hasBody ? (await store.readBody(slug)) || '' : '';
        const next = { ...meta, blocks: null, edited: false, updated: nowIso() };
        next.text = [next.title, next.desc, (next.tags || []).join(' ')].filter(Boolean).join('\n');
        next.contentHash = contentHashOf(next, bodyHtml);
        await store.save(next, renderNote(next, { bodyHtml }), next.hasBody ? bodyHtml : undefined);
        return send(res, 200, { ok: true, record: next });
      }

      /* ---------- 标签 ---------- */
      if (route === '/tags' && req.method === 'POST') {
        const body = await readJson(req);
        const r = await applyTags(String(body.slug || ''), Array.isArray(body.tags) ? body.tags : []);
        const { _reprojected, ...record } = r;
        if (_reprojected) await rebuildIndex();
        return send(res, 200, { ok: true, record, reprojected: !!_reprojected });
      }

      /* ---------- 批量打标签 ---------- */
      if (route === '/tags-batch' && req.method === 'POST') {
        const body = await readJson(req);
        const slugs = Array.isArray(body.slugs) ? body.slugs.map(String) : [];
        const add = Array.isArray(body.add) ? body.add.map(String) : [];
        let changed = 0;
        let reprojected = 0;
        for (const slug of slugs) {
          try {
            const meta = await store.readMeta(slug);
            const r = await applyTags(slug, [...(meta.tags || []), ...add]);
            changed += 1;
            if (r._reprojected) reprojected += 1;
          } catch (err) {
            console.error('[readlater] 批量标签失败', slug, safeLogValue(err, homedir()));
          }
        }
        if (reprojected) await rebuildIndex();
        return send(res, 200, { ok: true, changed, reprojected });
      }

      // 批注脚本与它的样式一起发：iframe 里的 CSP 只放行同源脚本
      if (route === '/annot.js' && req.method === 'GET') {
        const js = await fs.readFile(new URL('./annot-client.js', import.meta.url), 'utf8');
        res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
        return res.end(js);
      }

      if (route === '/annot.css' && req.method === 'GET') {
        const css = [
          '.rl-hl{background:#f4e7d4; border-radius:2px; box-shadow:0 1px 0 rgba(168,69,47,.18); cursor:pointer}',
          '.rl-hl--note{background:#f0dcc0}',
          '.rl-annot-pop{position:absolute; z-index:2147483000; width:264px; padding:10px; box-sizing:border-box;',
          '  background:#fffcf6; border:1px solid rgba(27,24,19,.14); border-radius:8px; box-shadow:0 12px 28px -12px rgba(0,0,0,.45);',
          '  font:13px/1.6 -apple-system,"PingFang SC",sans-serif; color:#1b1813}',
          '.rl-annot-quote{margin:0 0 6px; color:#6a6153; font-size:12px; line-height:1.5; overflow:hidden; text-overflow:ellipsis; white-space:nowrap}',
          '.rl-annot-input{width:100%; min-height:56px; padding:6px 8px; box-sizing:border-box; resize:vertical;',
          '  border:1px solid rgba(27,24,19,.14); border-radius:6px; background:#fffcf6; color:#1b1813; font:inherit; outline:none}',
          '.rl-annot-row{display:flex; justify-content:flex-end; gap:6px; margin-top:8px}',
          '.rl-annot-btn{height:26px; padding:0 10px; border:1px solid rgba(27,24,19,.14); border-radius:999px;',
          '  background:transparent; color:#4b453a; font:inherit; font-size:12px; cursor:pointer}',
          '.rl-annot-btn--main{background:#1b1813; border-color:#1b1813; color:#faf6ee}',
          'body[data-ds-dark-theme] .rl-hl, html[data-theme=dark] .rl-hl{background:#473d2e; box-shadow:none}',
          'body[data-ds-dark-theme] .rl-annot-pop, html[data-theme=dark] .rl-annot-pop{background:#232324; border-color:rgba(255,255,255,.07); color:#f9fafb}',
          'body[data-ds-dark-theme] .rl-annot-quote, html[data-theme=dark] .rl-annot-quote{color:#9aa0a8}',
          'body[data-ds-dark-theme] .rl-annot-input, html[data-theme=dark] .rl-annot-input{background:#1b1c1e; border-color:rgba(255,255,255,.07); color:#f9fafb}',
        ].join('\n');
        res.writeHead(200, { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'no-cache' });
        return res.end(css);
      }
      /* ---------- 高亮与批注（DEV-15） ---------- */
      if (route.startsWith('/annotations/') && req.method === 'GET') {
        const slug = decodeURIComponent(route.slice('/annotations/'.length));
        const [items, sum] = await Promise.all([annotations.list(slug), annotations.summary(slug)]);
        return send(res, 200, { ok: true, items, summary: sum });
      }

      const annotWrite = route.match(/^\/annotations\/([^/]+)(?:\/([^/]+))?$/);
      if (annotWrite && (req.method === 'POST' || req.method === 'PATCH' || req.method === 'DELETE')) {
        const slug = decodeURIComponent(annotWrite[1]);
        const id = annotWrite[2] ? decodeURIComponent(annotWrite[2]) : null;
        let body = {};
        if (req.method !== 'DELETE') {
          try { body = await readJson(req); } catch (e) { return send(res, 400, { ok: false, error: e.message }); }
        }
        try {
          if (req.method === 'POST') {
            const bodyHtml = String(body.text || (await store.readBody(slug)) || '');
            // 标注锚定的坐标系是「渲染页纯文本」，所以正文版本必须用同一份文本算
            const text = bodyTextOf(bodyHtml);
            const revision = bodyRevisionOf(bodyHtml);
            const r = await annotations.add(slug, { start: body.start, end: body.end, kind: body.kind, note: body.note, color: body.color, text, revision });
            if (!r.ok) return send(res, 400, { ok: false, error: r.reason });
            touchMeta(slug, { annotationsAt: new Date().toISOString() }).catch(() => {});
            return send(res, 200, { ok: true, item: r.item, merged: !!r.merged, summary: await annotations.summary(slug) });
          }
          if (req.method === 'PATCH') {
            if (!id) return send(res, 400, { ok: false, error: '缺标注 id' });
            const r = await annotations.update(slug, id, body);
            if (!r.ok) return send(res, 404, { ok: false, error: r.reason });
            return send(res, 200, { ok: true, item: r.item, summary: await annotations.summary(slug) });
          }
          // 批量删除（DEV-19：一组错位标注要能一次清掉）
          if (!id) {
            let ids = [];
            try { body = await readJson(req); } catch { /* 无 body 就当没给 */ }
            ids = Array.isArray(body?.ids) ? body.ids.map(String) : [];
            if (!ids.length) return send(res, 400, { ok: false, error: '缺标注 id（或 ids 数组）' });
            let removed = 0;
            for (const one of ids) {
              const rr = await annotations.remove(slug, one);
              if (rr.ok) removed += 1;
            }
            if (removed) touchMeta(slug, { annotationsAt: new Date().toISOString() }).catch(() => {});
            return send(res, 200, { ok: true, removed, summary: await annotations.summary(slug) });
          }
          const r = await annotations.remove(slug, id);
          if (!r.ok) return send(res, 404, { ok: false, error: r.reason });
          return send(res, 200, { ok: true, removed: r.removed, summary: await annotations.summary(slug) });
        } catch (e) {
          return send(res, 500, { ok: false, error: e.message });
        }
      }
      /* ---------- 阅读视图（给 iframe） ---------- */
      if (route.startsWith('/view/') && req.method === 'GET') {
        const slug = decodeURIComponent(route.slice('/view/'.length));
        const html = await store.readHtml(slug);
        // 存盘时是相对路径（可迁移），对外服务时换成同源绝对路径
        // 注入批注脚本：只允许同源脚本（script-src 'self'），抓来的正文里的内联 <script> 仍然执行不了
        const annot = `<link rel="stylesheet" href="${PREFIX}/annot.css"><script src="${PREFIX}/annot.js" defer></script>`;
        const served = html
          .replace(/(src|poster|href)="assets\//g, `$1="${PREFIX}/asset/${encodeURIComponent(slug)}/`)
          .replace(/(src|poster|href)='assets\//g, `$1='${PREFIX}/asset/${encodeURIComponent(slug)}/`);
        const withAnnot = /<\/body>/i.test(served) ? served.replace(/<\/body>/i, annot + '</body>') : served + annot;
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy':
            "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'",
          'cache-control': 'no-store',
        });
        return res.end(withAnnot);
      }

      /* ---------- 资产 ---------- */
      if (route.startsWith('/asset/') && req.method === 'GET') {
        const rest = route.slice('/asset/'.length);
        const slash = rest.indexOf('/');
        if (slash < 0) return send(res, 400, { ok: false, error: '缺少文件名' });
        const slug = decodeURIComponent(rest.slice(0, slash));
        const file = decodeURIComponent(rest.slice(slash + 1));
        let p;
        try {
          p = await store.assetPath(slug, file);
        } catch {
          return send(res, 400, { ok: false, error: '非法路径' });
        }
        const buf = await fs.readFile(p);
        // 优先用下载时记录的 content-type：扩展名和真实字节不一定一致
        let mime = null;
        try {
          const meta = await store.readMeta(slug);
          mime = (meta.assets || []).find((a) => a.file === file)?.mime || null;
        } catch {
          /* meta 读不到就按扩展名猜 */
        }
        res.writeHead(200, {
          'content-type': mime || MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
          'content-length': buf.length,
          'cache-control': 'private, max-age=86400',
        });
        return res.end(buf);
      }

      /* ---------- LLM PoC（只读诊断，P0 准入） ---------- */
      if (route === '/llm-poc' && req.method === 'GET') {
        const accessPath = ctx.llm ? 'ctx.llm' : 'ctx.get';
        const llm = ctx.llm || (typeof ctx.get === 'function' ? ctx.get('llm') : undefined);
        const selection = typeof ctx.get === 'function' ? ctx.get('agentDefaultModel')?.currentSelection?.() : undefined;
        const evidence = await runLlmPoc(llm, accessPath, selection);
        try {
          const pocDir = path.join(store.root, 'poc');
          await fs.mkdir(pocDir, { recursive: true });
          await fs.writeFile(path.join(pocDir, 'llm-poc-' + Date.now() + '.json'), JSON.stringify(evidence, null, 2), 'utf8');
        } catch {}
        return send(res, 200, evidence);
      }
      return send(res, 404, { ok: false, error: 'no route' });
    } catch (err) {
      // DEV-33：不打印 err 对象本身（stack 会带上请求 URL 与绝对路径），只打脱敏后的 message
      const safeMsg = safeLogValue(err, homedir());
      console.error('[readlater] route error', safeMsg);
      if (res.headersSent) return res.end();
      return send(res, 500, { ok: false, error: safeMsg || '服务器错误' });
    }
  };

  ctx.effect(() => {
    const dispose = ctx.webServer.register({ kind: 'prefix', path: PREFIX, handler });
    console.log(`[readlater] 数据目录 ${redactPath(store.root, homedir())}`);
    return () => dispose();
  }, 'readlater: api routes');
}

export { PREFIX, PLATFORM_LABEL };
