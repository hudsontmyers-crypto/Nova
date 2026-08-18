// Maps a spoken name ("email mom") to an address, from contacts.json in the
// repo root (gitignored — copy contacts.example.json to get started).
import { readFileSync, existsSync } from "node:fs";

const CONTACTS_PATH = new URL("../contacts.json", import.meta.url);

function loadContacts() {
  if (!existsSync(CONTACTS_PATH)) return {};
  try {
    return JSON.parse(readFileSync(CONTACTS_PATH, "utf8"));
  } catch {
    return {};
  }
}

const contacts = loadContacts();

export function resolveEmail(nameOrEmail) {
  if (!nameOrEmail) return null;
  if (nameOrEmail.includes("@")) return nameOrEmail;
  const key = Object.keys(contacts).find((k) => k.toLowerCase() === nameOrEmail.toLowerCase());
  return key ? contacts[key] : null;
}
