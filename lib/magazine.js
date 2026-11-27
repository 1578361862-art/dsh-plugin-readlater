import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const weekPattern = /^\d{4}-\d{2}-\d{2}$/;
const repoPattern = /^[\w.-]+\/[\w.-]+$/;
const brief = (value, limit = 420) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, limit);
const lexical = (value) => String(value || '').normalize('NFKC').toLowerCase();
const token = (item) => `${item.kind}:${item.id}`;

export function weekOf(now) {
  const due = new Date(now);
  due.setDate(due.getDate() - ((due.getDay() + 6) % 7));
  due.setHours(9, 0, 0, 0);
  if (now < due) due.setDate(due.getDate() - 7);
  return [due.getFullYear(), due.getMonth() + 1, due.getDate()]
    .map((part) => String(part).padStart(2, '0')).join('-');
}

export function webUrl(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

export function githubRefs(text) {
  return [...new Set(Array.from(String(text || '').matchAll(/https?:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)/gi),
    ([, value]) => value.replace(/\.git$/i, '').replace(/\.+$/, '').toLowerCase()))].filter((id) => repoPattern.test(id));
}

export function articleEntry(meta, { text, markdown }) {
  const content = markdown || meta.desc || meta.text || '';
  const excerpt = brief(text || meta.desc || meta.text);
  return {
    kind: 'article', id: meta.slug, title: brief(meta.title, 200) || '未命名收藏',
    saved: meta.saved || null, summary: excerpt, href: webUrl(meta.url || meta.canonicalUrl),
    topics: (Array.isArray(meta.tags) ? meta.tags : []).map((tag) => brief(tag, 48)).filter(Boolean),
    repos: githubRefs([meta.url, meta.canonicalUrl, markdown].filter(Boolean).join('\n')),
    sourceHash: createHash('sha256').update(String(content)).digest('hex'),
  };
}

function projectFit(item, projects) {
  const evidence = lexical([item.title, item.summary, ...(item.topics || [])].join(' '));
  return projects.flatMap(({ name, repos, description }) => {
    if ((repos || []).includes(item.id)) return [{ name, reason: '项目工作室已记录这个仓库。' }];
    const normalized = lexical(name);
    if (normalized.length >= 3 && evidence.includes(normalized)) {
      return [{ name, reason: '收藏资料提到了这个项目，值得进一步核对适用范围。' }];
    }
    const scope = lexical(description);
    const tags = (item.topics || []).filter((label) => lexical(label).length >= 3 && scope.includes(lexical(label))).slice(0, 2);
    if (tags.length > 0) return [{ name, reason: `仓库标签和项目描述都提到「${tags.join('、')}」，可对照项目需求核查。` }];
    return [];
  }).slice(0, 3);
}

const topicRules = [
  ['Agent 与工具调用', /\bagents?\b|\bmcp\b|工具调用|智能体/i],
  ['网页与前端', /\bfrontend\b|\breact\b|\bvue\b|前端|网页|浏览器/i],
  ['阅读与知识管理', /\bobsidian\b|\bepub\b|知识管理|剪藏|读书/i],
  ['设计与图像', /\bfigma\b|图像生成|平面设计|排版|设计系统/i],
  ['任务与自动化', /\bschedul(?:e|er|ing)\b|\bworkflow\b|\bqueue\b|队列|自动化|调度/i],
];

function topicsOf(item) {
  const evidence = [item.title, item.summary].filter(Boolean).join(' ');
  return [...new Set([...(item.topics || []), ...topicRules.filter(([, pattern]) => pattern.test(evidence)).map(([label]) => label)])];
}

function issueSections(selected, inventory, prior, projects) {
  const repositories = new Map(inventory.filter(({ kind }) => kind === 'repository').map((item) => [item.id, item]));
  const articles = inventory.filter(({ kind }) => kind === 'article');
  const selectedKeys = new Set(selected.map(token));
  const matched = new Set();
  const sections = new Map();
  const add = (key, title, item) => {
    if (!sections.has(key)) sections.set(key, { key, title, items: [] });
    if (sections.get(key).items.some((entry) => token(entry) === token(item))) return;
    if (item.kind === 'repository') {
      const fits = projectFit(item, projects);
      sections.get(key).items.push({ ...item, projects: fits, related: !selectedKeys.has(token(item)),
        recommendation: fits.length > 0 ? '可结合现有项目核对' : '留作参考',
        trial: item.summary ? '先看仓库的示例与依赖，再用一个最小样例判断是否值得试用。' : '' });
    } else {
      sections.get(key).items.push({ ...item, related: !selectedKeys.has(token(item)) });
    }
    matched.add(token(item));
  };
  // Explicit repository links take precedence over a shared topic label.
  for (const article of articles) {
    const refs = (article.repos || []).filter((id) => repositories.has(id) || prior.some((entry) => entry.key === 'repo:' + id));
    for (const id of refs) {
      const repo = repositories.get(id);
      if (!selectedKeys.has(token(article)) && !(repo && selectedKeys.has(token(repo)))) continue;
      add('repo:' + id, repo?.title || id, article);
      if (repo) add('repo:' + id, repo.title, repo);
    }
  }
  const tagged = new Map();
  for (const item of selected) {
    if (matched.has(token(item))) continue;
    for (const label of topicsOf(item)) {
      const key = lexical(label);
      if (!tagged.has(key)) tagged.set(key, { label, items: [] });
      tagged.get(key).items.push(item);
    }
  }
  for (const [key, group] of tagged) {
    if (!group.items.some(({ kind }) => kind === 'article') || !group.items.some(({ kind }) => kind === 'repository')) continue;
    for (const item of group.items) if (!matched.has(token(item))) add('topic:' + key, group.label, item);
  }
  for (const item of selected) {
    if (matched.has(token(item))) continue;
    if (item.kind === 'repository') add('repo:' + item.id, item.title, item);
    else if (item.topics?.[0]) add('topic:' + lexical(item.topics[0]), item.topics[0], item);
    else add('articles', '文章收藏', item);
  }
  return [...sections.values()];
}

