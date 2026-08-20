// Google Docs writer. Talks to the REST API directly (a refresh-token exchange
// plus two calls) rather than pulling in googleapis, which is a large dependency
// for what amounts to "append some paragraphs".

import { fetchJson, fetchWithTimeout } from "./http.js";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const DOCS_API = "https://docs.googleapis.com/v1/documents";

export function docUrl(documentId) {
  return `https://docs.google.com/document/d/${documentId}/edit`;
}

export async function getAccessToken(env = process.env) {
  const missing = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"].filter((k) => !env[k]);
  if (missing.length) {
    throw new Error(`missing ${missing.join(", ")} — run \`npm run google-auth\` to set them up`);
  }

  const res = await fetchWithTimeout(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: env.GOOGLE_REFRESH_TOKEN,
      grant_type: "refresh_token",
    }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Google token refresh failed (${res.status}): ${text.slice(0, 300)}`);
  return JSON.parse(text).access_token;
}

function authHeaders(accessToken) {
  return { authorization: `Bearer ${accessToken}`, "content-type": "application/json" };
}

export async function createDocument(title, accessToken) {
  const doc = await fetchJson(DOCS_API, {
    method: "POST",
    headers: authHeaders(accessToken),
    body: JSON.stringify({ title }),
  });
  return doc.documentId;
}

/** The insertion point for "the very end of the document body". */
async function endOfBodyIndex(documentId, accessToken) {
  const doc = await fetchJson(`${DOCS_API}/${documentId}?fields=body.content.endIndex`, {
    headers: authHeaders(accessToken),
  });
  const content = doc.body?.content ?? [];
  const lastEnd = content.length ? content[content.length - 1].endIndex : 2;
  // A body always ends with a newline that can't be written past, so the last
  // legal insertion index is one before it.
  return Math.max(1, lastEnd - 1);
}

/**
 * Appends a heading followed by body lines, styled so the doc stays readable
 * when several days pile up in it.
 */
export async function appendSection(documentId, { heading, lines }, accessToken) {
  const insertIndex = await endOfBodyIndex(documentId, accessToken);
  const headingText = `${heading}\n`;
  const bodyText = lines.length ? `${lines.join("\n")}\n` : "Nothing found.\n";
  const text = headingText + bodyText;

  const headingEnd = insertIndex + headingText.length;
  const bodyEnd = headingEnd + bodyText.length;

  const requests = [
    { insertText: { location: { index: insertIndex }, text } },
    {
      updateParagraphStyle: {
        range: { startIndex: insertIndex, endIndex: headingEnd },
        paragraphStyle: { namedStyleType: "HEADING_2" },
        fields: "namedStyleType",
      },
    },
    // Without this the heading style bleeds into the lines beneath it.
    {
      updateParagraphStyle: {
        range: { startIndex: headingEnd, endIndex: bodyEnd },
        paragraphStyle: { namedStyleType: "NORMAL_TEXT" },
        fields: "namedStyleType",
      },
    },
  ];

  await fetchJson(`${DOCS_API}/${documentId}:batchUpdate`, {
    method: "POST",
    headers: authHeaders(accessToken),
    body: JSON.stringify({ requests }),
  });
}

/**
 * Writes one digest section. Appends to GOOGLE_DOC_ID when set (so the doc
 * becomes a running log you can bookmark once); otherwise creates a fresh doc.
 */
export async function writeDigest({ title, heading, lines }, env = process.env) {
  const accessToken = await getAccessToken(env);
  const existingId = env.GOOGLE_DOC_ID?.trim();
  const documentId = existingId || (await createDocument(title, accessToken));

  await appendSection(documentId, { heading, lines }, accessToken);

  return { documentId, url: docUrl(documentId), created: !existingId };
}
