import "dotenv/config";
import express from "express";
import Anthropic from "@anthropic-ai/sdk";
import { EXECUTE_ACTION_TOOL, SYSTEM_PROMPT, toShortcutResponse } from "./actions.js";
import { SERVER_ACTIONS, runServerAction } from "./googleActions.js";

const { ANTHROPIC_API_KEY, NOVA_API_KEY, PORT = 3000 } = process.env;

if (!ANTHROPIC_API_KEY) {
  console.error("Missing ANTHROPIC_API_KEY in environment. Copy .env.example to .env and fill it in.");
  process.exit(1);
}
if (!NOVA_API_KEY) {
  console.error("Missing NOVA_API_KEY in environment. Copy .env.example to .env and fill it in.");
  process.exit(1);
}

const anthropic = new Anthropic({ apiKey: ANTHROPIC_API_KEY });
const app = express();
app.use(express.json());

// Shared-secret auth: the Shortcut sends this header on every call. Without
// it, anyone who finds the URL could burn your Anthropic API quota.
function requireNovaKey(req, res, next) {
  if (req.get("x-nova-key") !== NOVA_API_KEY) {
    return res.status(401).json({ error: "unauthorized" });
  }
  next();
}

app.get("/health", (_req, res) => res.json({ ok: true }));

app.post("/api/command", requireNovaKey, async (req, res) => {
  const text = (req.body?.text || "").trim();
  if (!text) {
    return res.status(400).json({ error: "missing 'text' field" });
  }

  try {
    const completion = await anthropic.messages.create({
      model: "claude-sonnet-5",
      max_tokens: 512,
      system: SYSTEM_PROMPT,
      tools: [EXECUTE_ACTION_TOOL],
      tool_choice: { type: "tool", name: "execute_action" },
      messages: [{ role: "user", content: text }],
    });

    const toolUse = completion.content.find((block) => block.type === "tool_use");
    if (!toolUse) {
      return res.status(502).json({ error: "model did not return an action" });
    }

    if (SERVER_ACTIONS.has(toolUse.input.action)) {
      return res.json(await runServerAction(toolUse.input));
    }

    res.json(toShortcutResponse(toolUse.input));
  } catch (err) {
    console.error("command handling failed:", err);
    res.status(502).json({ type: "clarify", speak: "Sorry, something went wrong on my end." });
  }
});

app.listen(PORT, () => {
  console.log(`Nova listening on port ${PORT}`);
});
