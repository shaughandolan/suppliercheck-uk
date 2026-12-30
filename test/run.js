// Offline tests against saved copies of public register pages, plus speech helpers.
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const ch = require("../src/companiesHouse");
const { spokenDigitsToNumber, extractCompanyQuery, forSpeech } = require("../src/speech");

const fx = (n) => fs.readFileSync(path.join(__dirname, "fixtures", n), "utf8");
let passed = 0;
function t(name, fn) {
  try { fn(); passed++; console.log("ok  " + name); }
  catch (e) { console.error("FAIL " + name + "\n" + e.message); process.exitCode = 1; }
}

t("search results parse", () => {
  const r = ch.parseSearch(fx("search-greggs.html"));
  assert.ok(r.length >= 10);
  assert.strictEqual(r[0].number, "00502851");
  assert.strictEqual(r[0].name, "GREGGS PLC");
  assert.ok(r.some((x) => x.status === "dissolved"));
});
t("overview: active company", () => {
  const p = ch.parseOverview(fx("overview-00445790.html"), "00445790");
  assert.strictEqual(p.name, "TESCO PLC");
  assert.strictEqual(p.status, "Active");
  assert.strictEqual(p.accountsOverdue, false);
  assert.strictEqual(p.incorporated, "27 November 1947");
});
t("overview: dissolved company", () => {
  const p = ch.parseOverview(fx("overview-03475726.html"), "03475726");
  assert.strictEqual(p.status, "Dissolved");
  assert.strictEqual(p.dissolvedOn, "3 March 2026");
});
t("overview: liquidation", () => {
  assert.strictEqual(ch.parseOverview(fx("overview-11610729.html"), "11610729").status, "Liquidation");
});
t("overview: overdue accounts, confirmation statement and default address", () => {
  const p = ch.parseOverview(fx("overview-14348036.html"), "14348036");
  assert.strictEqual(p.accountsOverdue, true);
  assert.strictEqual(p.confirmationOverdue, true);
  assert.strictEqual(p.defaultAddress, true);
});
t("officers parse", () => {
  const o = ch.parseOfficers(fx("officers-09888584.html"));
  assert.strictEqual(o.total, 1);
  assert.strictEqual(o.officers[0].role, "Director");
  const big = ch.parseOfficers(fx("officers-00445790.html"));
  assert.strictEqual(big.total, 75);
  assert.ok(big.officers.some((x) => x.status === "resigned" && x.resignedOn));
});
t("charges parse", () => {
  assert.deepStrictEqual(ch.parseCharges(fx("charges-00445790.html")), { registered: 9, outstanding: 2, satisfied: 7, partSatisfied: 0 });
  assert.strictEqual(ch.parseCharges(fx("charges-09888584.html")).registered, 0);
});
t("company numbers", () => {
  assert.strictEqual(ch.normaliseNumber("445790"), "00445790");
  assert.strictEqual(ch.normaliseNumber("sc702856"), "SC702856");
  assert.strictEqual(ch.normaliseNumber("greggs"), null);
});
t("spoken digits", () => {
  assert.strictEqual(spokenDigitsToNumber("the number is zero nine eight eight eight five eight four"), "09888584");
  assert.strictEqual(spokenDigitsToNumber("oh nine double eight eight five eight four"), "09888584");
  assert.strictEqual(spokenDigitsToNumber("445790"), "00445790");
  assert.strictEqual(spokenDigitsToNumber("Greggs Carpentry"), null);
});
t("lead-in stripping", () => {
  assert.strictEqual(extractCompanyQuery("Hi, can you check a company called Greggs Carpentry Limited please?"), "Greggs Carpentry Limited");
  assert.strictEqual(extractCompanyQuery("Actually, check Othership Ltd"), "Othership Ltd");
});
t("speech cleanup", () => {
  assert.strictEqual(forSpeech("**Tesco** 00445790 ok"), "Tesco 0 0 4 4 5 7 9 0 ok");
});
console.log(passed + " tests passed");
