// Small fetch wrapper shared by all data providers: bounded timeout, and
// failures come back as a tagged result rather than a thrown exception so
// callers can record "data unavailable" instead of crashing a whole cycle
// because one source hiccuped.

export async function fetchText(url, { headers = {}, timeoutMs = 10000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status} ${res.statusText}` };
    }
    const text = await res.text();
    return { ok: true, text };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJson(url, opts = {}) {
  const result = await fetchText(url, opts);
  if (!result.ok) return result;
  try {
    return { ok: true, json: JSON.parse(result.text) };
  } catch (err) {
    return { ok: false, error: `Invalid JSON from ${url}: ${err.message}` };
  }
}
