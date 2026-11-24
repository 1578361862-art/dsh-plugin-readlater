/**
 * LLM 运行时 PoC v5 —— 最小验证：已知组合直接推理，完整落盘。
 */
const msgOf = e => String((e && (e.message || e)) || e).slice(0, 220);
function chunkText(c) {
  if (c == null) return '';
  if (typeof c === 'string') return c;
  if (typeof c === 'object') {
    if (c.type === 'block-start' || c.type === 'finish') return JSON.stringify(c).slice(0, 80);
    if (typeof c.delta === 'string') return c.delta;
    if (typeof c.text === 'string') return c.text;
    if (c.content) return chunkText(c.content);
    return JSON.stringify(c).slice(0, 120);
  }
  return String(c);
}
export async function runLlmPoc(llm, accessPath) {
  const ev = { startedAt: new Date().toISOString(), accessPath, ok: false, steps: [] };
  try {
    const messages = [
      { role: 'system', content: [{ type: 'text', text: '你是 JSON 转换器。只输出一个 JSON 对象。' }] },
      { role: 'user', content: [{ type: 'text', text: '把下面句子译成英文并返回 {"en":"..."}：你好，世界。' }] },
    ];
    const req = { provider: 'opencode-go', model: 'opencode-go/glm-5.3-flash', messages };
    const t0 = Date.now();
    const stream = llm.stream(req);
    const chunks = [];
    for await (const c of stream) chunks.push(chunkText(c));
    const text = chunks.join('');
    ev.steps.push({ step: 'inference', ok: true, ms: Date.now() - t0, chunks: chunks.length });
    ev.fullText = text;
    let parsed = null;
    try { parsed = JSON.parse(text.match(/\{[^{}]*\}/)?.[0] || ''); } catch (e) {}
    ev.jsonParsed = parsed;
    ev.ok = !!parsed;
  } catch (e) { ev.steps.push({ step: 'fatal', ok: false, err: msgOf(e) }); }
  ev.finishedAt = new Date().toISOString();
  return ev;
}
