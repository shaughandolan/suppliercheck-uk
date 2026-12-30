// Helpers that turn caller speech into register queries, and register data into speakable text.

const DIGIT_WORDS = { zero: "0", oh: "0", o: "0", nought: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9" };
const PREFIXES = ["SC", "NI", "OC", "SO", "NC", "R", "IP", "SP", "RS"];

// "zero nine eight eight eight five eight four" / "oh 9 double eight ..." -> "09888584"
function spokenDigitsToNumber(utterance) {
  let s = " " + String(utterance || "").toLowerCase().replace(/[^a-z0-9 ]/g, " ") + " ";
  s = s.replace(/\bdouble\s+(\w+)/g, "$1 $1").replace(/\btriple\s+(\w+)/g, "$1 $1 $1");
  const tokens = s.split(/\s+/).filter(Boolean);
  let digits = "";
  let prefix = "";
  let best = "";
  let bestPrefix = "";
  for (const t of tokens) {
    const d = /^\d+$/.test(t) ? t : DIGIT_WORDS[t];
    if (d !== undefined) { digits += d; continue; }
    if (digits === "" && PREFIXES.includes(t.toUpperCase()) && t.length === 2) { prefix = t.toUpperCase(); continue; }
    if (digits.length > best.length) { best = digits; bestPrefix = prefix; }
    digits = ""; prefix = "";
  }
  if (digits.length > best.length) { best = digits; bestPrefix = prefix; }
  if (best.length < 5 || best.length > 8) return null;
  if (bestPrefix) return bestPrefix + best.padStart(6, "0");
  return best.padStart(8, "0");
}

const LEAD_INS = [
  /^(hi|hello|hey|yeah|yes|ok|okay|right|so|well|um|erm|please|actually|sorry|no|now|and|then)[,.\s]+/i,
  /^(can|could) you (please )?(check|look up|find|verify|tell me about)\s+/i,
  /^(i want to|i'd like to|i would like to|i need to|i wanna)\s+(check|look up|verify|find out about|know about)\s+/i,
  /^(check|look up|verify|find|search for|what about|how about|tell me about)\s+/i,
  /^(a |the )?(company|supplier|business|firm) (called|named)\s+/i,
  /^(called|named)\s+/i,
];
function extractCompanyQuery(utterance) {
  const num = spokenDigitsToNumber(utterance);
  if (num) return num;
  let s = String(utterance || "").trim().replace(/[?.!]+$/, "");
  let changed = true;
  while (changed) {
    changed = false;
    for (const re of LEAD_INS) { const n = s.replace(re, ""); if (n !== s) { s = n.trim(); changed = true; } }
  }
  s = s.replace(/\s+(please|for me|thanks|thank you)$/i, "").replace(/^(the|a)\s+/i, "");
  s = s.replace(/\b(is|are) (it|they) (safe|legit|ok|okay|real|genuine).*$/i, "").trim();
  return s;
}

function spellNumber(n) {
  return String(n || "").split("").join(" ");
}

// Make text safe and natural for TTS: no markdown, company numbers read digit by digit.
function forSpeech(s) {
  return String(s || "")
    .replace(/[*_`#>]/g, "")
    .replace(/\[(.*?)\]\(.*?\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\b(\d{8})\b/g, (m) => spellNumber(m))
    .replace(/\s+/g, " ")
    .trim();
}

module.exports = { spokenDigitsToNumber, extractCompanyQuery, spellNumber, forSpeech };
