// Orchestrates the whole "what's due tomorrow" flow: ask both schools, merge
// the answers, format them, and drop the result in a Google Doc.

import * as managebac from "./managebac.js";
import * as blackbaud from "./blackbaud.js";
import { tomorrowKey, formatDateKey } from "./dates.js";
import { writeDigest } from "./google-docs.js";

export const DEFAULT_TIMEZONE = "America/Boise";

export function resolveTimeZone(env = process.env) {
  return env.NOVA_TIMEZONE || DEFAULT_TIMEZONE;
}

/**
 * Collects everything due on `dateKey` from every configured source.
 * One source failing (feed down, token expired) never takes the other with it —
 * a partial list beats no list at all on a school night.
 */
export async function collectDueOn(dateKey, env = process.env) {
  const timeZone = resolveTimeZone(env);

  const settled = await Promise.allSettled([
    managebac.fetchDueOn(dateKey, timeZone, env),
    blackbaud.fetchDueOn(dateKey, timeZone, env),
  ]);

  const sources = [];
  const items = [];
  const errors = [];
  const names = [managebac.SOURCE_NAME, blackbaud.SOURCE_NAME];

  settled.forEach((outcome, i) => {
    if (outcome.status === "fulfilled") {
      const result = outcome.value;
      sources.push(result);
      items.push(...result.items);
    } else {
      const message = outcome.reason?.message || String(outcome.reason);
      sources.push({ source: names[i], via: null, items: [], error: message });
      errors.push(`${names[i]}: ${message}`);
    }
  });

  items.sort((a, b) => a.source.localeCompare(b.source) || a.title.localeCompare(b.title));

  return { dateKey, displayDate: formatDateKey(dateKey), timeZone, sources, items, errors };
}

export async function collectDueTomorrow(env = process.env, now = new Date()) {
  return collectDueOn(tomorrowKey(resolveTimeZone(env), now), env);
}

/** One line per assignment, plus notes about anything that didn't answer. */
export function formatLines(report) {
  const lines = report.items.map((item) => {
    const bits = [item.title];
    if (item.course) bits.push(`— ${item.course}`);
    if (item.time) bits.push(`(due ${item.time})`);
    return `• ${bits.join(" ")}  [${item.source}]`;
  });

  if (!lines.length) lines.push("• Nothing due — no deadlines found in any connected source.");

  const notes = report.sources
    .filter((source) => source.skipped || source.error)
    .map((source) => `⚠︎ ${source.source}: ${source.error || source.skipped}`);

  return notes.length ? [...lines, "", ...notes] : lines;
}

export function speakSummary(report) {
  const count = report.items.length;
  if (!count) return "Nothing's due tomorrow that I can see.";

  const preview = report.items
    .slice(0, 3)
    .map((item) => item.title)
    .join(", ");
  const rest = count > 3 ? `, and ${count - 3} more` : "";
  return `You've got ${count} thing${count === 1 ? "" : "s"} due tomorrow: ${preview}${rest}. It's in your Google Doc.`;
}

/** Runs the whole pipeline and writes the doc. */
export async function runDueTomorrow(env = process.env, now = new Date()) {
  const report = await collectDueTomorrow(env, now);
  const doc = await writeDigest(
    {
      title: "Nova — Homework",
      heading: `Due ${report.displayDate}`,
      lines: formatLines(report),
    },
    env,
  );
  return { report, doc };
}
