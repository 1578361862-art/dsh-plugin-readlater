/**
 * 站点规则（DEV-01/02）——把「哪个站、能不能抓、要不要 token」从代码挪到数据。
 * 加一个站点 = 加一条规则；不必再改 ingest 的 if/else，也不必改 normalize 的 host 表。
 * 顺序由 priority 决定（大者先匹配），所以「先具体后宽泛」是数据约束而不是代码顺序。
 */

export const RULE_VERSION = 1;

export const BUILTIN_RULES = [
  {
    id: 'xhs',
    label: '小红书',
    priority: 100,
    hosts: [/^xhslink\.com$/i, /(^|\.)xiaohongshu\.com$/i],
    handler: 'xhs',
    needsToken: true,
    note: '裸 note URL 会被风控（300031）；必须用分享出来的 xhslink 短链，其重定向带 xsec_token',
  },
  {
    id: 'wechat',
    label: '微信公众号',
    priority: 90,
    hosts: [/^mp\.weixin\.qq\.com$/i],
    handler: 'wechat',
    needsToken: false,
    note: '文章页可直接读；js_content 区就是正文',
  },
  {
    id: 'zhihu',
    label: '知乎',
    priority: 80,
    hosts: [/(^|\.)zhihu\.com$/i],
    handler: null,
    needsToken: true,
    note: '需要登录态 / webview 抓取，本期未接（DEV-09~11 延后 v1.2）',
  },
  {
    id: 'douyin',
    label: '抖音',
    priority: 80,
    hosts: [/(^|\.)douyin\.com$/i, /(^|\.)iesdouyin\.com$/i],
    handler: null,
    needsToken: false,
    note: '分享链接里的 video id 可解析，取流地址另说',
  },
];

const hostOf = (url) => {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
};

export function createRegistry(rules = BUILTIN_RULES) {
  const list = [...rules].sort((a, b) => (b.priority || 0) - (a.priority || 0));

  /** 命中第一条规则的 host → 规则；没命中 → null（DEV-08：交回既有失败路径）。 */
  function matchByHost(host) {
    if (!host) return null;
    for (const rule of list) {
      for (const re of rule.hosts || []) if (re.test(host)) return rule;
    }
    return null;
  }

  const match = (url) => matchByHost(hostOf(url));
  const platformOf = (url) => {
    const rule = match(url);
    return rule ? rule.id : null;
  };
  const get = (id) => list.find((r) => r.id === id) || null;
  const ingestable = () => list.filter((r) => !!r.handler).map((r) => r.id);
  const recognizedOnly = () => list.filter((r) => !r.handler).map((r) => r.id);

  return { all: () => list, match, matchByHost, platformOf, get, ingestable, recognizedOnly };
}

export const registry = createRegistry();
export const platformOf = (url) => registry.platformOf(url);
export const ruleOf = (url) => registry.match(url);
export const SUPPORTED = registry.all().map((r) => r.id);
export const INGESTABLE = registry.ingestable();
