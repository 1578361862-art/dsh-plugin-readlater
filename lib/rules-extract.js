/**
 * 声明式取值引擎（DEV-03）+ 规则 schema 校验（DEV-01）。
 *
 * 目标：把「从页面里取哪个字段」写成数据，而不是每站一段命令式代码。
 * 三种取值通道：
 *   dom            CSS 选择器（可带属性、可全取）
 *   embeddedJSON   <script id="…"> 里的 JSON，按点路径取值
 *   meta           <meta property|name="…"> 的 content
 *
 * 取值结果是 { field: value }，不做语义判断——正文清洗、图片落盘仍由各站实现负责。
 */

import { parseHTML } from 'linkedom';

export const RULE_SCHEMA_VERSION = 1;
const FIELD_TYPES = ['string', 'html', 'url', 'date', 'number', 'stringArray'];

/* ---------------- 取值通道 ---------------- */

/** 点路径取值：'a.b.0.c' → obj.a.b[0].c */
export function getPath(obj, dotted) {
  if (!dotted) return obj;
  let cur = obj;
  for (const seg of String(dotted).split('.')) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[seg];
  }
  return cur;
}

/** 从 HTML 里抠 <script id="…"> 的 JSON（支持 JSON.parse 失败的宽松兜底）。 */
export function embeddedJson(html, scriptId) {
  const src = String(html || '');
  // 先按 id 精确找
  const re = new RegExp('<script[^>]*id=["\']' + scriptId + '["\'][^>]*>([\\s\\S]*?)</script>', 'i');
  const m = src.match(re);
  if (!m) return undefined;
  const raw = m[1].trim();
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    // 抖音的 _ROUTER_DATA 有时带尾分号或前置赋值
    const body = raw.replace(/^[^{[]*/, '').replace(/[;\s]*$/, '');
    try {
      return JSON.parse(body);
    } catch {
      return undefined;
    }
  }
}

const textOf = (el) => (el ? String(el.textContent || '').replace(/\s+/g, ' ').trim() : '');

/** 按 dom 规则取一个字段。 */
function pickDom(html, rule) {
  if (!html) return undefined;
  const { document } = parseHTML(html);
  const nodes = document.querySelectorAll(rule.selector || '');
  if (!nodes || !nodes.length) return undefined;
  const take = (el) => (rule.attr ? el.getAttribute(rule.attr) : el.tagName === 'META' ? el.getAttribute('content') : textOf(el));
  if (rule.all) return Array.from(nodes).map(take).filter((v) => v !== null && v !== undefined && v !== '');
  const first = take(nodes[0]);
  return first === '' || first === null ? undefined : first;
}

/** 按 meta 规则取值。 */
function pickMeta(html, rule) {
  if (!html) return undefined;
  const { document } = parseHTML(html);
  const key = rule.property || rule.name;
  if (!key) return undefined;
  const el =
    document.querySelector(`meta[property="${key}"]`) ||
    document.querySelector(`meta[name="${key}"]`);
  const v = el ? el.getAttribute('content') : '';
  return v || undefined;
}

/**
 * 按 extract 规则从页面取值。
 * 返回 { fields, missing }：fields 是取到的，missing 是规则要了但页面没有的字段名。
 */
export function extractFields(html, extract = {}) {
  const fields = {};
  const missing = [];
  const put = (field, value) => {
    if (value === undefined || value === null || value === '') return false;
    fields[field] = value;
    return true;
  };

  // 1) 内嵌 JSON（优先级最高：结构化数据最准）
  for (const rule of extract.embeddedJSON || []) {
    const json = embeddedJson(html, rule.scriptId);
    if (json === undefined) continue;
    const hit = rule.map || {};
    for (const [field, pathOf] of Object.entries(hit)) {
      put(field, getPath(json, typeof pathOf === 'string' ? pathOf : pathOf.path));
    }
  }

  // 2) DOM 选择器
  for (const rule of extract.dom || []) {
    const field = Array.isArray(rule) ? rule[0] : rule.field;
    const spec = Array.isArray(rule) ? rule[1] : rule;
    put(field, pickDom(html, typeof spec === 'string' ? { selector: spec } : spec));
  }

  // 3) meta 标签
  for (const rule of extract.meta || []) {
    const field = Array.isArray(rule) ? rule[0] : rule.field;
    const spec = Array.isArray(rule) ? rule[1] : rule;
    put(field, pickMeta(html, typeof spec === 'string' ? { property: spec } : spec));
  }

  for (const f of extract.required || []) if (!(f in fields)) missing.push(f);
  return { fields, missing };
}

/* ---------------- schema 校验（DEV-01） ---------------- */

const isRe = (v) => v instanceof RegExp;

/**
 * 校验一条规则。返回 { ok, errors, rule }——errors 是给人看的字符串数组。
 * 只校验结构，不执行规则。
 */
export function validateRule(rule, { knownHandlers = null } = {}) {
  const errors = [];
  if (!rule || typeof rule !== 'object') return { ok: false, errors: ['规则不是对象'], rule };

  if (!rule.id || typeof rule.id !== 'string') errors.push('缺 id');
  else if (!/^[a-z][a-z0-9_-]*$/.test(rule.id)) errors.push(`id 只能小写字母开头：${rule.id}`);
  if (!rule.label || typeof rule.label !== 'string') errors.push(`${rule.id} 缺 label`);
  if (rule.priority !== undefined && typeof rule.priority !== 'number') errors.push(`${rule.id} priority 必须是数字`);
  if (!Array.isArray(rule.hosts) || !rule.hosts.length) errors.push(`${rule.id} 缺 hosts`);
  else if (!rule.hosts.every(isRe)) errors.push(`${rule.id} hosts 里必须都是正则`);
  if (rule.handler !== undefined && rule.handler !== null && typeof rule.handler !== 'string') {
    errors.push(`${rule.id} handler 只能是字符串或 null`);
  }
  if (knownHandlers && rule.handler && !knownHandlers.includes(rule.handler)) {
    errors.push(`${rule.id} handler「${rule.handler}」没有对应实现`);
  }

  // extract（可选，但给了就要结构对）
  const ex = rule.extract;
  if (ex !== undefined) {
    if (!ex || typeof ex !== 'object') errors.push(`${rule.id} extract 必须是对象`);
    else {
      for (const key of ['embeddedJSON', 'dom', 'meta', 'required']) {
        if (ex[key] !== undefined && !Array.isArray(ex[key])) errors.push(`${rule.id} extract.${key} 必须是数组`);
      }
      for (const r of ex.embeddedJSON || []) {
        if (!r || !r.scriptId) errors.push(`${rule.id} embeddedJSON 缺 scriptId`);
        if (r && r.map && typeof r.map !== 'object') errors.push(`${rule.id} embeddedJSON.map 必须是对象`);
      }
      for (const r of ex.dom || []) {
        const spec = Array.isArray(r) ? r[1] : r;
        if (spec === undefined) errors.push(`${rule.id} dom 规则缺内容`);
        else if (typeof spec === 'object' && !spec.selector) errors.push(`${rule.id} dom 规则缺 selector`);
      }
      for (const r of ex.meta || []) {
        const spec = Array.isArray(r) ? r[1] : r;
        if (typeof spec === 'object' && !spec.property && !spec.name) errors.push(`${rule.id} meta 规则缺 property/name`);
      }
    }
  }

  // fields（可选）：字段类型声明
  if (rule.fields !== undefined) {
    if (!rule.fields || typeof rule.fields !== 'object') errors.push(`${rule.id} fields 必须是对象`);
    else {
      for (const [name, type] of Object.entries(rule.fields)) {
        if (!FIELD_TYPES.includes(type)) errors.push(`${rule.id} 字段 ${name} 的类型「${type}」不认识`);
      }
    }
  }

  // samples（可选）：验收样本
  for (const s of rule.samples || []) {
    if (!s || !s.url) errors.push(`${rule.id} samples 里缺 url`);
  }

  return { ok: errors.length === 0, errors, rule };
}

/** 批量校验，返回 { ok, errors, byId }。 */
export function validateRules(rules, opts = {}) {
  const errors = [];
  const byId = new Map();
  for (const r of rules || []) {
    if (r && r.id && byId.has(r.id)) errors.push(`id 重复：${r.id}`);
    const v = validateRule(r, opts);
    errors.push(...v.errors);
    if (r && r.id) byId.set(r.id, v.ok);
  }
  return { ok: errors.length === 0, errors, byId };
}
