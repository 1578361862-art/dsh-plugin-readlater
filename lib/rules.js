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
    // DEV-13：验收样本。抓取前先跑这些，不通过就不允许启用
    samples: [
      {
        url: 'https://www.xiaohongshu.com/explore/6aed25de000000000900f771',
        kind: 'note',
        // 需要 xhslink 分享链才有 xsec_token；裸 URL 仅作结构样本，live 抓取预期失败
        needsShareLink: true,
        expect: { title: { nonEmpty: true }, body: { minLength: 200 }, images: { min: 1 } },
      },
    ],
  },
  {
    id: 'wechat',
    label: '微信公众号',
    priority: 90,
    hosts: [/^mp\.weixin\.qq\.com$/i],
    handler: 'wechat',
    needsToken: false,
    note: '文章页可直接读；js_content 区就是正文',
    // DEV-12/13：声明各字段怎么取，自检才有的可校验。
    // 选择器按 2026-11 的公众号文章页实测（fixtures/rules/wechat/0.html）：
    // 标题同时存在于 h1.rich_media_title 与 #activity-name，取前者；
    // 公众号作者是「公众号名」（#js_name），不是文章作者，语义上更接近 source。
    extract: {
      dom: [
        { field: 'title', selector: 'h1.rich_media_title' },
        { field: 'author', selector: '#js_name' },
        { field: 'cover', selector: 'meta[property="og:image"]', attr: 'content' },
      ],
      exclude: '.js_content, #js_content',
      required: ['title'],
    },
    samples: [
      {
        // 真实样本（2026-11-27 录制，见 fixtures/rules/wechat/0.html）
        url: 'https://mp.weixin.qq.com/s/37oyiomvkSeGlFAZwBY-6g',
        kind: 'article',
        // 公众号文章页可直接读，不需要登录态
        expect: { title: { nonEmpty: true }, body: { minLength: 300 }, images: { min: 0 } },
      },
    ],
  },
  {
    id: 'zhihu',
    label: '知乎',
    priority: 80,
    hosts: [/(^|\.)zhihu\.com$/i],
    handler: null,
    needsToken: true,
    note: '需要登录态 / webview 抓取，本期未接（DEV-09~11 延后 v1.2）',
    samples: [
      {
        url: 'https://zhuanlan.zhihu.com/p/example',
        kind: 'article',
        // 未接 handler：样本只用于记录「期望长什么样」，跑检查会明确报未实现
        expect: { title: { nonEmpty: true }, body: { minLength: 200 }, images: { min: 0 } },
      },
    ],
  },
  {
    id: 'douyin',
    label: '抖音',
    priority: 80,
    hosts: [/(^|\.)douyin\.com$/i, /(^|\.)iesdouyin\.com$/i],
    handler: null,
    needsToken: false,
    note: '分享链接里的 video id 可解析，取流地址另说',
    samples: [
      {
        url: 'https://www.douyin.com/video/example',
        kind: 'video',
        expect: { title: { nonEmpty: true }, body: { minLength: 0 }, images: { min: 0 } },
      },
    ],
  },
];

const hostOf = (url) => {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
};

/**
 * @param {Array} rules
 * @param {{verify?: {byId: Map<string,{status:string}>}|null}} opts
 *   verify 是 rules-check 的结论。DEV-12：检查失败的规则不允许启用（从 ingestable 里排除）。
 *   没跑过检查（skipped / 无记录）的保持可用——不能因为「没录 fixture」就把能用站点关掉。
 */
export function createRegistry(rules = BUILTIN_RULES, { verify = null } = {}) {
  const list = [...rules].sort((a, b) => (b.priority || 0) - (a.priority || 0));
  const failed = (id) => {
    const r = verify && verify.byId ? verify.byId.get(id) : null;
    return !!r && r.status === 'failed';
  };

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
  // DEV-12：有 handler 且自检没失败，才算能抓
  const ingestable = () => list.filter((r) => !!r.handler && !failed(r.id)).map((r) => r.id);
  const recognizedOnly = () => list.filter((r) => !r.handler).map((r) => r.id);
  /** 被自检拦下的规则 id（有 handler 但检查失败） */
  const blocked = () => list.filter((r) => !!r.handler && failed(r.id)).map((r) => r.id);

  return { all: () => list, match, matchByHost, platformOf, get, ingestable, recognizedOnly, blocked };
}

/**
 * 从 rules-check 写出的结论文件恢复 verify 报告（形状兼容 {rules:{id:{status}}}）。
 * 读不到或格式不对就当没跑过检查——不能因为结论文件缺失就把站点全关掉。
 */
export function verifyFromJson(json) {
  const rules = json && json.rules ? json.rules : null;
  if (!rules) return null;
  const byId = new Map();
  for (const id of Object.keys(rules)) {
    const r = rules[id];
    if (r && typeof r.status === 'string') byId.set(id, { status: r.status });
  }
  return byId.size ? { byId } : null;
}

/** 运行时 registry（可被 applyVerification 替换） */
export let registry = createRegistry();

export function applyVerification(verify) {
  registry = createRegistry(BUILTIN_RULES, { verify });
  INGESTABLE.length = 0;
  INGESTABLE.push(...registry.ingestable());
  return registry;
}

export const platformOf = (url) => registry.platformOf(url);
export const ruleOf = (url) => registry.match(url);
export const SUPPORTED = registry.all().map((r) => r.id);
// 注意：这是数组，applyVerification 会原地更新它，import 方拿到的引用仍然有效
export const INGESTABLE = registry.ingestable();
