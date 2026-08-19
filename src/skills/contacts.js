import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, ROOT } from "../config.js";

const CANDIDATES = [path.join(DATA_DIR, "contacts.json"), path.join(ROOT, "contacts.json")];

// An optional address book so "email Sarah" resolves without you spelling the
// address out loud. Shape: [{ name, email, phone, aka: [...] }]
export function loadContacts() {
  for (const file of CANDIDATES) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // Missing or malformed file just means "no address book".
    }
  }
  return [];
}

export function findContact(name) {
  if (!name) return null;
  const needle = name.trim().toLowerCase();
  const contacts = loadContacts();
  return (
    contacts.find((c) => c.name?.toLowerCase() === needle) ||
    contacts.find((c) => (c.aka || []).some((a) => a.toLowerCase() === needle)) ||
    contacts.find((c) => c.name?.toLowerCase().includes(needle)) ||
    null
  );
}

export function contactDirectory() {
  return loadContacts().map((c) => ({
    name: c.name,
    hasEmail: Boolean(c.email),
    hasPhone: Boolean(c.phone),
  }));
}
