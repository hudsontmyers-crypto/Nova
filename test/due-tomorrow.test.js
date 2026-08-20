import test from "node:test";
import assert from "node:assert/strict";

import { parseICal, parseDateValue } from "../src/due-tomorrow/ical.js";
import { addDays, tomorrowKey, fieldDateKey, formatFieldTime, formatDateKey, isoToDateKey } from "../src/due-tomorrow/dates.js";
import { collectDueOn, formatLines, speakSummary } from "../src/due-tomorrow/index.js";
import { toShortcutResponse } from "../src/actions.js";

const TZ = "America/Boise";

const FEED = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "BEGIN:VEVENT",
  "UID:mb-1",
  "SUMMARY:Lab report: enzyme activity",
  "CATEGORIES:DP Biology HL",
  "DTSTART;VALUE=DATE:20260821",
  "DESCRIPTION:Submit via ManageBac\\, include raw data",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:mb-2",
  "SUMMARY:Paper 1 practice",
  "CATEGORIES:DP Mathematics AA",
  "DTSTART;TZID=America/Boise:20260821T235900",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:mb-3",
  "SUMMARY:Not due tomorrow",
  "DTSTART;VALUE=DATE:20260825",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

test("parseICal reads events, categories and escaped text", () => {
  const events = parseICal(FEED);
  assert.equal(events.length, 3);
  assert.equal(events[0].summary, "Lab report: enzyme activity");
  assert.deepEqual(events[0].categories, ["DP Biology HL"]);
  assert.equal(events[0].description, "Submit via ManageBac, include raw data");
  assert.equal(events[0].start.time, null, "VALUE=DATE is an all-day deadline");
  assert.equal(events[1].start.time, "23:59");
  assert.equal(events[1].start.tzid, "America/Boise");
});

test("parseICal unfolds long lines split across the wire", () => {
  const folded = ["BEGIN:VEVENT", "SUMMARY:A very long assignment ti", " tle that got folded", "END:VEVENT"].join("\r\n");
  assert.equal(parseICal(folded)[0].summary, "A very long assignment title that got folded");
});

test("parseDateValue handles date, local time and UTC forms", () => {
  assert.deepEqual(parseDateValue("20260821", { VALUE: "DATE" }), {
    raw: "20260821",
    date: "2026-08-21",
    time: null,
    isUtc: false,
    tzid: null,
  });
  assert.equal(parseDateValue("20260821T150000Z").isUtc, true);
  assert.equal(parseDateValue("nonsense"), null);
});

test("addDays crosses month, year and DST boundaries", () => {
  assert.equal(addDays("2026-08-31", 1), "2026-09-01");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-03-07", 1), "2026-03-08"); // US DST starts 2026-03-08
  assert.equal(addDays("2026-11-01", 1), "2026-11-02"); // US DST ends 2026-11-01
});

test("tomorrowKey is tomorrow where you are, not where the server is", () => {
  // 05:30 UTC on Aug 21 is still Aug 20 in Boise, so "tomorrow" is Aug 21.
  const lateNight = new Date("2026-08-21T05:30:00Z");
  assert.equal(tomorrowKey(TZ, lateNight), "2026-08-21");
  assert.equal(tomorrowKey("UTC", lateNight), "2026-08-22");
});

test("fieldDateKey converts UTC timestamps but leaves local ones alone", () => {
  // 03:00 UTC on the 22nd is 21:00 on the 21st in Boise.
  assert.equal(fieldDateKey(parseDateValue("20260822T030000Z"), TZ), "2026-08-21");
  assert.equal(fieldDateKey(parseDateValue("20260821T235900", { TZID: TZ }), TZ), "2026-08-21");
  assert.equal(fieldDateKey(null, TZ), null);
});

test("formatFieldTime renders wall-clock times and skips all-day ones", () => {
  assert.equal(formatFieldTime(parseDateValue("20260821T235900", { TZID: TZ }), TZ), "11:59 PM");
  assert.equal(formatFieldTime(parseDateValue("20260821", { VALUE: "DATE" }), TZ), null);
});

