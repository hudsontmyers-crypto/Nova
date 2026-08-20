// The single tool Claude uses to tell Nova what to do. Keeping this to exactly
// the capabilities Nova supports (plus a clarify fallback) instead of a
// generic "do anything" action, so every possible model output maps to
// something the Shortcut actually knows how to execute.
export const EXECUTE_ACTION_TOOL = {
  name: "execute_action",
  description:
    "Decide what Nova should do in response to the user's spoken request, and return the exact parameters needed to carry it out.",
  input_schema: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["web_search", "play_music", "shop_amazon", "send_text", "homework_due", "clarify"],
        description:
          "web_search: look something up on the web. play_music: play a song/artist/playlist. " +
          "shop_amazon: search for a product to buy on Amazon. send_text: send a message to a contact. " +
          "homework_due: check ManageBac and Blackbaud for what's due and write it to a Google Doc — " +
          "use this for any question about homework, assignments, deadlines, or what's due. " +
          "clarify: the request was too ambiguous to act on (e.g. no message content, no clear query).",
      },
      query: {
        type: "string",
        description: "Search terms for web_search, shop_amazon, or play_music.",
      },
      music_service: {
        type: "string",
        enum: ["apple_music", "spotify"],
        description: "Which music app to use. Default to apple_music unless the user names Spotify.",
      },
      contact_name: {
        type: "string",
        description: "For send_text: the contact's name, exactly as the user said it.",
      },
      message: {
        type: "string",
        description: "For send_text: the message body to send.",
      },
      clarify_question: {
        type: "string",
        description: "For clarify: a short spoken question asking the user what they meant.",
      },
      speak_response: {
        type: "string",
        description:
          "A short, natural confirmation Nova should say out loud, e.g. 'Texting Mom now' or " +
          "'Searching Amazon for wireless earbuds'. Always required, even for clarify (repeat the question here too).",
      },
    },
    required: ["action", "speak_response"],
  },
};

export const SYSTEM_PROMPT = `You are Nova, a voice assistant that turns one spoken sentence from the user's iPad into a single action.
You must always call the execute_action tool exactly once. Never respond with plain text.
Be decisive: pick the single best-matching action rather than asking to clarify, unless the request
truly can't be carried out as given (e.g. "text someone" with no name, or "send a text" with no message content).
Keep 'query' terms short and search-engine-friendly (strip filler words like "hey nova", "can you", "please").`;

// Maps the model's tool-use output into the flat JSON contract the iOS
// Shortcut consumes. The Shortcut only needs to branch on `type`.
export function toShortcutResponse(toolInput) {
  const speak = toolInput.speak_response || "Okay.";

  switch (toolInput.action) {
    case "web_search": {
      const query = toolInput.query || "";
      return {
        type: "open_url",
        speak,
        url: `https://www.google.com/search?q=${encodeURIComponent(query)}`,
      };
    }
    case "shop_amazon": {
      const query = toolInput.query || "";
      return {
        type: "open_url",
        speak,
        url: `https://www.amazon.com/s?k=${encodeURIComponent(query)}`,
      };
    }
    case "play_music": {
      return {
        type: "play_music",
        speak,
        query: toolInput.query || "",
        service: toolInput.music_service || "apple_music",
      };
    }
    case "send_text": {
      return {
        type: "send_text",
        speak,
        contact_name: toolInput.contact_name || "",
        message: toolInput.message || "",
      };
    }
    // A marker, not a final answer: server.js intercepts this action, runs the
    // ManageBac/Blackbaud lookup, and turns it into an `open_url` pointing at
    // the Google Doc. The Shortcut never sees this type.
    case "homework_due": {
      return { type: "homework_due", speak };
    }
    case "clarify":
    default: {
      return {
        type: "clarify",
        speak: toolInput.clarify_question || speak,
      };
    }
  }
}
