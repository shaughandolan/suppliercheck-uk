// SupplierCheck UK: Twilio ConversationRelay voice agent + browser simulator + live dashboard.
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const express = require("express");
const { WebSocketServer } = require("ws");
const { Session } = require("./agent");
const llm = require("./llm");

const PORT = Number(process.env.PORT || 3000);
const app = express();
app.use(express.urlencoded({ extended: false }));
app.use(express.json());
app.use(express.static(path.join(__dirname, "..", "public")));

// ---------- live event feed for the dashboard ----------
const listeners = new Set();
const recent = [];
function broadcast(evt) {
  const e = { ...evt, at: new Date().toISOString() };
  recent.push(e);
  if (recent.length > 200) recent.shift();
  for (const res of listeners) res.write("data: " + JSON.stringify(e) + "\n\n");
}
app.get("/events", (req, res) => {
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  res.flushHeaders();
  for (const e of recent) res.write("data: " + JSON.stringify(e) + "\n\n");
  listeners.add(res);
  req.on("close", () => listeners.delete(res));
});

app.get("/health", (req, res) => res.json({ ok: true, brain: llm.provider(), companiesHouse: process.env.COMPANIES_HOUSE_API_KEY ? "official API" : "public register pages" }));

// ---------- Twilio signature validation ----------
function publicUrl(req) {
  const base = process.env.PUBLIC_URL ? process.env.PUBLIC_URL.replace(/\/$/, "") : null;
  if (base) return base + req.originalUrl;
  const proto = req.headers["x-forwarded-proto"] || req.protocol;
  return proto + "://" + req.headers.host + req.originalUrl;
}
function validTwilioSignature(url, params, signature) {
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (!token) return true; // validation disabled until the token is configured
  if (!signature) return false;
  const data = url + Object.keys(params || {}).sort().map((k) => k + params[k]).join("");
  const expected = crypto.createHmac("sha1", token).update(Buffer.from(data, "utf-8")).digest("base64");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function checkHttpSignature(req, res, next) {
  if (!validTwilioSignature(publicUrl(req), req.body, req.headers["x-twilio-signature"])) return res.status(403).send("Invalid Twilio signature");
  next();
}

function wsUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, "").replace(/^http/, "ws") + "/ws";
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  return "wss://" + host + "/ws";
}
function escapeXml(s) {
  return String(s).replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" }[c]));
}

const WELCOME = "Hello, you're through to SupplierCheck. Tell me the name or company number of the supplier you'd like me to check.";

// Inbound call webhook: hand the call to ConversationRelay.
app.post("/voice", checkHttpSignature, (req, res) => {
  broadcast({ type: "call", direction: req.body?.Direction || "inbound", from: mask(req.body?.From), callSid: req.body?.CallSid });
  const attrs = {
    url: wsUrl(req),
    welcomeGreeting: WELCOME,
    language: "en-GB",
    interruptible: "speech",
    interruptSensitivity: "medium",
    ignoreBackchannel: "true",
    dtmfDetection: "true",
    hints: "Companies House, company number, supplier, limited, liquidation, dissolved, directors, Gazette, confirmation statement",
  };
  if (process.env.TTS_VOICE) { attrs.ttsProvider = process.env.TTS_PROVIDER || "Google"; attrs.voice = process.env.TTS_VOICE; }
  const attrStr = Object.entries(attrs).map(([k, v]) => k + '="' + escapeXml(v) + '"').join(" ");
  res.type("text/xml").send('<?xml version="1.0" encoding="UTF-8"?><Response><Connect action="/voice/after"><ConversationRelay ' + attrStr + ' /></Connect></Response>');
});

// After ConversationRelay ends, say goodbye politely unless the caller hung up.
app.post("/voice/after", checkHttpSignature, (req, res) => {
  broadcast({ type: "call-ended", callSid: req.body?.CallSid });
  res.type("text/xml").send('<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>');
});

function mask(n) { return n ? String(n).replace(/\d(?=\d{3})/g, "•") : ""; }

