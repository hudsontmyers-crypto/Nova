// ManageBac source adapter.
//
// Two ways in, in priority order:
//   1. MANAGEBAC_ICAL_URL — your personal deadline feed (Calendar page →
//      "Subscribe to calendar"). This is the one a student can actually turn on
//      without asking anyone, so it's the default.
//   2. MANAGEBAC_API_TOKEN — the ManageBac+ Public API (v2). Tokens are minted
//      by a school admin under Settings → Develop → API Manager and are
//      effectively a master key to school data, so most students won't have one.

import { fetchText, fetchJson, pick, toArray } from "./http.js";
import { parseICal } from "./ical.js";
import { fieldDateKey, formatFieldTime, isoToDateKey } from "./dates.js";

export const SOURCE_NAME = "ManageBac";

function eventToItem(event, timeZone) {
  const deadline = event.due || event.start;
  return {
    source: SOURCE_NAME,
    title: event.summary || "(untitled deadline)",
    course: event.categories?.[0] || event.location || null,
    time: formatFieldTime(deadline, timeZone),
    allDay: !deadline?.time,
    detail: event.description || null,
    url: event.url || null,
  };
}

async function fromICal(url, dateKey, timeZone) {
  const events = parseICal(await fetchText(url));
  return events
    .filter((event) => {
      const key = fieldDateKey(event.due, timeZone) || fieldDateKey(event.start, timeZone);
      return key === dateKey;
    })
    .map((event) => eventToItem(event, timeZone));
}

async function fromApi(env, dateKey, timeZone) {
  const base = (env.MANAGEBAC_API_BASE || "https://api.managebac.com/v2").replace(/\/$/, "");
  const studentId = env.MANAGEBAC_STUDENT_ID;
  // Override if your school's API Manager reference docs put assignments
  // somewhere else — the v2 surface differs a little between deployments.
  const template = env.MANAGEBAC_API_PATH || "/students/{student_id}/assignments";
  if (!studentId && template.includes("{student_id}")) {
    throw new Error("MANAGEBAC_STUDENT_ID is required when using the ManageBac API");
  }

  const path = template.replace("{student_id}", encodeURIComponent(studentId || ""));
  const url = new URL(base + path);
  url.searchParams.set("due_after", dateKey);
  url.searchParams.set("due_before", dateKey);

  const payload = await fetchJson(url.toString(), {
    headers: { "auth-token": env.MANAGEBAC_API_TOKEN, "content-type": "application/json" },
  });

  return toArray(payload, ["assignments", "deadlines", "tasks"])
    .map((raw) => ({
      raw,
      dueKey: isoToDateKey(pick(raw, ["due_date", "deadline", "due_at", "due"]), timeZone),
    }))
    // The API filters server-side, but feeds have been known to round dates —
    // re-checking locally is cheap insurance against a wrong day in the doc.
    .filter((entry) => entry.dueKey === dateKey)
    .map(({ raw }) => ({
      source: SOURCE_NAME,
      title: String(pick(raw, ["title", "name", "summary"]) || "(untitled assignment)"),
      course: pick(raw, ["class_name", "course", "subject", "group_name"]) ?? null,
      time: null,
      allDay: true,
      detail: pick(raw, ["description", "task_type", "type"]) ?? null,
      url: pick(raw, ["web_url", "url"]) ?? null,
    }));
}

export async function fetchDueOn(dateKey, timeZone, env = process.env) {
  if (env.MANAGEBAC_ICAL_URL) {
    return { source: SOURCE_NAME, via: "calendar feed", items: await fromICal(env.MANAGEBAC_ICAL_URL, dateKey, timeZone) };
  }
  if (env.MANAGEBAC_API_TOKEN) {
    return { source: SOURCE_NAME, via: "public API", items: await fromApi(env, dateKey, timeZone) };
  }
  return {
    source: SOURCE_NAME,
    via: null,
    items: [],
    skipped: "not configured — set MANAGEBAC_ICAL_URL (or MANAGEBAC_API_TOKEN) in .env",
  };
}
