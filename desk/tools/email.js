import { randomUUID } from "node:crypto";
import nodemailer from "nodemailer";

// Email goes out over plain SMTP, which every mail provider gives you for free.
// Gmail needs an "App password" (Google Account -> Security -> 2-Step
// Verification -> App passwords), not your normal login password.
const DEFAULTS = { host: "smtp.gmail.com", port: 465 };

// Drafts live in memory only. Nova writes an email, the browser shows it, and
// nothing is actually sent until you press Send — so a confused model can't
// mail your contacts on its own.
const drafts = new Map();

export function emailConfig() {
  const host = process.env.SMTP_HOST || DEFAULTS.host;
  const port = Number(process.env.SMTP_PORT || DEFAULTS.port);
  return {
    host,
    port,
    secure: port === 465,
    user: process.env.SMTP_USER || "",
    pass: process.env.SMTP_PASS || "",
    from: process.env.SMTP_FROM || process.env.SMTP_USER || "",
    autoSend: String(process.env.NOVA_AUTO_SEND || "").toLowerCase() === "true",
  };
}

export function emailStatus() {
  const config = emailConfig();
  const ready = Boolean(config.user && config.pass);
  return {
    ready,
    account: config.user || null,
    host: config.host,
    autoSend: config.autoSend,
    hint: ready ? null : "Set SMTP_USER and SMTP_PASS in your .env file to enable sending.",
  };
}

function transport() {
  const config = emailConfig();
  if (!config.user || !config.pass) {
    throw new Error(
      "Email isn't set up yet. Add SMTP_USER and SMTP_PASS to your .env file " +
        "(for Gmail, SMTP_PASS must be an App Password, not your normal password)."
    );
  }
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: { user: config.user, pass: config.pass },
    // Without these, a mail server that accepts the connection but never
    // answers would hang the app's status check indefinitely.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
  });
}

function validRecipient(address) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(address || "").trim());
}

function splitRecipients(value) {
  if (!value) return [];
  const list = Array.isArray(value) ? value : String(value).split(/[,;]/);
  return list.map((entry) => entry.trim()).filter(Boolean);
}

export function createDraft({ to, cc, subject, body }) {
  const recipients = splitRecipients(to);
  if (!recipients.length) throw new Error("No recipient given — I need an email address to send to.");
  const invalid = recipients.filter((address) => !validRecipient(address));
  if (invalid.length) throw new Error(`These don't look like email addresses: ${invalid.join(", ")}`);
  if (!subject?.trim()) throw new Error("The email needs a subject line.");
  if (!body?.trim()) throw new Error("The email needs a body.");

  const draft = {
    id: randomUUID(),
    to: recipients,
    cc: splitRecipients(cc).filter(validRecipient),
    subject: subject.trim(),
    body: body.trim(),
    status: "pending",
    createdAt: new Date().toISOString(),
  };
  drafts.set(draft.id, draft);
  return draft;
}

export function getDraft(id) {
  return drafts.get(id);
}

export function pendingDrafts() {
  return [...drafts.values()].filter((draft) => draft.status === "pending");
}

export function cancelDraft(id) {
  const draft = drafts.get(id);
  if (!draft) throw new Error("That draft no longer exists.");
  if (draft.status !== "pending") throw new Error(`That draft was already ${draft.status}.`);
  draft.status = "cancelled";
  return draft;
}

export async function sendDraft(id) {
  const draft = drafts.get(id);
  if (!draft) throw new Error("That draft no longer exists.");
  if (draft.status === "sent") return draft;
  if (draft.status === "cancelled") throw new Error("That draft was cancelled.");

  const config = emailConfig();
  const info = await transport().sendMail({
    from: config.from,
    to: draft.to.join(", "),
    cc: draft.cc.length ? draft.cc.join(", ") : undefined,
    subject: draft.subject,
    text: draft.body,
  });

  draft.status = "sent";
  draft.sentAt = new Date().toISOString();
  draft.messageId = info.messageId;
  return draft;
}

// Confirms the SMTP credentials actually work, so the UI can say "connected"
// instead of failing for the first time mid-send. Belt-and-braces timeout on
// top of the transport's own, so /api/status always answers.
export async function verifyEmail() {
  const connection = transport();
  try {
    await Promise.race([
      connection.verify(),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`No response from ${emailConfig().host} — check SMTP_HOST and SMTP_PORT.`)), 12_000)
      ),
    ]);
  } finally {
    connection.close();
  }
  return { ok: true, account: emailConfig().user };
}