// Text API for quick testing without a phone: POST /api/chat { sessionId, text }
const textSessions = new Map();
app.post("/api/chat", async (req, res) => {
  const id = String(req.body.sessionId || "default");
  if (req.body.reset) textSessions.delete(id);
  if (!textSessions.has(id)) textSessions.set(id, new Session({ onEvent: (e) => broadcast({ ...e, channel: "text", session: id }) }));
  const out = [];
  const r = await textSessions.get(id).respond(String(req.body.text || ""), (s) => out.push(s));
  res.json({ reply: out.join(" "), brain: llm.provider(), end: Boolean(r.end), assessment: textSessions.get(id).lastAssessment });
});

// Optional: trigger an outbound call to a judge's number (needs an upgraded Twilio account).
app.post("/call", async (req, res) => {
  const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER } = process.env;
  const to = String(req.body.to || "");
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_PHONE_NUMBER) return res.status(400).json({ error: "Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_PHONE_NUMBER" });
  if (!/^\+\d{8,15}$/.test(to)) return res.status(400).json({ error: "Use E.164 format, e.g. +447700900123" });
  const base = process.env.PUBLIC_URL || ("https://" + req.headers.host);
  const body = new URLSearchParams({ To: to, From: TWILIO_PHONE_NUMBER, Url: base.replace(/\/$/, "") + "/voice", Method: "POST" });
  const r = await fetch("https://api.twilio.com/2010-04-01/Accounts/" + TWILIO_ACCOUNT_SID + "/Calls.json", {
    method: "POST",
    headers: { Authorization: "Basic " + Buffer.from(TWILIO_ACCOUNT_SID + ":" + TWILIO_AUTH_TOKEN).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const j = await r.json();
  res.status(r.ok ? 200 : 502).json(r.ok ? { ok: true, callSid: j.sid } : { error: j.message });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/ws") {
    const base = process.env.PUBLIC_URL ? process.env.PUBLIC_URL.replace(/\/$/, "").replace(/^http/, "ws") : "wss://" + req.headers.host;
    if (!validTwilioSignature(base + "/ws", {}, req.headers["x-twilio-signature"])) { socket.write("HTTP/1.1 403 Forbidden\r\n\r\n"); socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => handleRelay(ws, "phone"));
  } else if (url.pathname === "/sim") {
    wss.handleUpgrade(req, socket, head, (ws) => handleRelay(ws, "simulator"));
  } else {
    socket.destroy();
  }
});

// Speaks the ConversationRelay WebSocket protocol. The browser simulator uses the same messages.
function handleRelay(ws, channel) {
  const send = (obj) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj)); };
  const session = new Session({ onEvent: (e) => broadcast({ ...e, channel }) });
  let callSid = "";
  let speaking = Promise.resolve();

  const speak = (text, last) => send({ type: "text", token: text + (last ? "" : " "), last: Boolean(last) });

  async function turn(text) {
    const chunks = [];
    let finished = false;
    const result = session.respond(text, (s) => { chunks.push(s); speak(s, false); });
    const r = await result;
    finished = true;
    if (r.aborted) return;
    send({ type: "text", token: "", last: true });
    if (channel === "simulator") send({ type: "sim-turn-done", spoken: r.spoken });
    if (r.end) setTimeout(() => send({ type: "end", handoffData: JSON.stringify({ reason: "caller said goodbye" }) }), 4000);
    void speaking; void finished;
  }

  ws.on("message", async (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    switch (msg.type) {
      case "setup":
        callSid = msg.callSid || "";
        broadcast({ type: "setup", channel, callSid, from: mask(msg.from) });
        if (channel === "simulator") speak(WELCOME, true);
        break;
      case "prompt":
        if (msg.last === false) break;
        if (msg.voicePrompt && msg.voicePrompt.trim()) await turn(msg.voicePrompt.trim());
        break;
      case "dtmf":
        break;
      case "interrupt":
        session.interrupt(msg.utteranceUntilInterrupt);
        break;
      case "error":
        console.error("ConversationRelay error:", msg.description);
        broadcast({ type: "error", channel, message: msg.description });
        break;
      default:
        break;
    }
  });
  ws.on("close", () => { session.abort(); broadcast({ type: "closed", channel, callSid }); });
}

server.listen(PORT, () => {
  console.log("SupplierCheck UK listening on http://localhost:" + PORT + "  (brain: " + llm.provider() + ")");
  if (!process.env.TWILIO_AUTH_TOKEN) console.log("Note: TWILIO_AUTH_TOKEN not set, so Twilio signature validation is off.");
});
