// Shared fetch helpers. Every network call in this feature goes through here so
// that a hung school server can't wedge the whole digest.

const DEFAULT_TIMEOUT_MS = 20000;

export async function fetchWithTimeout(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err.name === "AbortError") {
      throw new Error(`request to ${new URL(url).host} timed out after ${timeoutMs}ms`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchText(url, options) {
  // webcal:// is just https:// wearing a hat so calendar apps grab the click.
  const normalized = String(url).replace(/^webcal:\/\//i, "https://");
  const res = await fetchWithTimeout(normalized, options);
  if (!res.ok) {
    throw new Error(`${new URL(normalized).host} returned ${res.status} ${res.statusText}`);
  }
  return res.text();
}

export async function fetchJson(url, options) {
  const res = await fetchWithTimeout(url, options);
  const body = await res.text();
  if (!res.ok) {
    throw new Error(`${new URL(url).host} returned ${res.status} ${res.statusText}: ${body.slice(0, 300)}`);
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new Error(`${new URL(url).host} returned non-JSON: ${body.slice(0, 200)}`);
  }
}

/** Returns the first of `keys` present (and non-empty) on `obj`. */
export function pick(obj, keys) {
  if (!obj || typeof obj !== "object") return undefined;
  for (const key of keys) {
    const value = obj[key];
    if (value !== undefined && value !== null && String(value).trim() !== "") return value;
  }
  return undefined;
}

/** Digs out the array in a REST response, whichever envelope key it hides behind. */
export function toArray(payload, keys = []) {
  if (Array.isArray(payload)) return payload;
  for (const key of [...keys, "value", "data", "results", "items"]) {
    if (Array.isArray(payload?.[key])) return payload[key];
  }
  return [];
}
