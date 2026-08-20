import crypto from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import express from "express";
import Anthropic from "@anthropic-ai/sdk";
import { config, FILES_DIR, ROOT } from "./config.js";
import { getSession, resetSession, handleUtterance } from "./agent.js";
import * as google from "./connectors/google.js";
import * as spotify from "./connectors/spotify.js";
import { canSendDirectly } from "./skills/messaging.js";
import { contactDirectory } from "./skills/contacts.js";
import { EXECUTE_ACTION_TOOL, SYSTEM_PROMPT, toShortcutResponse } from "./actions.js";

if (!config.anthropicApiKey) {
  console.error("Missing ANTHROPIC_API_KEY. Copy .env.example to .env and fill it in.");
  process.exit(1);
}

const anthropic = new Anthropic({ apiKey: config.anthropicApiKey });
const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(ROOT, "public")));

// The desktop overlay talks to Nova over loopback, where the browser is the
// only caller. Anything arriving from off-machine still needs the shared key.
function localOrKey(req, res, next) {
  const ip = (req.ip || "").replace("::ffff:", "");
  const isLoopback = ip === "127.0.0.1" || ip === "::1";
  if (isLoopback) return next();
  if (config.novaApiKey && req.get("x-nova-key") === config.novaApiKey) return next();
  return res.status(401).json({ error: "unauthorized" });
}

function requireNovaKey(req, res, next) {
  if (!config.novaApiKey) {
    return res.status(503).json({ error: "NOVA_API_KEY is not set, so the Shortcuts endpoint is disabled" });
  }
  if (req.get("x-nova-key") !== config.novaApiKey) {
    return res.status(401).json({ error: "unauthorized" });
  }
  next();
}

app.get("/health", (_req, res) => res.json({ ok: true }));

/* ------------------------------ desktop agent ----------------------------- */

app.get("/api/status", localOrKey, (_req, res) => {
  res.json({
    wakeWord: config.wakeWord,
    ownerName: config.ownerName,
    connections: {
      gmail: {
        configured: google.isConfigured(),
        connected: google.isConnected(),
        authPath: "/oauth/google/start",
      },
      spotify: {
        configured: spotify.isConfigured(),
        connected: spotify.isConnected(),
        authPath: "/oauth/spotify/start",
      },
      imessage: { configured: canSendDirectly, connected: canSendDirectly },
    },
    contacts: contactDirectory(),
  });
});

app.post("/api/agent", localOrKey, async (req, res) => {
  const text = String(req.body?.text || "").trim();
  const sessionId = String(req.body?.sessionId || "default");
  if (!text) return res.status(400).json({ error: "missing 'text'" });

  try {
    const session = getSession(sessionId);
    const result = await handleUtterance(session, text);
    res.json(result);
  } catch (err) {
    console.error("agent failed:", err);
    res.status(502).json({
      speak: "Something went wrong on my end — try that again?",
      actions: [],
      steps: [],
      error: String(err.message || err).slice(0, 300),
    });
  }
});

app.post("/api/reset", localOrKey, (req, res) => {
  resetSession(String(req.body?.sessionId || "default"));
  res.json({ ok: true });
});

app.post("/api/disconnect", localOrKey, (req, res) => {
  const provider = String(req.body?.provider || "");
  if (provider === "gmail") google.disconnect();
  else if (provider === "spotify") spotify.disconnect();
  else return res.status(400).json({ error: "unknown provider" });
  res.json({ ok: true });
});

// Generated decks. Filenames are server-minted ids; reject anything else so a
// crafted name can't walk out of the files directory.
app.get("/files/:name", localOrKey, (req, res) => {
  const name = req.params.name;
  if (!/^[a-z0-9-]+\.pptx$/i.test(name)) return res.status(400).end();
  const filePath = path.join(FILES_DIR, name);
  if (!fs.existsSync(filePath)) return res.status(404).end();
  res.download(filePath);
});

/* --------------------------------- OAuth ---------------------------------- */

const pendingStates = new Map();

function startOAuth(provider, connector) {
  return (req, res) => {
    if (!connector.isConfigured()) {
      return res.status(400).send(
        `<h1>${provider} isn't set up yet</h1><p>Add its client ID and secret to your .env file, then restart Nova. See the README.</p>`,
      );
    }
    const state = crypto.randomBytes(16).toString("hex");
    pendingStates.set(state, { provider, at: Date.now() });
    res.redirect(`${connector.authUrl()}&state=${state}`);
  };
}

function finishOAuth(provider, connector) {
  return async (req, res) => {
    const { code, state, error } = req.query;
    if (error) return res.status(400).send(`<h1>Connection cancelled</h1><p>${String(error)}</p>`);
    const pending = pendingStates.get(String(state));
    pendingStates.delete(String(state));
    if (!pending || pending.provider !== provider || Date.now() - pending.at > 10 * 60 * 1000) {
      return res.status(400).send("<h1>That link expired</h1><p>Start the connection again from Nova's settings.</p>");
    }
    try {
      await connector.exchangeCode(String(code));
      res.send(
        `<body style="font-family:system-ui;background:#1a1915;color:#f5f2ea;display:grid;place-items:center;height:100vh;margin:0">
           <div style="text-align:center">
             <h1 style="color:#d97757">${provider} connected</h1>
             <p>You can close this tab and go back to Nova.</p>
           </div>
           <script>setTimeout(() => window.close(), 2500)</script>
         </body>`,
      );
    } catch (err) {
      console.error(`${provider} oauth failed:`, err);
      res.status(502).send(`<h1>Couldn't finish connecting</h1><pre>${String(err.message || err)}</pre>`);
    }
  };
}

app.get("/oauth/google/start", startOAuth("Gmail", google));
app.get("/oauth/google/callback", finishOAuth("Gmail", google));
app.get("/oauth/spotify/start", startOAuth("Spotify", spotify));
app.get("/oauth/spotify/callback", finishOAuth("Spotify", spotify));

/* --------------------- iOS Shortcuts endpoint (unchanged) ------------------ */

app.post("/api/command", requireNovaKey, async (req, res) => {
  const text = (req.body?.text || "").trim();
  if (!text) return res.status(400).json({ error: "missing 'text' field" });

  try {
    const completion = await anthropic.messages.create({
      model: config.model,
      max_tokens: 512,
      system: SYSTEM_PROMPT,
      tools: [EXECUTE_ACTION_TOOL],
      tool_choice: { type: "tool", name: "execute_action" },
      messages: [{ role: "user", content: text }],
    });

    const toolUse = completion.content.find((block) => block.type === "tool_use");
    if (!toolUse) return res.status(502).json({ error: "model did not return an action" });

    res.json(toShortcutResponse(toolUse.input));
  } catch (err) {
    console.error("command handling failed:", err);
    res.status(502).json({ type: "clarify", speak: "Sorry, something went wrong on my end." });
  }
});

app.listen(config.port, config.host, () => {
  console.log(`\n  Nova is up.  Overlay: ${config.publicUrl}\n`);
  if (!google.isConfigured()) console.log("  Gmail not set up — email opens a pre-filled compose window instead.");
  if (!spotify.isConfigured()) console.log("  Spotify not set up — music opens Spotify to the search instead.");
  console.log("");
});
