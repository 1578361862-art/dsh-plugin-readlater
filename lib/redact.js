/**
 * 日志脱敏（DEV-33）。
 *
 * 原则：日志里绝不出现能当凭证用的东西。
 *   - xsec_token 之类的一次性通行证：小红书的 token 就是唯一通行证，漏一次等于把文章读权限交出去
 *   - cookie / authorization / session
 *   - 带 token 的完整 URL（URL 里 query 会被一起打出来）
 *   - profile 与家目录（含用户名，能定位到本机账户）
 *
 * 刻意做成「整段替换成占位符」而不是「打码一部分」：打码的长度与前缀都能被复原。
 */

/** 命中即整段抹掉的 query 参数名（小写比较） */
const SECRET_PARAMS = new Set([
  'xsec_token',
  'xsec_source',
  'token',
  'access_token',
  'refresh_token',
  'auth',
  'authorization',
  'cookie',
  'session',
  'sessionid',
  'ticket',
  'sign',
  'signature',
]);

// 占位符只用字母数字：放进 URL query 时不会被百分号编码（方括号会被编码成 %5B），
// 日志可读，hasSecret 也能直接比对
const REDACTED = 'REDACTED';

/** 把 URL 里的敏感 query 值换成占位符；不是 URL 就原样返回。 */
export function redactUrl(input) {
  const s = String(input ?? '');
  if (!s) return s;
  let u;
  try {
    u = new URL(s);
  } catch {
    return s;
  }
  let touched = false;
  for (const key of [...u.searchParams.keys()]) {
    const lower = key.toLowerCase();
    const value = u.searchParams.get(key) || '';
    if (SECRET_PARAMS.has(lower)) {
      u.searchParams.set(key, REDACTED);
      touched = true;
    } else if (/^https?:/i.test(value) || value.includes('://')) {
      // 嵌套 URL：小红书的错误页会把原地址塞进 redirectPath，
      // token 在那一层里。只抹外层会漏，必须递归进去。
      const inner = redactUrl(value);
      if (inner !== value) {
        u.searchParams.set(key, inner);
        touched = true;
      }
    }
  }
  return touched ? u.toString() : s;
}

/** 把文本里所有 http(s) URL 逐个脱敏。 */
export function redactText(input) {
  const s = String(input ?? '');
  if (!s) return s;
  const byUrl = s.replace(/https?:\/\/[^\s"'<>]+/g, (m) => redactUrl(m));
  // 兜底：不在 URL 里的 key=value（Cookie 头、日志里手打的参数）也要抹
  return byUrl.replace(
    new RegExp('(' + [...SECRET_PARAMS].join('|') + ')=([^&\\s;,"\'<>]+)', 'gi'),
    (m, key, value) => (value === REDACTED ? m : key + '=' + REDACTED),
  );
}

/**
 * 错误对象 → 可安全写日志的字符串。
 * 只取 message：stack 会带上调用处的完整 URL 与绝对路径。
 */
export function redactError(err) {
  if (err === null || err === undefined) return '';
  const msg = typeof err === 'string' ? err : err.message || String(err);
  return redactText(msg);
}

/** 抹掉家目录前缀，避免日志里出现用户名。 */
export function redactPath(input, home) {
  const s = String(input ?? '');
  const h = String(home || '');
  if (!h || !s) return s;
  return s.split(h).join('~');
}

/** 一步到位：日志里用它。 */
export function safeLogValue(err, home) {
  return redactPath(redactError(err), home);
}

/** 判断一段文本里还剩没剩敏感参数（自检与测试用）。 */
/** 判断一段文本里还剩没剩敏感参数（自检与测试用）。 */
export function hasSecret(text) {
  let s = String(text ?? "").toLowerCase();
  if (!s) return false;
  // URL 编码过的形态（redirectPath=...%3Fxsec_token%3Dxxx）也要认，
  // 否则嵌套地址里的 token 会被判成「没有敏感信息」
  try {
    s = decodeURIComponent(s);
  } catch {
    /* 不是合法编码就按原样查 */
  }
  for (const key of SECRET_PARAMS) {
    let at = s.indexOf(key + "=");
    while (at >= 0) {
      const rest = s.slice(at + key.length + 1);
      if (!rest.startsWith(REDACTED.toLowerCase())) return true;
      at = s.indexOf(key + "=", at + key.length + 1);
    }
  }
  return false;
}
