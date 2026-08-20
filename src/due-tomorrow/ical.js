// A small, dependency-free iCalendar (RFC 5545) reader — just enough of the
// spec to read the deadline feeds ManageBac and Blackbaud hand out. We only
// care about VEVENTs and a handful of properties, so a full iCal library would
// be a lot of surface area for very little gain.

// RFC 5545 "folds" long lines: a CRLF followed by a single space or tab means
// "this is still the previous line". Undo that before parsing anything.
function unfold(text) {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n[ \t]/g, "");
}

// Splits "NAME;PARAM=value:the actual value" at the first colon that isn't
// inside a quoted parameter (TZID="Foo:Bar" is legal, if rare).
function splitProperty(line) {
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ":" && !inQuotes) {
      return [line.slice(0, i), line.slice(i + 1)];
    }
  }
  return null;
}

function parseParams(namePart) {
  const pieces = namePart.split(";");
  const name = pieces.shift().toUpperCase();
  const params = {};
  for (const piece of pieces) {
    const eq = piece.indexOf("=");
    if (eq === -1) continue;
    const key = piece.slice(0, eq).toUpperCase();
    params[key] = piece.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name, params };
}

// Text values escape commas, semicolons, backslashes and newlines.
function unescapeText(value) {
  return value
    .replace(/\\n/gi, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\");
}

// Turns a raw date property into a shape the date helpers can reason about:
//   { raw, date: "YYYY-MM-DD", time: "HH:MM" | null, isUtc, tzid }
export function parseDateValue(value, params = {}) {
  const raw = value.trim();
  const match = raw.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
  if (!match) return null;

  const [, year, month, day, hour, minute, , zulu] = match;
  const isDateOnly = params.VALUE === "DATE" || hour === undefined;

  return {
    raw,
    date: `${year}-${month}-${day}`,
    time: isDateOnly ? null : `${hour}:${minute}`,
    isUtc: Boolean(zulu),
    tzid: params.TZID || null,
  };
}

/**
 * Parses an iCalendar document into plain event objects.
 * Unknown properties are ignored rather than erroring — feeds carry plenty of
 * fields we have no use for, and a surprise property shouldn't lose a deadline.
 */
export function parseICal(text) {
  const events = [];
  let current = null;

  for (const line of unfold(String(text)).split("\n")) {
    if (line === "BEGIN:VEVENT") {
      current = {};
      continue;
    }
    if (line === "END:VEVENT") {
      if (current) events.push(current);
      current = null;
      continue;
    }
    if (!current) continue;

    const split = splitProperty(line);
    if (!split) continue;
    const { name, params } = parseParams(split[0]);
    const value = split[1];

    switch (name) {
      case "SUMMARY":
        current.summary = unescapeText(value).trim();
        break;
      case "DESCRIPTION":
        current.description = unescapeText(value).trim();
        break;
      case "LOCATION":
        current.location = unescapeText(value).trim();
        break;
      case "CATEGORIES":
        current.categories = unescapeText(value)
          .split(",")
          .map((c) => c.trim())
          .filter(Boolean);
        break;
      case "URL":
        current.url = value.trim();
        break;
      case "UID":
        current.uid = value.trim();
        break;
      case "DTSTART":
        current.start = parseDateValue(value, params);
        break;
      case "DTEND":
        current.end = parseDateValue(value, params);
        break;
      case "DUE":
        current.due = parseDateValue(value, params);
        break;
      default:
        break;
    }
  }

  return events;
}