test("isoToDateKey handles bare dates and zoned timestamps", () => {
  assert.equal(isoToDateKey("2026-08-21", TZ), "2026-08-21");
  assert.equal(isoToDateKey("2026-08-21T00:00:00", TZ), "2026-08-21");
  assert.equal(isoToDateKey("2026-08-22T03:00:00Z", TZ), "2026-08-21");
  assert.equal(isoToDateKey(null, TZ), null);
});

test("formatDateKey reads like a date a human wrote", () => {
  assert.equal(formatDateKey("2026-08-21"), "Friday, August 21, 2026");
});

// The collector is exercised against a local feed server so the whole
// fetch → parse → filter → format path is covered without touching a school.
async function withFeedServer(body, run) {
  const { createServer } = await import("node:http");
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/calendar" });
    res.end(body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await run(`http://127.0.0.1:${server.address().port}/feed.ics`);
  } finally {
    server.close();
  }
}

test("collectDueOn merges sources and keeps only the day asked for", async () => {
  await withFeedServer(FEED, async (url) => {
    const report = await collectDueOn("2026-08-21", {
      NOVA_TIMEZONE: TZ,
      MANAGEBAC_ICAL_URL: url,
      BLACKBAUD_ICAL_URL: url,
    });

    assert.equal(report.items.length, 4, "two matching deadlines from each of the two feeds");
    assert.equal(report.errors.length, 0);
    assert.ok(report.items.every((item) => item.title !== "Not due tomorrow"));
    assert.deepEqual(
      [...new Set(report.items.map((i) => i.source))].sort(),
      ["Blackbaud", "ManageBac"],
    );

    const lines = formatLines(report);
    assert.ok(lines.some((l) => l.includes("Lab report: enzyme activity") && l.includes("DP Biology HL")));
    assert.ok(lines.some((l) => l.includes("(due 11:59 PM)")));
  });
});

test("an unconfigured source is a note in the doc, not a crash", async () => {
  await withFeedServer(FEED, async (url) => {
    const report = await collectDueOn("2026-08-21", { NOVA_TIMEZONE: TZ, MANAGEBAC_ICAL_URL: url });
    assert.equal(report.items.length, 2);
    assert.ok(formatLines(report).some((l) => l.startsWith("⚠︎ Blackbaud: not configured")));
  });
});

test("one source going down doesn't lose the other's assignments", async () => {
  await withFeedServer(FEED, async (url) => {
    const report = await collectDueOn("2026-08-21", {
      NOVA_TIMEZONE: TZ,
      MANAGEBAC_ICAL_URL: url,
      BLACKBAUD_ICAL_URL: "http://127.0.0.1:1/dead.ics",
    });
    assert.equal(report.items.length, 2, "ManageBac's deadlines still made it");
    assert.equal(report.errors.length, 1);
    assert.ok(formatLines(report).some((l) => l.startsWith("⚠︎ Blackbaud:")));
  });
});

test("an empty day says so instead of writing a blank doc", async () => {
  await withFeedServer(FEED, async (url) => {
    const report = await collectDueOn("2026-08-24", { NOVA_TIMEZONE: TZ, MANAGEBAC_ICAL_URL: url });
    assert.equal(report.items.length, 0);
    assert.ok(formatLines(report)[0].includes("Nothing due"));
    assert.equal(speakSummary(report), "Nothing's due tomorrow that I can see.");
  });
});

test("speakSummary counts everything but only names the first few", async () => {
  await withFeedServer(FEED, async (url) => {
    const report = await collectDueOn("2026-08-21", {
      NOVA_TIMEZONE: TZ,
      MANAGEBAC_ICAL_URL: url,
      BLACKBAUD_ICAL_URL: url,
    });
    const spoken = speakSummary(report);
    assert.ok(spoken.startsWith("You've got 4 things due tomorrow:"));
    assert.ok(spoken.includes("and 1 more"));
  });
});

test("homework_due stays a marker for the server to resolve", () => {
  assert.deepEqual(toShortcutResponse({ action: "homework_due", speak_response: "Checking now" }), {
    type: "homework_due",
    speak: "Checking now",
  });
});