export function createMagazine({ root, articles, repositories, projects = async () => [] }) {
  let publishing;

  async function issue(week) {
    if (!weekPattern.test(String(week))) return null;
    try {
      const { observed, ...edition } = JSON.parse(await fs.readFile(path.join(root, week + '.json'), 'utf8'));
      return edition;
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  async function archive() {
    const files = await fs.readdir(root).catch((error) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const editions = await Promise.all(files.filter((file) => weekPattern.test(file.slice(0, -5)) && file.endsWith('.json'))
      .sort().reverse().map((file) => issue(file.slice(0, -5))));
    return editions.filter(Boolean).map(({ week, number, counts, sections, publishedAt }) => ({
      week, number, counts, publishedAt, topics: sections.filter(({ key }) => key !== 'articles').map(({ key, title }) => ({ key, title })),
    }));
  }

  async function run(now) {
    const week = weekOf(now);
    const existing = await issue(week);
    if (existing) return existing;
    const previous = await archive();
    const prior = previous[0];
    if (prior?.week > week) return issue(prior.week);
    const observedBefore = prior ? JSON.parse(await fs.readFile(path.join(root, prior.week + '.json'), 'utf8')).observed : {};
    // 数据源失败必须让 publish 拒绝、不落盘——过一会儿数据源恢复后还能重新出这一期。
    // 若在这里吞掉异常继续出刊，会把残缺的一期固化成正式版，之后数据源好了也不会重出。
    // （对应 test/magazine.test.mjs: a temporarily unavailable source leaves the issue unclaimed for retry）
    const [articleItems, repoItems, projectItems] = await Promise.all([articles(), repositories(), projects()]);
    const inventory = [...new Map([...articleItems, ...repoItems].map((item) => [token(item), item])).values()];
    const observed = Object.fromEntries(inventory.map((item) => [token(item), createHash('sha256').update(JSON.stringify(item)).digest('hex')]));
    const fresh = inventory.filter((item) => observedBefore[token(item)] !== observed[token(item)])
      .sort((a, b) => (Date.parse(b.saved) || 0) - (Date.parse(a.saved) || 0) || token(a).localeCompare(token(b)));
    const selected = prior ? fresh : ['article', 'repository'].flatMap((kind) => fresh.filter((item) => item.kind === kind).slice(0, 8));
    const sections = issueSections(selected, inventory, previous.flatMap((entry) => entry.topics), projectItems);
    const edition = {
      formatVersion: 1, week, number: (prior?.number || 0) + 1, publishedAt: now.toISOString(), retrospective: !prior,
      counts: { articles: selected.filter(({ kind }) => kind === 'article').length, repositories: selected.filter(({ kind }) => kind === 'repository').length },
      sections,
    };
    await fs.mkdir(root, { recursive: true, mode: 0o700 });
    const target = path.join(root, week + '.json');
    const temp = path.join(root, `.${week}.${randomUUID()}.tmp`);
    try {
      await fs.writeFile(temp, JSON.stringify({ ...edition, observed }) + '\n', { flag: 'wx', mode: 0o600 });
      try {
        await fs.link(temp, target);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        return issue(week);
      }
    } finally {
      await fs.rm(temp, { force: true });
    }
    // 消化增强层（v2.1 T-10/11）：AnalysisRecord 有货才挂 digest 域，空则优雅退化（合刊正文不受影响）
    try {
      const { loadAnalysisRecords, buildReportSnapshot } = await import('./digest-report.js');
      const analysisDir = path.join(path.dirname(root), '..', 'analysis');
      const records = await loadAnalysisRecords(analysisDir).catch(() => []);
      if (records.length) {
        const built = await buildReportSnapshot({ root: path.dirname(root), records, scopeMeta: { scopeType: 'full', total: records.length }, edition: { week, number: edition.number } });
        const snap = built.snapshot;
        const byId = new Map(snap.items.map((it) => [it.sourceId, it]));
        edition.digest = {
          reportId: built.id,
          stats: snap.metadata.stats,
          topics: snap.topics.map(({ topicId, name, count, itemRefs }) => ({ topicId, name, count, itemRefs })),
          editorPicks: snap.editorPicks.map((id) => byId.get(id)).filter(Boolean),
          // 行动清单：面板据此渲染确认操作（T-13）
          actionLists: Object.fromEntries(Object.entries(snap.actionLists).map(([action, ids]) => [action, ids.map((id) => byId.get(id)).filter(Boolean)])),
          relations: snap.relations,
        };
      }
    } catch { /* 消化层失败不影响合刊出刊（D13 同理） */ }
    return edition;
  }

  return {
    archive,
    issue,
    publish(now = new Date()) {
      if (!publishing) publishing = run(now).finally(() => { publishing = null; });
      return publishing;
    },
  };
}
