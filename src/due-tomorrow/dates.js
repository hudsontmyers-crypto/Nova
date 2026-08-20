// Timezone handling without pulling in a date library. Everything downstream
// works in terms of a "date key" (YYYY-MM-DD as seen in your timezone), because
// "due tomorrow" is a calendar question, not an instant-in-time question.

const KEY_FORMATTERS = new Map();

function keyFormatter(timeZone) {
  if (!KEY_FORMATTERS.has(timeZone)) {
    // en-CA formats as YYYY-MM-DD, which is exactly the key shape we want.
    KEY_FORMATTERS.set(
      timeZone,
      new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }),
    );
  }
  return KEY_FORMATTERS.get(timeZone);
}

/** The calendar date an instant falls on, as seen from `timeZone`. */
export function dateKeyInZone(instant, timeZone) {
  return keyFormatter(timeZone).format(instant);
}

/** Shifts a YYYY-MM-DD key by whole days. Anchored at noon UTC so DST can't slip a day. */
export function addDays(dateKey, days) {
  const [year, month, day] = dateKey.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day, 12));
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

export function todayKey(timeZone, now = new Date()) {
  return dateKeyInZone(now, timeZone);
}

export function tomorrowKey(timeZone, now = new Date()) {
  return addDays(todayKey(timeZone, now), 1);
}

/** "Friday, August 21, 2026" — for the document heading. */
export function formatDateKey(dateKey) {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(new Date(Date.UTC(year, month - 1, day, 12)));
}

/**
 * The date key a parsed iCal date field lands on, from `timeZone`'s point of view.
 *
 * Only UTC timestamps get converted, and that's deliberate. A floating or
 * TZID-tagged time in a school feed is already stated in the school's local
 * time — which is your local time — so reinterpreting it would be a round trip
 * through a tz database for no change. (If you ever read a feed from a school
 * in another timezone, timed events could land a day off; all-day deadlines,
 * which is most of them, are unaffected.)
 */
export function fieldDateKey(field, timeZone) {
  if (!field) return null;
  if (field.isUtc && field.time) {
    const [year, month, day] = field.date.split("-").map(Number);
    const [hour, minute] = field.time.split(":").map(Number);
    return dateKeyInZone(new Date(Date.UTC(year, month - 1, day, hour, minute)), timeZone);
  }
  return field.date;
}

/** "11:59 PM" for a timed deadline, or null for an all-day one. */
export function formatFieldTime(field, timeZone) {
  if (!field || !field.time) return null;
  const [year, month, day] = field.date.split("-").map(Number);
  const [hour, minute] = field.time.split(":").map(Number);

  if (field.isUtc) {
    const instant = new Date(Date.UTC(year, month - 1, day, hour, minute));
    return new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "numeric",
      minute: "2-digit",
    }).format(instant);
  }

  // Local/floating: format the wall-clock time as written, no conversion.
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(Date.UTC(year, month - 1, day, hour, minute)));
}

/** Normalizes an ISO-ish timestamp from a REST API into a date key. */
export function isoToDateKey(value, timeZone) {
  if (!value) return null;
  const text = String(value).trim();

  // A bare date carries no timezone, so take it at face value.
  const bare = text.match(/^(\d{4}-\d{2}-\d{2})(?:[T ]00:00:00(?:\.0+)?Z?)?$/);
  if (bare) return bare[1];

  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;

  // No explicit zone means the API is speaking the school's local time.
  if (!/(Z|[+-]\d{2}:?\d{2})$/.test(text)) return text.slice(0, 10);
  return dateKeyInZone(parsed, timeZone);
}
