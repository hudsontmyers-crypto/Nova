// Actions Nova performs itself, in the cloud, instead of asking the iOS
// Shortcut to do it — unlike Amazon/Music/Messages, Docs/Slides/Gmail have
// real server-side APIs, so there's no on-device step required.
import { createDoc, createSlides, sendEmail, checkRecentEmail } from "./google.js";
import { resolveEmail } from "./contacts.js";

export const SERVER_ACTIONS = new Set(["create_doc", "create_slides", "send_email", "check_email"]);

export async function runServerAction(input) {
  const speak = input.speak_response || "Okay.";

  try {
    switch (input.action) {
      case "create_doc": {
        await createDoc(input.doc_title || "Untitled document", input.doc_content || "");
        return { type: "info", speak };
      }
      case "create_slides": {
        await createSlides(input.slides_title || "Untitled presentation", input.slides_content || []);
        return { type: "info", speak };
      }
      case "send_email": {
        const to = resolveEmail(input.email_to);
        if (!to) {
          return { type: "clarify", speak: `I don't have an email address for ${input.email_to || "that person"}.` };
        }
        await sendEmail(to, input.email_subject || "(no subject)", input.email_body || "");
        return { type: "info", speak };
      }
      case "check_email": {
        const messages = await checkRecentEmail(5);
        const spoken = messages.length
          ? `You have ${messages.length} unread emails. Most recent: ${messages
              .map((m) => `${m.subject} from ${m.from}`)
              .join("; ")}.`
          : "You have no unread emails.";
        return { type: "info", speak: spoken };
      }
      default:
        return { type: "clarify", speak };
    }
  } catch (err) {
    console.error(`${input.action} failed:`, err);
    return { type: "clarify", speak: "Sorry, something went wrong connecting to Google." };
  }
}
