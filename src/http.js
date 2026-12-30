// Small fetch helper with timeout, retry on transient errors and a polite User-Agent.
const UA = "SupplierCheckUK-hackathon/1.0 (public register lookup; +https://github.com/shaughandolan)";

async function fetchText(url, { accept = "text/html", timeoutMs = 8000, retries = 2 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA, Accept: accept },
        signal: ctrl.signal,
        redirect: "follow",
      });
      if (res.status === 404) return { status: 404, text: "" };
      if (res.status >= 500 || res.status === 429) {
        lastErr = new Error("HTTP " + res.status + " from " + new URL(url).host);
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        continue;
      }
      if (!res.ok) throw new Error("HTTP " + res.status + " from " + new URL(url).host);
      return { status: res.status, text: await res.text() };
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

module.exports = { fetchText };
