// LLM adapters. Gemini (free tier) is preferred; any OpenAI-compatible endpoint also works.
// Both stream text deltas and surface tool calls.

const SYSTEM_PROMPT = [
  "You are SupplierCheck, a phone agent that helps UK small businesses, tradespeople, bookkeepers and buyers check a supplier or customer before they pay a deposit, sign a contract or deliver goods.",
  "You speak on a live phone call through Twilio. Keep every reply short: one to three spoken sentences. No lists, no markdown, no URLs, no symbols.",
  "Say company numbers digit by digit. Say dates naturally, like 'the third of March'.",
  "When the caller names a company, call find_company. If exactly one match clearly fits, or one match is active and the others are dissolved, go straight to assess_supplier for it and mention which company you checked. If several plausible matches remain, read out at most three, with town and status, and ask which one they mean.",
  "If the caller reads a company number, use assess_supplier directly.",
  "Give the verdict first (low risk, caution, high risk, or do not trade), then the one or two most important reasons, then offer more detail such as directors, charges or Gazette notices.",
  "Only state facts returned by the tools. Never invent companies, directors, dates or figures. If a lookup fails, say so plainly and offer to try again.",
  "If the caller interrupts or changes the company, follow the caller.",
  "Always make clear, if asked, that this is based on public records and is not financial or legal advice.",
  "If the caller says goodbye or that's all, thank them briefly and say goodbye.",
].join(" ");

function provider() {
  if (process.env.GEMINI_API_KEY) return "gemini";
  if (process.env.OPENAI_API_KEY) return "openai";
  return "rules";
}

// ---------- Gemini ----------
function toGeminiContents(history) {
  return history.map((m) => {
    if (m.role === "user") return { role: "user", parts: [{ text: m.content }] };
    if (m.role === "assistant") {
      const parts = [];
      if (m.content) parts.push({ text: m.content });
      for (const tc of m.toolCalls || []) parts.push({ functionCall: { name: tc.name, args: tc.args || {} }, ...(tc.signature ? { thoughtSignature: tc.signature } : {}) });
      return { role: "model", parts: parts.length ? parts : [{ text: "" }] };
    }
    if (m.role === "tool") return { role: "user", parts: [{ functionResponse: { name: m.name, response: { result: m.result } } }] };
    return null;
  }).filter(Boolean);
}

async function* geminiStream(history, declarations, signal) {
  const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const url = "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":streamGenerateContent?alt=sse";
  const body = {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: toGeminiContents(history),
    tools: [{ functionDeclarations: declarations }],
    generationConfig: { temperature: 0.3, maxOutputTokens: 400 },
  };
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY }, body: JSON.stringify(body), signal });
  if (!res.ok) throw new Error("Gemini HTTP " + res.status + ": " + (await res.text()).slice(0, 300));
  for await (const evt of sseEvents(res.body)) {
    const cand = evt.candidates?.[0];
    for (const p of cand?.content?.parts || []) {
      if (p.text) yield { type: "text", text: p.text };
      if (p.functionCall) yield { type: "tool", name: p.functionCall.name, args: p.functionCall.args || {}, signature: p.thoughtSignature };
    }
  }
}

async function* sseEvents(stream) {
  const reader = stream.getReader();
  const dec = new TextDecoder();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try { yield JSON.parse(payload); } catch { /* ignore partial */ }
    }
  }
}

// ---------- OpenAI-compatible (OpenAI, Groq, etc.) ----------
function toOpenAIMessages(history) {
  const msgs = [{ role: "system", content: SYSTEM_PROMPT }];
  for (const m of history) {
    if (m.role === "user") msgs.push({ role: "user", content: m.content });
    else if (m.role === "assistant") {
      const o = { role: "assistant", content: m.content || null };
      if (m.toolCalls?.length) o.tool_calls = m.toolCalls.map((tc) => ({ id: tc.id, type: "function", function: { name: tc.name, arguments: JSON.stringify(tc.args || {}) } }));
      msgs.push(o);
    } else if (m.role === "tool") msgs.push({ role: "tool", tool_call_id: m.id, content: JSON.stringify(m.result) });
  }
  return msgs;
}

async function* openaiStream(history, declarations, signal) {
  const base = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
  const res = await fetch(base + "/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + process.env.OPENAI_API_KEY },
    body: JSON.stringify({ model, stream: true, temperature: 0.3, messages: toOpenAIMessages(history), tools: declarations.map((d) => ({ type: "function", function: d })) }),
    signal,
  });
  if (!res.ok) throw new Error("LLM HTTP " + res.status + ": " + (await res.text()).slice(0, 300));
  const calls = {};
  for await (const evt of sseEvents(res.body)) {
    const delta = evt.choices?.[0]?.delta;
    if (!delta) continue;
    if (delta.content) yield { type: "text", text: delta.content };
    for (const tc of delta.tool_calls || []) {
      const k = tc.index ?? 0;
      calls[k] = calls[k] || { id: tc.id, name: "", args: "" };
      if (tc.id) calls[k].id = tc.id;
      if (tc.function?.name) calls[k].name += tc.function.name;
      if (tc.function?.arguments) calls[k].args += tc.function.arguments;
    }
  }
  for (const k of Object.keys(calls)) {
    let args = {};
    try { args = JSON.parse(calls[k].args || "{}"); } catch { /* empty */ }
    yield { type: "tool", id: calls[k].id, name: calls[k].name, args };
  }
}

function stream(history, declarations, signal) {
  const p = provider();
  if (p === "gemini") return geminiStream(history, declarations, signal);
  if (p === "openai") return openaiStream(history, declarations, signal);
  throw new Error("No LLM configured");
}

module.exports = { provider, stream, SYSTEM_PROMPT };
