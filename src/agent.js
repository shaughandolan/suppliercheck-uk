// Conversation brain shared by the Twilio ConversationRelay socket, the browser simulator and the text API.
const llm = require("./llm");
const tools = require("./tools");
const ch = require("./companiesHouse");
const { assessSupplier, spokenDate } = require("./risk");
const { extractCompanyQuery, spellNumber, forSpeech } = require("./speech");

const GOODBYE = /\b(goodbye|bye|that's all|thats all|that is all|hang up|nothing else|no thanks)\b/i;

class Session {
  constructor({ onEvent } = {}) {
    this.history = [];
    this.onEvent = onEvent || (() => {});
    this.lastAssessment = null;
    this.candidates = [];
    this.pending = null; // { company } awaiting yes/no confirmation
    this.turn = 0;
    this.controller = null;
    this.spoken = "";
  }

  emit(evt) { try { this.onEvent(evt); } catch { /* ignore */ } }

  // Caller interrupted playback: keep only what was actually heard.
  interrupt(utteranceUntilInterrupt) {
    if (this.controller) this.controller.abort();
    const heard = (utteranceUntilInterrupt || "").trim();
    for (let i = this.history.length - 1; i >= 0; i--) {
      if (this.history[i].role === "assistant" && this.history[i].content) {
        this.history[i].content = heard ? heard + " [caller interrupted]" : "[caller interrupted before hearing the reply]";
        break;
      }
    }
    this.emit({ type: "interrupt", heard });
  }

  abort() { if (this.controller) this.controller.abort(); }

  // Runs one caller turn. onSentence receives speakable chunks as soon as they are ready.
  async respond(userText, onSentence) {
    const myTurn = ++this.turn;
    if (this.controller) this.controller.abort();
    this.controller = new AbortController();
    const signal = this.controller.signal;
    const text = String(userText || "").trim();
    this.emit({ type: "caller", text });
    this.history.push({ role: "user", content: text });
    this.spoken = "";
    const say = (chunk) => {
      if (myTurn !== this.turn || signal.aborted) return;
      const s = forSpeech(chunk);
      if (!s) return;
      this.spoken += (this.spoken ? " " : "") + s;
      onSentence(s);
    };
    try {
      if (llm.provider() === "rules") await this.rulesTurn(text, say, signal);
      else await this.llmTurn(say, signal);
    } catch (err) {
      if (err.name === "AbortError" || signal.aborted) return { aborted: true, spoken: this.spoken };
      console.error("agent error:", err.message);
      this.emit({ type: "error", message: err.message });
      // Graceful degradation: fall back to the rules brain for this turn.
      try { await this.rulesTurn(text, say, signal, true); }
      catch { say("Sorry, something went wrong on my side. Could you say that again?"); }
    }
    if (myTurn !== this.turn || signal.aborted) return { aborted: true, spoken: this.spoken };
    const end = GOODBYE.test(text) && /\b(bye|goodbye|take care)\b/i.test(this.spoken);
    this.emit({ type: "agent", text: this.spoken });
    return { aborted: false, spoken: this.spoken, end };
  }

  async llmTurn(say, signal) {
    for (let hop = 0; hop < 5; hop++) {
      let buffer = "";
      let reply = "";
      const calls = [];
      for await (const ev of llm.stream(this.history, tools.declarations, signal)) {
        if (signal.aborted) return;
        if (ev.type === "text") {
          buffer += ev.text;
          reply += ev.text;
          // Flush complete sentences to Twilio early to cut latency.
          let m;
          while ((m = buffer.match(/^([\s\S]*?[.!?])(\s+|$)/)) && (m[2] || buffer.length > 220)) {
            say(m[1]);
            buffer = buffer.slice(m[0].length);
            if (!m[2]) break;
          }
        } else if (ev.type === "tool") {
          calls.push({ id: ev.id || "call_" + Math.random().toString(36).slice(2, 9), name: ev.name, args: ev.args, signature: ev.signature });
        }
      }
      if (buffer.trim()) say(buffer);
      if (!calls.length) {
        this.history.push({ role: "assistant", content: reply.trim() });
        return;
      }
      this.history.push({ role: "assistant", content: reply.trim(), toolCalls: calls });
      if (!reply.trim()) say(this.filler(calls[0].name));
      const results = await Promise.all(calls.map((c) => tools.runTool(c.name, c.args, {
        onTool: (t) => this.emit({ type: "tool", ...t }),
        onAssessment: (a) => { this.lastAssessment = a; this.emit({ type: "assessment", assessment: a }); },
      })));
      calls.forEach((c, i) => this.history.push({ role: "tool", id: c.id, name: c.name, result: results[i] }));
    }
    say("Sorry, I'm having trouble finishing that check. Could you tell me the company name again?");
  }

  filler(toolName) {
    if (toolName === "assess_supplier") return "Thanks, I'm checking the register and The Gazette now.";
    if (toolName === "compare_suppliers") return "Okay, I'm comparing both companies now.";
    return "One moment, I'm looking that up on Companies House.";
  }

  // ---------- Rules brain: works with no LLM key, and as a safety net if the LLM fails ----------
  async rulesTurn(text, say, signal, recovering = false) {
    const lower = text.toLowerCase();
    const ctx = {
      onTool: (t) => this.emit({ type: "tool", ...t }),
      onAssessment: (a) => { this.lastAssessment = a; this.emit({ type: "assessment", assessment: a }); },
    };
    const reply = (s) => { say(s); this.history.push({ role: "assistant", content: s }); };

    if (GOODBYE.test(lower)) return reply("Thanks for calling SupplierCheck. Goodbye.");
    if (/\b(repeat|say that again|pardon|what did you say)\b/.test(lower) && this.lastAssessment) return reply(this.summarise(this.lastAssessment));

    // Follow-up questions about the last company checked.
    const a = this.lastAssessment;
    if (a && /\b(director|directors|who runs|officer|officers|owner)\b/.test(lower)) {
      const list = (a.officers?.active || []).filter((o) => /director|member/i.test(o.role)).slice(0, 4).map((o) => this.personName(o.name));
      return reply(list.length ? "The active directors of " + a.company.name + " are " + list.join(", ") + ". Anything else?" : "I couldn't find active directors listed for " + a.company.name + ".");
    }
    if (a && /\b(charge|charges|loan|secured|mortgage)\b/.test(lower)) {
      const c = a.charges || { registered: 0, outstanding: 0 };
      return reply(a.company.name + " has " + c.registered + " registered charge" + (c.registered === 1 ? "" : "s") + ", of which " + c.outstanding + " " + (c.outstanding === 1 ? "is" : "are") + " outstanding. Anything else?");
    }
    if (a && /\b(gazette|insolvenc\w*|notice|notices)\b/.test(lower)) {
      const g = a.gazette || { insolvencyNotices: 0, latest: [] };
      return reply(g.insolvencyNotices ? "The Gazette has " + g.insolvencyNotices + " insolvency notice" + (g.insolvencyNotices === 1 ? "" : "s") + " for " + a.company.name + ", the latest dated " + spokenDate(g.latest[0]?.date) + "." : "I found no insolvency notices for " + a.company.name + " in The Gazette.");
    }
    if (a && /\b(why|reason|reasons|explain|detail|details|more)\b/.test(lower)) {
      const reasons = a.flags.length ? a.flags.map((f) => f.text).join(" ") : a.positives.join(" ");
      return reply(reasons + " " + a.disclaimer);
    }
    if (a && /\b(address|registered office|where)\b/.test(lower)) return reply("The registered office of " + a.company.name + " is " + a.company.registeredOffice + ".");

    // Choosing from candidates.
    if (this.candidates.length) {
      const pick = this.pickCandidate(lower);
      if (pick) { this.candidates = []; return this.assessAndSay(pick.number, reply, ctx, signal); }
    }
    if (this.pending && /^(yes|yeah|yep|correct|that's right|thats right|right)\b/.test(lower)) {
      const p = this.pending; this.pending = null;
      return this.assessAndSay(p.number, reply, ctx, signal);
    }

    const query = extractCompanyQuery(text);
    if (!query || query.length < 2 || /^(hello|hi|hey)$/i.test(query)) {
      return reply(recovering ? "Sorry, I had a problem there. Which company would you like me to check?" : "Which company would you like me to check? You can say the name or the company number.");
    }
    this.emit({ type: "tool", name: "find_company", args: { query }, ms: 0 });
    let hits;
    try { hits = await ch.searchCompanies(query, 5); }
    catch (err) { return reply("Sorry, I couldn't reach Companies House just now. Could you try again in a moment?"); }
    if (signal.aborted) return;
    if (!hits.length) return reply("I couldn't find a company called " + query + ". Could you spell the name, or read out the company number?");
    const isLive = (h) => !/dissolved|closed/.test(String(h.status));
    const active = hits.filter(isLive);
    const exact = hits.filter((h) => this.norm(h.name) === this.norm(query));
    const suffixGiven = /\b(ltd|limited|plc|llp)\b\.?/i.test(query);
    const qn = this.norm(query);
    const prefixLive = hits.filter((h) => isLive(h) && this.norm(h.name).startsWith(qn));
    let chosen = null;
    if (hits.length === 1) chosen = hits[0];
    else if (exact.length === 1 && (suffixGiven || prefixLive.filter((h) => this.norm(h.name) !== this.norm(query)).length === 0)) chosen = exact[0];
    else if (exact.length === 0 && prefixLive.length === 1 && qn.length >= 6) chosen = prefixLive[0];
    else if (exact.length > 1 && exact.filter((h) => !/dissolved/.test(String(h.status))).length === 1) chosen = exact.find((h) => !/dissolved/.test(String(h.status)));
    else if (active.length === 1 && this.norm(active[0].name).startsWith(this.norm(query))) chosen = active[0];
    if (chosen) return this.assessAndSay(chosen.number, reply, ctx, signal);
    this.candidates = hits.slice(0, 3);
    const opts = this.candidates.map((h, i) => (i + 1) + ": " + h.name + ", " + (h.status === "dissolved" ? "dissolved" : "incorporated " + (h.statusDate || "")) + (h.address ? ", " + this.town(h.address) : ""));
    return reply("I found several companies. " + opts.join(". ") + ". Which one do you mean? You can say first, second or third.");
  }

  async assessAndSay(number, reply, ctx, signal) {
    let a;
    try { a = await tools.runTool("assess_supplier", { company_number: number }, ctx); }
    catch { a = null; }
    if (signal.aborted) return;
    if (!a || !a.found) return reply("Sorry, I couldn't pull the record for that company. Could you try another name or number?");
    return reply(this.summarise(a));
  }

  summarise(a) {
    const verdictLine = {
      "low risk": "Verdict: low risk.",
      caution: "Verdict: caution.",
      "high risk": "Verdict: high risk.",
      "do not trade": "Verdict: do not trade.",
    }[a.verdict] || "";
    const reasons = (a.flags.length ? a.flags.slice(0, 3).map((f) => f.text) : a.positives.slice(0, 2)).join(" ");
    return a.company.name + ", company number " + spellNumber(a.company.number) + ". " + verdictLine + " " + reasons + " Would you like the directors, charges, or another company?";
  }

  pickCandidate(lower) {
    const ord = [["first", "1", "one"], ["second", "2", "two"], ["third", "3", "three"]];
    const words = [["first", "1st"], ["second", "2nd"], ["third", "3rd"]];
    for (let i = 0; i < this.candidates.length; i++) if (words[i].some((w) => new RegExp("\\b" + w + "\\b").test(lower))) return this.candidates[i];
    const m = lower.match(/\b(?:number\s+)?(one|two|three|1|2|3)\b/);
    if (m && !/\b(ltd|limited|plc)\b/.test(lower)) { const i = { one: 0, 1: 0, two: 1, 2: 1, three: 2, 3: 2 }[m[1]]; if (this.candidates[i]) return this.candidates[i]; }
    return this.candidates.find((c) => lower.includes(c.name.toLowerCase().replace(/ (ltd|limited|plc)\.?$/, ""))) || null;
  }

  norm(s) { return String(s || "").toLowerCase().replace(/&/g, "and").replace(/\b(limited|ltd|plc|llp)\b\.?/g, "").replace(/[^a-z0-9]/g, ""); }
  town(addr) { const parts = String(addr).split(",").map((p) => p.trim()).filter(Boolean); return parts.length >= 2 ? parts[parts.length - 2] : parts[0] || ""; }
  personName(n) { const [last, first] = String(n).split(",").map((s) => s.trim()); return first ? first.split(" ")[0] + " " + this.cap(last) : n; }
  cap(s) { return String(s || "").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()); }
}

module.exports = { Session };
