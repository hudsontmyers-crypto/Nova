import { createDraft, emailConfig, sendDraft } from "./email.js";
import { webSearch } from "./search.js";

// Neutral tool schemas — each provider adapter translates these into its own
// function-calling format.
export const TOOLS = [
  {
    name: "send_email",
    description:
      "Compose an email. This does NOT send immediately: it prepares a draft the user reviews and " +
      "approves in the app. Use it whenever the user asks to email, message, or write to someone.",
    parameters: {
      type: "object",
      properties: {
        to: { type: "string", description: "Recipient email address. Comma-separate several addresses." },
        cc: { type: "string", description: "Optional CC addresses, comma-separated." },
        subject: { type: "string", description: "Subject line — short and specific." },
        body: {
          type: "string",
          description: "Full plain-text body, including a greeting and sign-off. No markdown.",
        },
      },
      required: ["to", "subject", "body"],
    },
  },
  {
    name: "web_search",
    description:
      "Look something up on the open web. Use for current events, prices, schedules, people, or any " +
      "fact you are not confident about from memory.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Short search-engine-style query." },
      },
      required: ["query"],
    },
  },
  {
    name: "get_datetime",
    description: "Get the current date and time on the user's computer. Use before any date arithmetic.",
    parameters: { type: "object", properties: {}, required: [] },
  },
];

/**
 * Runs one tool call and returns a result for the model plus, optionally, an
 * `event` the browser renders (an email draft card).
 */
export async function runTool(name, args) {
  switch (name) {
    case "send_email": {
      const draft = createDraft(args);
      if (emailConfig().autoSend) {
        await sendDraft(draft.id);
        return {
          result: { status: "sent", to: draft.to, subject: draft.subject },
          event: { type: "draft", draft },
        };
      }
      return {
        result: {
          status: "awaiting_approval",
          draft_id: draft.id,
          to: draft.to,
          subject: draft.subject,
          note: "The draft is on the user's screen with Send and Cancel buttons. Tell them it's ready for review — do not claim it was sent.",
        },
        event: { type: "draft", draft },
      };
    }

    case "web_search":
      return { result: await webSearch(args?.query) };

    case "get_datetime": {
      const now = new Date();
      return {
        result: {
          iso: now.toISOString(),
          local: now.toString(),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      };
    }

    default:
      return { result: { error: `Unknown tool "${name}".` } };
  }
}
