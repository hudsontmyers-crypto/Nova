import "dotenv/config";
import express from "express";
import Anthropic from "@anthropic-ai/sdk";
import { EXECUTE_ACTION_TOOL, SYSTEM_PROMPT, toShortcutResponse } from "./actions.js";
import { collectDueTomorrow, formatLines, speakSummary } from "./due-tomorrow/index.js";
import { writeDigest } from "./due-tomorrow/google-docs.js";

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

// Checks ManageBac and Blackbaud for tomorrow's deadlines and appends them to
// the Google Doc. Shared by the voice path and the standalone endpoint below.
async function runHomeworkDigest() {
  const report = await collectDueTomorrow();
  const lines = formatLines(report);
  const doc = await writeDigest({
    title: "Nova — Homework",
    heading: `Due ${report.displayDate}`,
    lines,
  });
  return { report, lines, doc };
}

// Lets you trigger the digest without saying anything — handy for a nightly
// cron job that has the doc waiting for you in the morning.
app.post("/api/due-tomorrow", requireNovaKey, async (_req, res) => {
  try {
    const { report, doc } = await runHomeworkDigest();
    res.json({
      date: report.dateKey,
      display_date: report.displayDate,
      count: report.items.length,
      items: report.items,
      notes: report.sources.filter((s) => s.skipped || s.error).map((s) => `${s.source}: ${s.error || s.skipped}`),
      doc_url: doc.url,
    });
  } catch (err) {
    console.error("homework digest failed:", err);
    res.status(502).json({ error: err.message });
  }
});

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

    // "What's due tomorrow?" needs real work done before there's anything to
    // say, so it's resolved here rather than in the pure mapping function.
    if (toolUse.input.action === "homework_due") {
      try {
        const { report, doc } = await runHomeworkDigest();
        return res.json({ type: "open_url", speak: speakSummary(report), url: doc.url });
      } catch (err) {
        console.error("homework digest failed:", err);
        return res.json({ type: "clarify", speak: "I couldn't get to your homework list just now." });
      }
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
