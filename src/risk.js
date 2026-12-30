// Deterministic, explainable supplier risk score built only from public-register facts.
const ch = require("./companiesHouse");
const gazette = require("./gazette");

const MONTHS = { january: 0, february: 1, march: 2, april: 3, may: 4, june: 5, july: 6, august: 7, september: 8, october: 9, november: 10, december: 11 };
function parseDate(s) {
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return new Date(s);
  const m = String(s).match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
  if (!m || MONTHS[m[2].toLowerCase()] === undefined) return null;
  return new Date(Date.UTC(+m[3], MONTHS[m[2].toLowerCase()], +m[1]));
}
function monthsBetween(a, b) {
  return (b - a) / (1000 * 60 * 60 * 24 * 30.44);
}
function spokenDate(s) {
  const d = parseDate(s);
  if (!d) return s || "";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

async function assessSupplier(number, now = new Date()) {
  const profile = await ch.getProfile(number);
  if (!profile) return { found: false, number };
  const [officers, charges, gaz] = await Promise.all([
    ch.getOfficers(profile.number).catch(() => null),
    ch.getCharges(profile.number).catch(() => null),
    gazette.insolvencyNotices(profile.number, profile.name).catch(() => ({ count: 0, notices: [], error: "Gazette unavailable" })),
  ]);

  const flags = [];
  let score = 0;
  const add = (points, severity, text) => { score += points; flags.push({ severity, text, points }); };
  const status = String(profile.status || "").toLowerCase();

  if (/dissolved|closed|converted/.test(status)) add(100, "critical", "The company is " + status + (profile.dissolvedOn ? ", on " + spokenDate(profile.dissolvedOn) : "") + ".");
  else if (/liquidation/.test(status)) add(100, "critical", "The company is in liquidation.");
  else if (/administration/.test(status)) add(95, "critical", "The company is in administration.");
  else if (/receivership/.test(status)) add(95, "critical", "The company is in receivership.");
  else if (/insolvency/.test(status)) add(90, "critical", "The company is in an insolvency procedure.");
  else if (/strike/.test(status + " " + (profile.statusDetail || ""))) add(60, "high", "There is a proposal to strike the company off the register.");
  else if (status && !/active|open|registered/.test(status)) add(30, "medium", "Company status is " + profile.status + ".");

  const recentGaz = (gaz.notices || []).filter((n) => { const d = parseDate(n.date); return d && monthsBetween(d, now) <= 24; });
  if (recentGaz.length) add(45, "high", recentGaz.length + " insolvency notice" + (recentGaz.length > 1 ? "s" : "") + " in The Gazette in the last two years, the latest on " + spokenDate(recentGaz[0].date) + ".");
  else if (gaz.count) add(10, "low", "Older insolvency notices appear in The Gazette.");
  if (profile.hasInsolvencyHistory && !recentGaz.length) add(25, "medium", "Companies House records an insolvency history.");

  if (profile.accountsOverdue) add(25, "medium", "Accounts are overdue" + (profile.accounts?.nextDue ? " (were due " + spokenDate(profile.accounts.nextDue) + ")" : "") + ".");
  if (profile.confirmationOverdue) add(15, "medium", "The confirmation statement is overdue.");
  if (profile.defaultAddress) add(30, "high", "The registered office is the Companies House default address, which usually means post is not being received.");

  const inc = parseDate(profile.incorporated);
  const ageMonths = inc ? monthsBetween(inc, now) : null;
  if (ageMonths !== null && ageMonths < 12 && !/dissolved/.test(status)) add(10, "low", "The company is less than a year old.");

  let recentResignations = 0;
  if (officers) {
    recentResignations = officers.officers.filter((o) => { const d = parseDate(o.resignedOn); return d && monthsBetween(d, now) <= 12; }).length;
    const activeDirectors = officers.officers.filter((o) => o.status === "active" && /director|member|partner/i.test(o.role || "")).length;
    if (recentResignations >= 2) add(10, "low", recentResignations + " officers resigned in the last year.");
    if (officers.total > 0 && activeDirectors === 0 && !/dissolved/.test(status)) add(15, "medium", "No active director is listed.");
  }

  score = Math.min(100, score);
  let verdict;
  if (score >= 80) verdict = "do not trade";
  else if (score >= 45) verdict = "high risk";
  else if (score >= 15) verdict = "caution";
  else verdict = "low risk";

  const positives = [];
  if (/active/.test(status)) positives.push("The company is active on the register.");
  if (!profile.accountsOverdue && profile.accounts?.lastMadeUpTo) positives.push("Accounts are up to date, last made up to " + spokenDate(profile.accounts.lastMadeUpTo) + ".");
  if (!profile.confirmationOverdue && profile.confirmationStatement?.lastDated) positives.push("The confirmation statement is up to date.");
  if (ageMonths !== null && ageMonths >= 60) positives.push("It has been registered for " + Math.floor(ageMonths / 12) + " years.");
  if (!gaz.count) positives.push("No insolvency notices were found in The Gazette.");

  return {
    found: true,
    company: { name: profile.name, number: profile.number, status: profile.status, incorporated: spokenDate(profile.incorporated), type: profile.type, registeredOffice: profile.registeredOffice, sic: profile.sic, previousNames: profile.previousNames, source: profile.source },
    verdict,
    riskScore: score,
    flags,
    positives,
    officers: officers ? { total: officers.total, resignations: officers.resignations, active: officers.officers.filter((o) => o.status === "active").slice(0, 8).map((o) => ({ name: o.name, role: o.role, appointed: spokenDate(o.appointed) })) } : null,
    charges: charges,
    gazette: { insolvencyNotices: gaz.count, latest: (gaz.notices || []).slice(0, 3) },
    disclaimer: "Based only on public records from Companies House and The Gazette at the time of the call. Not financial or legal advice.",
  };
}

module.exports = { assessSupplier, spokenDate, parseDate };
