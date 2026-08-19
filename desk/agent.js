import { chat } from "./providers/index.js";
import { TOOLS, runTool } from "./tools/index.js";

const MAX_STEPS = 6;

function systemPrompt() {
  const now = new Date();
  return `You are Nova, a personal assistant running locally on the user's own computer.

You can do two things beyond talking:
- send_email: compose an email. It creates a draft the user approves with a Send button in the app.
  Never say an email "has been sent" after calling it — say the draft is ready for them to review and send.
  If the user hasn't given you a recipient address, ask for it instead of inventing one.
- web_search: look things up. Use it for anything time-sensitive, local, or that you're unsure about,
  and cite what you found (site name) in your answer.

Everything else you answer directly and thoroughly. You're allowed to be confident and give a real
answer rather than hedging; if you genuinely don't know and can't search, say so plainly.

Style: warm, direct, no filler. Plain prose for short answers, bullets or numbered steps for anything
with parts. Match the length of the answer to the question — don't pad a one-line answer into a page.

The current date and time here is ${now.toString()}.`;
}

/**
 * Runs one user turn: calls the model, executes any tools it asks for, and
 * loops until the model answers in plain text.
 *
 * @param {object[]} history Neutral message list, mutated in place so the
 *   caller keeps the full conversation including tool traffic.
 * @param {string} userMessage
 * @returns {Promise<{ reply: string, steps: object[], events: object[] }>}
 */
export async function runTurn(history, userMessage) {
  history.push({ role: "user", content: userMessage });

  const steps = [];
  const events = [];

  for (let step = 0; step < MAX_STEPS; step++) {
    const { text, toolCalls } = await chat({
      system: systemPrompt(),
      messages: history,
      tools: TOOLS,
    });

    history.push({ role: "assistant", content: text, toolCalls });

    if (!toolCalls?.length) {
      return {
        reply: text || "I didn't get a response from the model — try asking again.",
        steps,
        events,
      };
    }

    for (const call of toolCalls) {
      let payload;
      try {
        const { result, event } = await runTool(call.name, call.args || {});
        payload = result;
        if (event) events.push(event);
        steps.push({ tool: call.name, args: call.args, ok: true });
      } catch (err) {
        // Tool failures go back to the model as data, not exceptions, so it can
        // explain the problem or ask the user for what was missing.
        payload = { error: err.message };
        steps.push({ tool: call.name, args: call.args, ok: false, error: err.message });
      }

      history.push({
        role: "tool",
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify(payload),
      });
    }
  }

  return {
    reply: "I got stuck repeating myself on that one. Could you rephrase it?",
    steps,
    events,
  };
}
