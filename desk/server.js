import "dotenv/config";
import { fileURLToPath } from "node:url";
import path from "node:path";
import express from "express";
import { runTurn } from "./agent.js";
import { probeProvider, providerStatus } from "./providers/index.js";
import { cancelDraft, emailStatus, getDraft, sendDraft, verifyEmail } from "./tools/email.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.NOVA_DESK_PORT || 4321);
// Bound to loopback on purpose: this app holds your mail password, so it should
// only ever be reachable from this computer.
const HOST = "127.0.0.1";

// One conversation per browser session. Kept in memory — restarting the server
// starts a fresh chat, which is what you want for a personal scratchpad.
const conversations = new Map();

function historyFor(id) {
  if (!conversations.has(id)) conversations.set(id, []);
  return conversations.get(id);
}

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/status", async (_req, res) => {
  const email = emailStatus();
  if (email.ready) {
    try {
      await verifyEmail();
      email.connected = true;
    } catch (err) {
      email.connected = false;
      email.hint = `SMTP login failed: ${err.message}`;
    }
  }
  res.json({ model: await probeProvider(), email });
});

app.post("/api/chat", async (req, res) => {
  const message = String(req.body?.message || "").trim();
  const conversationId = String(req.body?.conversationId || "default");
  if (!message) return res.status(400).json({ error: "Type a message first." });

  try {
    const { reply, steps, events } = await runTurn(historyFor(conversationId), message);
    res.json({ reply, steps, drafts: events.filter((e) => e.type === "draft").map((e) => e.draft) });
  } catch (err) {
    console.error("chat failed:", err);
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/drafts/:id/send", async (req, res) => {
  try {
    res.json({ draft: await sendDraft(req.params.id) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post("/api/drafts/:id/cancel", (req, res) => {
  try {
    res.json({ draft: cancelDraft(req.params.id) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Lets the user tweak a draft in the browser before approving it.
app.patch("/api/drafts/:id", (req, res) => {
  const draft = getDraft(req.params.id);
  if (!draft) return res.status(404).json({ error: "That draft no longer exists." });
  if (draft.status !== "pending") return res.status(400).json({ error: `That draft was already ${draft.status}.` });

  const { subject, body } = req.body || {};
  if (typeof subject === "string" && subject.trim()) draft.subject = subject.trim();
  if (typeof body === "string" && body.trim()) draft.body = body.trim();
  res.json({ draft });
});

app.post("/api/reset", (req, res) => {
  conversations.delete(String(req.body?.conversationId || "default"));
  res.json({ ok: true });
});

app.listen(PORT, HOST, () => {
  const status = providerStatus();
  console.log(`\n  Nova is running at  http://localhost:${PORT}\n`);
  console.log(`  Model:  ${status.label} — ${status.model}${status.ready ? "" : "  (not configured)"}`);
  const email = emailStatus();
  console.log(`  Email:  ${email.ready ? email.account : "not configured — add SMTP_USER / SMTP_PASS to .env"}`);
  console.log(`\n  Press Ctrl+C to stop.\n`);
});
