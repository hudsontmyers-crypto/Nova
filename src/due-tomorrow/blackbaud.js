// Blackbaud source adapter.
//
// Two ways in, in priority order:
//   1. BLACKBAUD_ICAL_URL — the assignment calendar feed from your Blackbaud
//      (onCampus) student portal. No admin involvement, so it's the default.
//   2. The SKY API — needs a developer subscription key plus an OAuth app your
//      school's Blackbaud administrator has approved. Access tokens last about
//      an hour, so we refresh on every run.

import { fetchText, fetchJson, fetchWithTimeout, pick, toArray } from "./http.js";
import { parseICal } from "./ical.js";
import { fieldDateKey, formatFieldTime, isoToDateKey } from "./dates.js";

export const SOURCE_NAME = "Blackbaud";

const SKY_TOKEN_URL = "https://oauth2.sky.blackbaud.com/token";
const SKY_API_BASE = "https://api.sky.blackbaud.com/school/v1";

async function fromICal(url, dateKey, timeZone) {
  const events = parseICal(await fetchText(url));
  return events
    .filter((event) => {
      const key = fieldDateKey(event.due, timeZone) || fieldDateKey(event.start, timeZone);
      return key === dateKey;
    })
    .map((event) => {
      const deadline = event.due || event.start;
      return {
        source: SOURCE_NAME,
        title: event.summary || "(untitled assignment)",
        course: event.categories?.[0] || event.location || null,
        time: formatFieldTime(deadline, timeZone),
        allDay: !deadline?.time,
        detail: event.description || null,
        url: event.url || null,
      };
    });
}

/**
 * Trades the stored refresh token for a fresh access token.
 * Blackbaud rotates refresh tokens on every exchange, so the new one is handed
 * back for the caller to persist — miss that and the next run has to re-auth.
 */
export async function refreshSkyAccessToken(env) {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: env.BLACKBAUD_REFRESH_TOKEN,
  });
  const basic = Buffer.from(`${env.BLACKBAUD_CLIENT_ID}:${env.BLACKBAUD_CLIENT_SECRET}`).toString("base64");

  const res = await fetchWithTimeout(SKY_TOKEN_URL, {
    method: "POST",
    headers: {
      authorization: `Basic ${basic}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Blackbaud token refresh failed (${res.status}): ${text.slice(0, 300)}`);

  const json = JSON.parse(text);
  return { accessToken: json.access_token, refreshToken: json.refresh_token };
}

async function fromApi(env, dateKey, timeZone) {
  const studentId = env.BLACKBAUD_STUDENT_ID;
  if (!studentId) throw new Error("BLACKBAUD_STUDENT_ID is required when using the SKY API");

  let accessToken = env.BLACKBAUD_ACCESS_TOKEN;
  let rotatedRefreshToken = null;
  if (env.BLACKBAUD_REFRESH_TOKEN && env.BLACKBAUD_CLIENT_ID && env.BLACKBAUD_CLIENT_SECRET) {
    const refreshed = await refreshSkyAccessToken(env);
    accessToken = refreshed.accessToken;
    rotatedRefreshToken = refreshed.refreshToken;
  }
  if (!accessToken) throw new Error("no Blackbaud access token — set BLACKBAUD_REFRESH_TOKEN or BLACKBAUD_ACCESS_TOKEN");

  const base = (env.BLACKBAUD_API_BASE || SKY_API_BASE).replace(/\/$/, "");
  const url = new URL(`${base}/academics/${encodeURIComponent(studentId)}/assignments`);
  url.searchParams.set("start_date", dateKey);
  url.searchParams.set("end_date", dateKey);

  const payload = await fetchJson(url.toString(), {
    headers: {
      authorization: `Bearer ${accessToken}`,
      "Bb-Api-Subscription-Key": env.BLACKBAUD_SUBSCRIPTION_KEY,
      accept: "application/json",
    },
  });

  const items = toArray(payload, ["assignments"])
    .map((raw) => ({
      raw,
      dueKey: isoToDateKey(pick(raw, ["date_due", "due_date", "due", "assigned_date"]), timeZone),
    }))
    .filter((entry) => entry.dueKey === dateKey)
    .map(({ raw }) => ({
      source: SOURCE_NAME,
      title: String(pick(raw, ["short_description", "title", "assignment_description", "name"]) || "(untitled assignment)"),
      course: pick(raw, ["section_name", "class_name", "course_title", "section_identifier"]) ?? null,
      time: null,
      allDay: true,
      detail: pick(raw, ["long_description", "assignment_type", "type"]) ?? null,
      url: null,
    }));

  return { items, rotatedRefreshToken };
}

export async function fetchDueOn(dateKey, timeZone, env = process.env) {
  if (env.BLACKBAUD_ICAL_URL) {
    return { source: SOURCE_NAME, via: "calendar feed", items: await fromICal(env.BLACKBAUD_ICAL_URL, dateKey, timeZone) };
  }
  if (env.BLACKBAUD_SUBSCRIPTION_KEY) {
    const { items, rotatedRefreshToken } = await fromApi(env, dateKey, timeZone);
    return { source: SOURCE_NAME, via: "SKY API", items, rotatedRefreshToken };
  }
  return {
    source: SOURCE_NAME,
    via: null,
    items: [],
    skipped: "not configured — set BLACKBAUD_ICAL_URL (or the SKY API keys) in .env",
  };
}
