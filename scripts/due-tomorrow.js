#!/usr/bin/env node
// Run the homework digest from the command line:
//   npm run due-tomorrow                      → check both schools, write the Google Doc
//   npm run due-tomorrow -- --dry-run         → check both schools, print only
//   npm run due-tomorrow -- --date 2026-09-02 → check one specific day
import "dotenv/config";
import { collectDueOn, collectDueTomorrow, formatLines } from "../src/due-tomorrow/index.js";
import { writeDigest } from "../src/due-tomorrow/google-docs.js";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const dateArg = args.includes("--date") ? args[args.indexOf("--date") + 1] : null;

if (args.includes("--date") && !/^\d{4}-\d{2}-\d{2}$/.test(dateArg || "")) {
  console.error("--date needs a YYYY-MM-DD value, e.g. --date 2026-09-02");
  process.exit(1);
}

const report = dateArg ? await collectDueOn(dateArg) : await collectDueTomorrow();
const lines = formatLines(report);

console.log(`\nDue ${report.displayDate}  (${report.timeZone})\n`);
for (const line of lines) console.log(line);

// Blackbaud hands back a new refresh token on every exchange; the old one dies.
for (const source of report.sources) {
  if (source.rotatedRefreshToken && source.rotatedRefreshToken !== process.env.BLACKBAUD_REFRESH_TOKEN) {
    console.log(`\nBlackbaud rotated your refresh token. Update .env:\n  BLACKBAUD_REFRESH_TOKEN=${source.rotatedRefreshToken}`);
  }
}

if (dryRun) {
  console.log("\n(--dry-run: nothing written to Google Docs)");
  process.exit(0);
}

try {
  const doc = await writeDigest({ title: "Nova — Homework", heading: `Due ${report.displayDate}`, lines });
  console.log(`\n${doc.created ? "Created" : "Updated"} Google Doc: ${doc.url}`);
  if (doc.created) {
    console.log(`Tip: set GOOGLE_DOC_ID=${doc.documentId} in .env to keep appending to this same doc.`);
  }
} catch (err) {
  console.error(`\nCouldn't write the Google Doc: ${err.message}`);
  process.exit(1);
}
