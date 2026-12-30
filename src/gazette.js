// The Gazette (official public record) insolvency notices, free JSON feed, no key.
const { fetchText } = require("./http");

function stripHtml(s) {
  return String(s || "").replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();
}

async function insolvencyNotices(companyNumber, companyName) {
  const url = "https://www.thegazette.co.uk/insolvency/notice/data.json?text=" + encodeURIComponent(companyNumber) + "&results-page-size=25&sort-by=latest-date";
  const r = await fetchText(url, { accept: "application/json", timeoutMs: 8000 });
  const data = r.text ? JSON.parse(r.text) : {};
  const entries = Array.isArray(data.entry) ? data.entry : data.entry ? [data.entry] : [];
  const nameKey = String(companyName || "").toUpperCase().replace(/\b(LIMITED|LTD|PLC|LLP)\b\.?/g, "").replace(/[^A-Z0-9]/g, "");
  const notices = [];
  for (const e of entries) {
    const body = stripHtml(e.content) + " " + stripHtml(e.title);
    const mentionsNumber = body.replace(/\s+/g, "").includes(companyNumber);
    const mentionsName = nameKey.length >= 4 && body.toUpperCase().replace(/[^A-Z0-9]/g, "").includes(nameKey);
    if (!mentionsNumber && !mentionsName) continue; // drop fuzzy matches on other companies
    notices.push({
      date: String(e.published || "").slice(0, 10),
      title: stripHtml(e.title),
      summary: stripHtml(e.content).replace(/^…/, "").slice(0, 220),
      url: typeof e.id === "string" ? e.id : "",
    });
  }
  notices.sort((a, b) => (a.date < b.date ? 1 : -1));
  return { count: notices.length, notices: notices.slice(0, 5) };
}

module.exports = { insolvencyNotices };
