import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./config.js";

const TOKENS_FILE = path.join(DATA_DIR, "tokens.json");

function readAll() {
  try {
    return JSON.parse(fs.readFileSync(TOKENS_FILE, "utf8"));
  } catch {
    return {};
  }
}

export function getTokens(provider) {
  return readAll()[provider] || null;
}

export function saveTokens(provider, tokens) {
  const all = readAll();
  all[provider] = { ...(all[provider] || {}), ...tokens };
  fs.mkdirSync(DATA_DIR, { recursive: true });
  // Tokens are long-lived credentials — keep the file owner-readable only.
  fs.writeFileSync(TOKENS_FILE, JSON.stringify(all, null, 2), { mode: 0o600 });
  return all[provider];
}

export function clearTokens(provider) {
  const all = readAll();
  delete all[provider];
  fs.writeFileSync(TOKENS_FILE, JSON.stringify(all, null, 2), { mode: 0o600 });
}
