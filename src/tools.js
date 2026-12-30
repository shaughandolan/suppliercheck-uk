// Tools the voice agent can call. Every result comes from free public registers.
const ch = require("./companiesHouse");
const { assessSupplier } = require("./risk");
const { normaliseNumber } = ch;

const declarations = [
  {
    name: "find_company",
    description: "Search the UK Companies House register by company name, or look up an exact company number. Use this first when the caller names a company. Returns up to 5 matches with number, name, status and address so the caller can pick the right one.",
    parameters: { type: "object", properties: { query: { type: "string", description: "Company name as spoken, or an 8-character company number" } }, required: ["query"] },
  },
  {
    name: "assess_supplier",
    description: "Run a full supplier check on one company number: status, accounts and confirmation statement overdue flags, registered office, directors, charges, and insolvency notices in The Gazette. Returns a verdict (low risk, caution, high risk, do not trade), a risk score and the reasons.",
    parameters: { type: "object", properties: { company_number: { type: "string", description: "Company number, e.g. 09888584 or SC123456" } }, required: ["company_number"] },
  },
  {
    name: "compare_suppliers",
    description: "Compare two companies side by side and say which looks safer on public records.",
    parameters: { type: "object", properties: { first_company_number: { type: "string" }, second_company_number: { type: "string" } }, required: ["first_company_number", "second_company_number"] },
  },
];

async function resolveToNumber(q) {
  const n = normaliseNumber(q);
  if (n) return n;
  const hits = await ch.searchCompanies(q, 3);
  return hits[0]?.number || null;
}

async function runTool(name, args = {}, ctx = {}) {
  const started = Date.now();
  let result;
  try {
    if (name === "find_company") {
      const hits = await ch.searchCompanies(args.query, 5);
      result = { query: args.query, matches: hits.map((h) => ({ number: h.number, name: h.name, status: h.status, statusDate: h.statusDate || "", address: h.address })) };
      if (!hits.length) result.note = "No companies matched. Ask the caller to spell the name or read out the company number.";
    } else if (name === "assess_supplier") {
      const n = await resolveToNumber(args.company_number);
      result = n ? await assessSupplier(n) : { found: false, note: "Could not identify that company." };
      if (result.found && ctx.onAssessment) ctx.onAssessment(result);
    } else if (name === "compare_suppliers") {
      const [a, b] = await Promise.all([resolveToNumber(args.first_company_number), resolveToNumber(args.second_company_number)]);
      const [ra, rb] = await Promise.all([a ? assessSupplier(a) : null, b ? assessSupplier(b) : null]);
      const brief = (r) => r && r.found ? { name: r.company.name, number: r.company.number, status: r.company.status, verdict: r.verdict, riskScore: r.riskScore, flags: r.flags.map((f) => f.text) } : { found: false };
      result = { first: brief(ra), second: brief(rb) };
      if (ra?.found && rb?.found) result.safer = ra.riskScore === rb.riskScore ? "similar" : ra.riskScore < rb.riskScore ? ra.company.name : rb.company.name;
    } else {
      result = { error: "Unknown tool " + name };
    }
  } catch (err) {
    result = { error: "The public register did not respond: " + err.message + ". Apologise briefly and offer to try again." };
  }
  if (ctx.onTool) ctx.onTool({ name, args, ms: Date.now() - started, result });
  return result;
}

module.exports = { declarations, runTool };
