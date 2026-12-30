// UK Companies House lookups.
// Default: the free public register pages at find-and-update.company-information.service.gov.uk (no key).
// Optional: the official REST API when COMPANIES_HOUSE_API_KEY is set (free key from Companies House).
const { fetchText } = require("./http");

const WEB = "https://find-and-update.company-information.service.gov.uk";
const API = "https://api.company-information.service.gov.uk";

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", pound: "£" };
function decode(s) {
  return String(s || "")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}
function text(html) {
  return decode(String(html || "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}
function byId(html, id) {
  const re = new RegExp('id="' + id + '"[^>]*>([\\s\\S]*?)</', "i");
  const m = html.match(re);
  return m ? text(m[1]) : "";
}

function normaliseNumber(raw) {
  let n = String(raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (/^\d+$/.test(n) && n.length > 0 && n.length < 8) n = n.padStart(8, "0");
  return /^(\d{8}|[A-Z]{2}\d{6}|[A-Z]\d{7})$/.test(n) ? n : null;
}

function parseSearch(html) {
  const out = [];
  const re = /<li class="type-company">([\s\S]*?)<\/li>/g;
  let m;
  while ((m = re.exec(html))) {
    const li = m[1];
    const href = (li.match(/href="\/company\/([^"\/]+)"/) || [])[1];
    if (!href) continue;
    const title = text((li.match(/<a[^>]*>([\s\S]*?)<\/a>/) || [])[1]);
    const paras = [...li.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)].map((p) => text(p[1])).filter(Boolean);
    const meta = paras.find((p) => p.includes(href)) || paras[0] || "";
    const address = paras.filter((p) => p !== meta && !/^Matching previous names/i.test(p)).join(", ");
    let status = "unknown";
    let statusDate = "";
    let sm;
    if ((sm = meta.match(/Dissolved on\s+(.+?\d{4})/))) { status = "dissolved"; statusDate = sm[1].trim(); }
    else if ((sm = meta.match(/Incorporated on\s+(.+?\d{4})/))) { status = "incorporated"; statusDate = sm[1].trim(); }
    else if (/Registered on/.test(meta)) status = "registered";
    else if (/Closed/.test(meta)) status = "closed";
    out.push({ number: href, name: title, status, statusDate, address });
  }
  return out;
}

function overviewLines(html) {
  const stripped = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, "");
  return decode(stripped.replace(/<[^>]+>/g, "\n")).split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
}

function parseOverview(html, number) {
  const L = overviewLines(html);
  const after = (label) => {
    const i = L.indexOf(label);
    return i >= 0 && i + 1 < L.length ? L[i + 1] : "";
  };
  const h1 = html.match(/<h1[^>]*heading-xlarge[^>]*>([\s\S]*?)<\/h1>/) || html.match(/<p[^>]*heading-xlarge[^>]*>([\s\S]*?)<\/p>/);
  const name = text(h1 ? h1[1] : "");
  const status = byId(html, "company-status") || after("Company status");
  const incorporated = byId(html, "company-creation-date") || after("Incorporated on") || after("Registered on");
  const dissolvedOn = after("Dissolved on") || after("Closed on");
  const warnings = [];
  for (let i = 0; i < L.length; i++) if (L[i] === "Warning" && L[i + 1]) warnings.push(L[i + 1]);
  const accountsIdx = L.indexOf("Accounts");
  const csIdx = L.indexOf("Confirmation statement");
  const accounts = {};
  if (accountsIdx >= 0) {
    const end = csIdx > accountsIdx ? csIdx : L.length;
    const seg = L.slice(accountsIdx, end);
    const due = seg.indexOf("due by");
    if (due >= 0) accounts.nextDue = seg[due + 1];
    const last = seg.findIndex((l) => /^Last accounts made up to/.test(l));
    if (last >= 0) accounts.lastMadeUpTo = seg[last + 1];
  }
  const confirmation = {};
  if (csIdx >= 0) {
    const seg = L.slice(csIdx, csIdx + 10);
    const due = seg.indexOf("due by");
    if (due >= 0) confirmation.nextDue = seg[due + 1];
    const last = seg.indexOf("Last statement dated");
    if (last >= 0) confirmation.lastDated = seg[last + 1];
  }
  const sicIdx = L.indexOf("Nature of business (SIC)");
  const sic = [];
  if (sicIdx >= 0) for (let i = sicIdx + 1; i < L.length && /^\d{4,5}\s*-/.test(L[i]); i++) sic.push(L[i]);
  const prevNames = [];
  const pn = L.indexOf("Previous company names");
  if (pn >= 0) {
    const start = L.indexOf("Period", pn);
    if (start >= 0) {
      for (let i = start + 1; i + 2 < L.length; i += 3) {
        if (/^Tell us what you think/.test(L[i]) || /^Name$/.test(L[i])) break;
        prevNames.push(L[i]);
      }
    }
  }
  const address = after("Registered office address");
  return {
    number,
    name,
    status,
    incorporated,
    dissolvedOn: dissolvedOn || null,
    registeredOffice: address,
    defaultAddress: /COMPANIES HOUSE DEFAULT ADDRESS/i.test(address),
    type: after("Company type"),
    accounts,
    accountsOverdue: warnings.some((w) => /accounts overdue/i.test(w)),
    confirmationStatement: confirmation,
    confirmationOverdue: warnings.some((w) => /confirmation statement overdue/i.test(w)),
    warnings,
    sic,
    previousNames: prevNames,
    source: WEB + "/company/" + number,
  };
}

function parseOfficers(html) {
  const head = text((html.match(/id="company-appointments">([\s\S]*?)<\/h2>/) || [])[1]);
  const counts = head.match(/(\d+)\s+officers?\s*\/\s*(\d+)\s+resignations?/i);
  const officers = [];
  const re = /<div class="appointment-(\d+)">([\s\S]*?)(?=<div class="appointment-\d+">|$)/g;
  let m;
  while ((m = re.exec(html))) {
    const b = m[2];
    const n = m[1];
    const resigned = new RegExp('id="officer-status-tag-' + n + '"[^>]*>\\s*Resigned', "i").test(b);
    officers.push({
      name: byId(b, "officer-name-" + n),
      role: byId(b, "officer-role-" + n),
      status: resigned ? "resigned" : "active",
      appointed: byId(b, "officer-appointed-on-" + n),
      resignedOn: byId(b, "officer-resigned-on-" + n) || null,
    });
  }
  return {
    total: counts ? +counts[1] : officers.length,
    resignations: counts ? +counts[2] : officers.filter((o) => o.status === "resigned").length,
    officers,
  };
}

function parseCharges(html) {
  const reg = html.match(/(\d+)\s+charges?\s+registered/i);
  const br = html.match(/(\d+)\s+outstanding,\s*(\d+)\s+satisfied,\s*(\d+)\s+part satisfied/i);
  return {
    registered: reg ? +reg[1] : 0,
    outstanding: br ? +br[1] : 0,
    satisfied: br ? +br[2] : 0,
    partSatisfied: br ? +br[3] : 0,
  };
}

const cache = new Map();
const TTL = 10 * 60 * 1000;
async function cached(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < TTL) return hit.v;
  const v = await fn();
  cache.set(key, { t: Date.now(), v });
  return v;
}

async function apiGet(path) {
  const key = process.env.COMPANIES_HOUSE_API_KEY;
  const res = await fetch(API + path, {
    headers: { Authorization: "Basic " + Buffer.from(key + ":").toString("base64"), Accept: "application/json" },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("Companies House API HTTP " + res.status);
  return res.json();
}

async function getProfile(number) {
  const n = normaliseNumber(number);
  if (!n) throw new Error("Not a valid company number: " + number);
  return cached("p:" + n, async () => {
    if (process.env.COMPANIES_HOUSE_API_KEY) {
      const c = await apiGet("/company/" + n);
      if (!c) return null;
      const today = new Date();
      const od = (d) => Boolean(d && new Date(d) < today);
      const addr = Object.values(c.registered_office_address || {}).join(", ");
      return {
        number: n,
        name: c.company_name,
        status: c.company_status || "",
        statusDetail: c.company_status_detail || null,
        incorporated: c.date_of_creation || "",
        dissolvedOn: c.date_of_cessation || null,
        registeredOffice: addr,
        defaultAddress: /COMPANIES HOUSE DEFAULT ADDRESS/i.test(addr),
        type: c.type || "",
        accounts: { nextDue: c.accounts?.next_due || "", lastMadeUpTo: c.accounts?.last_accounts?.made_up_to || "" },
        accountsOverdue: Boolean(c.accounts?.overdue ?? od(c.accounts?.next_due)),
        confirmationStatement: { nextDue: c.confirmation_statement?.next_due || "", lastDated: c.confirmation_statement?.last_made_up_to || "" },
        confirmationOverdue: Boolean(c.confirmation_statement?.overdue ?? od(c.confirmation_statement?.next_due)),
        warnings: [],
        sic: c.sic_codes || [],
        previousNames: (c.previous_company_names || []).map((p) => p.name),
        hasInsolvencyHistory: Boolean(c.has_insolvency_history),
        source: WEB + "/company/" + n,
      };
    }
    const r = await fetchText(WEB + "/company/" + n);
    if (r.status === 404 || !r.text) return null;
    return parseOverview(r.text, n);
  });
}

async function searchCompanies(query, limit = 5) {
  const q = String(query || "").trim();
  if (!q) return [];
  return cached("s:" + q.toLowerCase() + ":" + limit, async () => {
    const num = normaliseNumber(q);
    if (num) {
      const p = await getProfile(num).catch(() => null);
      return p ? [{ number: num, name: p.name, status: String(p.status).toLowerCase(), address: p.registeredOffice }] : [];
    }
    if (process.env.COMPANIES_HOUSE_API_KEY) {
      const r = await apiGet("/search/companies?q=" + encodeURIComponent(q) + "&items_per_page=" + limit);
      return (r?.items || []).map((i) => ({ number: i.company_number, name: i.title, status: i.company_status, address: i.address_snippet || "" }));
    }
    const r = await fetchText(WEB + "/search/companies?q=" + encodeURIComponent(q));
    return parseSearch(r.text).slice(0, limit);
  });
}

async function getOfficers(number) {
  const n = normaliseNumber(number);
  return cached("o:" + n, async () => {
    if (process.env.COMPANIES_HOUSE_API_KEY) {
      const r = await apiGet("/company/" + n + "/officers?items_per_page=50");
      const items = r?.items || [];
      return {
        total: r?.total_results ?? items.length,
        resignations: r?.resigned_count ?? items.filter((o) => o.resigned_on).length,
        officers: items.map((o) => ({ name: o.name, role: o.officer_role, status: o.resigned_on ? "resigned" : "active", appointed: o.appointed_on || "", resignedOn: o.resigned_on || null })),
      };
    }
    const r = await fetchText(WEB + "/company/" + n + "/officers");
    return r.status === 404 ? { total: 0, resignations: 0, officers: [] } : parseOfficers(r.text);
  });
}

async function getCharges(number) {
  const n = normaliseNumber(number);
  return cached("c:" + n, async () => {
    if (process.env.COMPANIES_HOUSE_API_KEY) {
      const r = await apiGet("/company/" + n + "/charges?items_per_page=100");
      if (!r) return { registered: 0, outstanding: 0, satisfied: 0, partSatisfied: 0 };
      const total = r.total_count ?? 0;
      return { registered: total, outstanding: total - (r.satisfied_count ?? 0) - (r.part_satisfied_count ?? 0), satisfied: r.satisfied_count ?? 0, partSatisfied: r.part_satisfied_count ?? 0 };
    }
    const r = await fetchText(WEB + "/company/" + n + "/charges");
    return r.status === 404 ? { registered: 0, outstanding: 0, satisfied: 0, partSatisfied: 0 } : parseCharges(r.text);
  });
}

module.exports = { searchCompanies, getProfile, getOfficers, getCharges, parseSearch, parseOverview, parseOfficers, parseCharges, normaliseNumber, WEB };
