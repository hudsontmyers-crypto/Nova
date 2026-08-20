import { config, redirectUri } from "../config.js";
import { getTokens, saveTokens, clearTokens } from "../store.js";

const SCOPES = [
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/userinfo.email",
];

export function isConfigured() {
  return Boolean(config.google.clientId && config.google.clientSecret);
}

export function isConnected() {
  return Boolean(getTokens("google")?.refresh_token);
}

export function authUrl() {
  const params = new URLSearchParams({
    client_id: config.google.clientId,
    redirect_uri: redirectUri("google"),
    response_type: "code",
    scope: SCOPES.join(" "),
    access_type: "offline",
    // Google only hands out a refresh token on an explicit consent screen, so
    // force it — without one Nova loses access an hour after you connect.
    prompt: "consent",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

export async function exchangeCode(code) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: config.google.clientId,
      client_secret: config.google.clientSecret,
      redirect_uri: redirectUri("google"),
      grant_type: "authorization_code",
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Google token exchange failed: ${JSON.stringify(data)}`);
  saveTokens("google", {
    refresh_token: data.refresh_token,
    access_token: data.access_token,
    expires_at: Date.now() + (data.expires_in - 60) * 1000,
  });
}

export function disconnect() {
  clearTokens("google");
}

async function accessToken() {
  const tokens = getTokens("google");
  if (!tokens?.refresh_token) throw new NotConnectedError("google");
  if (tokens.access_token && tokens.expires_at > Date.now()) return tokens.access_token;

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: tokens.refresh_token,
      client_id: config.google.clientId,
      client_secret: config.google.clientSecret,
      grant_type: "refresh_token",
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Google token refresh failed: ${JSON.stringify(data)}`);
  const saved = saveTokens("google", {
    access_token: data.access_token,
    expires_at: Date.now() + (data.expires_in - 60) * 1000,
  });
  return saved.access_token;
}

export class NotConnectedError extends Error {
  constructor(provider) {
    super(`${provider} is not connected`);
    this.provider = provider;
  }
}

async function gmail(pathname, { method = "GET", query, body } = {}) {
  const token = await accessToken();
  const url = new URL(`https://gmail.googleapis.com/gmail/v1/users/me/${pathname}`);
  for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, v);
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) throw new Error(`Gmail API ${pathname} failed: ${data?.error?.message || text}`);
  return data;
}

function base64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// Minimal RFC 2822 builder. Multipart only when there's something to attach,
// so plain notes stay a single readable part.
function buildMime({ to, cc, subject, body, attachments = [] }) {
  const headers = [
    `To: ${to.join(", ")}`,
    cc?.length ? `Cc: ${cc.join(", ")}` : null,
    `Subject: ${subject}`,
    "MIME-Version: 1.0",
  ].filter(Boolean);

  if (!attachments.length) {
    return [...headers, 'Content-Type: text/plain; charset="UTF-8"', "", body].join("\r\n");
  }

  const boundary = `nova_${Math.random().toString(36).slice(2)}`;
  const parts = [
    ...headers,
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "",
    body,
  ];
  for (const file of attachments) {
    parts.push(
      `--${boundary}`,
      `Content-Type: ${file.mimeType}; name="${file.fileName}"`,
      "Content-Transfer-Encoding: base64",
      `Content-Disposition: attachment; filename="${file.fileName}"`,
      "",
      file.data.toString("base64").replace(/(.{76})/g, "$1\r\n"),
    );
  }
  parts.push(`--${boundary}--`, "");
  return parts.join("\r\n");
}

export async function sendEmail({ to, cc, subject, body, attachments }) {
  const raw = base64url(buildMime({ to, cc, subject, body, attachments }));
  const sent = await gmail("messages/send", { method: "POST", body: { raw } });
  return { id: sent.id, threadId: sent.threadId };
}

function header(message, name) {
  const found = message.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase());
  return found?.value || "";
}

export async function searchMessages(query, max = 25) {
  const list = await gmail("messages", { query: { q: query, maxResults: String(max) } });
  const ids = (list.messages || []).map((m) => m.id);
  const messages = await Promise.all(
    ids.map((id) =>
      gmail(`messages/${id}`, { query: { format: "metadata", metadataHeaders: "From,Subject,Date" } }),
    ),
  );
  return messages.map((m) => ({
    id: m.id,
    threadId: m.threadId,
    from: header(m, "From"),
    subject: header(m, "Subject"),
    date: header(m, "Date"),
    snippet: m.snippet,
    unread: (m.labelIds || []).includes("UNREAD"),
  }));
}

export async function countMatching(query) {
  // Gmail caps resultSizeEstimate usefulness, but for "how much junk is in
  // here" it is close enough and one call instead of paging everything.
  const list = await gmail("messages", { query: { q: query, maxResults: "1" } });
  return list.resultSizeEstimate ?? 0;
}

// Gmail's batchModify takes at most 1000 ids per call.
async function batchModify(ids, changes) {
  for (let i = 0; i < ids.length; i += 1000) {
    await gmail("messages/batchModify", {
      method: "POST",
      body: { ids: ids.slice(i, i + 1000), ...changes },
    });
  }
}

export async function archiveMessages(ids) {
  await batchModify(ids, { removeLabelIds: ["INBOX"] });
  return ids.length;
}

export async function markRead(ids) {
  await batchModify(ids, { removeLabelIds: ["UNREAD"] });
  return ids.length;
}

export async function trashMessages(ids) {
  // batchModify can't trash, so this is one call per message — bounded by the
  // caller, which never hands over more than a page of results at a time.
  for (const id of ids) await gmail(`messages/${id}/trash`, { method: "POST" });
  return ids.length;
}

export async function profile() {
  return gmail("profile");
}
