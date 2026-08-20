import Anthropic from "@anthropic-ai/sdk";
import { config } from "./config.js";
import { TOOLS, runTool, capabilityContext } from "./tools.js";

const anthropic = new Anthropic({ apiKey: config.anthropicApiKey });

const MAX_TOOL_ROUNDS = 8;
const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_TURNS_KEPT = 24;

const sessions = new Map();

export function getSession(id) {
  const now = Date.now();
  for (const [key, value] of sessions) {
    if (now - value.lastUsed > SESSION_TTL_MS) sessions.delete(key);
  }
  let session = sessions.get(id);
  if (!session) {
    session = { id, messages: [], files: new Map(), lastUsed: now };
    sessions.set(id, session);
  }
  session.lastUsed = now;
  return session;
}

export function resetSession(id) {
  sessions.delete(id);
}

function isSpokenTurn(message) {
  return message.role === "user" && typeof message.content === "string";
}

function systemPrompt() {
  return `You are Claude, running as Nova — a voice assistant that pops up in the corner of the user's screen when they say "hey Claude". You hear one spoken request at a time and you carry it out.

How you talk:
- Everything you say is read aloud by a speech synthesizer, so write for the ear. One or two sentences. No markdown, no bullet points, no emoji, no URLs read out character by character.
- Be warm and quick, like a friend who's already doing the thing. "On it — emailing Sarah now." Not "I would be happy to assist you with that request."
- Report what actually happened, including when a tool only got partway. If a deck downloaded but the email didn't send, say exactly that.

How you act:
- Prefer doing over asking. If the request is clear enough to act on, act, then say what you did. Only ask a question back when you genuinely can't proceed — you don't know who "him" is, or there's no message content to send.
- Chain tools when the request has multiple parts. "Make a slide on the water cycle and email it to my teacher" is make_slides then send_email with the file attached, in one go.
- Never invent an email address or phone number. If you don't have one, ask.
- Before you trash email, or send anything to a recipient the user didn't clearly name, say what you're about to do and wait for a yes.
- You cannot complete a purchase. You can pull up the product or drop it in the cart; the user taps buy.
- When a capability isn't connected, the tool still does something useful — say what happened and mention connecting it in settings once, not every time.

What you're wired into right now:
${capabilityContext()}

Today is ${new Date().toDateString()}.`;
}

/**
 * Runs one spoken request end to end: model, tools, model again, until it has
 * something to say back.
 */
export async function handleUtterance(session, text) {
  session.messages.push({ role: "user", content: text });
  if (session.messages.length > MAX_TURNS_KEPT) {
    session.messages.splice(0, session.messages.length - MAX_TURNS_KEPT);
    // A tool_result with its tool_use trimmed away is a hard API error, so cut
    // back to the next plain spoken turn.
    while (session.messages.length && !isSpokenTurn(session.messages[0])) {
      session.messages.shift();
    }
  }

  const actions = [];
  const steps = [];

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const response = await anthropic.messages.create({
      model: config.model,
      max_tokens: 2048,
      system: systemPrompt(),
      tools: TOOLS,
      messages: session.messages,
    });

    session.messages.push({ role: "assistant", content: response.content });

    const toolUses = response.content.filter((block) => block.type === "tool_use");
    if (!toolUses.length) {
      const speak = response.content
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .join(" ")
        .trim();
      return { speak: speak || "Done.", actions, steps };
    }

    const results = [];
    for (const toolUse of toolUses) {
      steps.push({ tool: toolUse.name, input: toolUse.input });
      try {
        const { result, clientActions } = await runTool(toolUse.name, toolUse.input, session);
        actions.push(...clientActions);
        results.push({
          type: "tool_result",
          tool_use_id: toolUse.id,
          content: JSON.stringify(result),
        });
      } catch (err) {
        console.error(`tool ${toolUse.name} failed:`, err);
        results.push({
          type: "tool_result",
          tool_use_id: toolUse.id,
          is_error: true,
          content: JSON.stringify({ error: String(err.message || err).slice(0, 300) }),
        });
      }
    }
    session.messages.push({ role: "user", content: results });
  }

  return {
    speak: "That turned into more steps than I could finish — want to try it in smaller pieces?",
    actions,
    steps,
  };
}
