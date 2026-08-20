import * as google from "./connectors/google.js";
import * as spotify from "./connectors/spotify.js";
import { buildDeck, readFileById } from "./skills/slides.js";
import { sendText, smsLink, canSendDirectly } from "./skills/messaging.js";
import { contactDirectory, findContact } from "./skills/contacts.js";
import * as web from "./skills/web.js";
import { config } from "./config.js";

export const TOOLS = [
  {
    name: "search_web",
    description:
      "Look something up. Returns a short factual summary when one exists and opens the search results in the user's browser.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search terms, stripped of filler words." },
        open_results: {
          type: "boolean",
          description: "Open the results page in the browser. Default true. Set false when the user only wants the answer spoken.",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "make_slides",
    description:
      "Build a real PowerPoint (.pptx) deck and save it. Write the full content yourself — every slide needs a title and 2-5 short bullets. Returns a file_id you can attach to an email.",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string" },
        subtitle: { type: "string" },
        theme: {
          type: "string",
          enum: ["claude", "light", "ocean", "forest"],
          description: "Visual theme. Default 'claude' (warm dark). Use 'light' for anything school or work related unless told otherwise.",
        },
        slides: {
          type: "array",
          description: "Content slides, not counting the title slide. Aim for 4-8 unless the user asks for a specific number.",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              bullets: { type: "array", items: { type: "string" } },
              notes: { type: "string", description: "Optional speaker notes." },
            },
            required: ["title", "bullets"],
          },
        },
        download: {
          type: "boolean",
          description: "Download the deck to the user's computer right away. Default true. Set false when they only want it emailed.",
        },
      },
      required: ["title", "slides"],
    },
  },
  {
    name: "send_email",
    description:
      "Send an email from the user's Gmail. Can attach files made earlier in this conversation via file_ids. If Gmail isn't connected, this opens a pre-filled Gmail compose window instead of sending.",
    input_schema: {
      type: "object",
      properties: {
        to: { type: "array", items: { type: "string" }, description: "Email addresses, or contact names to look up." },
        cc: { type: "array", items: { type: "string" } },
        subject: { type: "string" },
        body: { type: "string", description: "Full email body. Write it properly — greeting, message, sign-off." },
        attach_file_ids: {
          type: "array",
          items: { type: "string" },
          description: "file_id values returned by make_slides.",
        },
      },
      required: ["to", "subject", "body"],
    },
  },
  {
    name: "check_email",
    description:
      "Read what's in the user's inbox. Use Gmail search syntax in query (e.g. 'is:unread', 'from:school newer_than:2d', 'category:promotions').",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Gmail search query. Default 'is:unread in:inbox'." },
        max: { type: "integer", description: "How many messages to look at. Default 10, max 25." },
      },
    },
  },
  {
    name: "clean_inbox",
    description:
      "Clear out email in bulk. ALWAYS call once WITHOUT confirm to see what would be affected, tell the user the count out loud, and only call again with confirm=true after they say yes. 'archive' is safe and reversible; 'trash' is not.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Gmail search selecting what to clear, e.g. 'category:promotions older_than:7d'. Never use a bare 'in:inbox' unless the user explicitly asked to empty the whole inbox.",
        },
        mode: { type: "string", enum: ["archive", "trash", "mark_read"], description: "Default 'archive'." },
        max: { type: "integer", description: "Cap on messages to touch in one go. Default 50, max 200." },
        confirm: { type: "boolean", description: "Only true after the user has heard the count and agreed." },
      },
      required: ["query"],
    },
  },
  {
    name: "send_text",
    description:
      "Text someone. On a Mac with Messages signed in this sends a real iMessage; otherwise it opens the user's messaging app with the text pre-filled.",
    input_schema: {
      type: "object",
      properties: {
        contact_name: { type: "string", description: "Who to text, as the user said it." },
        handle: { type: "string", description: "Phone number or iMessage email, if the user gave one." },
        message: { type: "string" },
      },
      required: ["message"],
    },
  },
  {
    name: "play_music",
    description:
      "Control Spotify. With Spotify connected this actually starts playback on the user's active device; otherwise it opens Spotify to the search.",
    input_schema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["play", "pause", "next"], description: "Default 'play'." },
        query: { type: "string", description: "Song, artist, album or playlist to play." },
        type: { type: "string", enum: ["track", "album", "playlist", "artist"], description: "Default 'track'." },
      },
    },
  },
  {
    name: "shop",
    description:
      "Find something to buy on Amazon. Opens the product search, or the cart with an item added if you know its ASIN. Nova never completes a purchase — the user taps buy themselves.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "What to shop for." },
        asin: { type: "string", description: "Amazon ASIN, only if the user gave an exact product." },
      },
      required: ["query"],
    },
  },
  {
    name: "open_website",
    description: "Open a specific URL in the user's browser.",
    input_schema: {
      type: "object",
      properties: {
        url: { type: "string" },
      },
      required: ["url"],
    },
  },
];

function clamp(value, fallback, max) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.round(n), max);
}

// Turns "Sarah" into sarah@example.com using the local address book, and
// leaves anything that already looks like an address alone.
function resolveEmail(entry) {
  if (entry.includes("@")) return entry;
  const contact = findContact(entry);
  return contact?.email || entry;
}

/**
 * Runs one tool call. Returns what the model should see next, plus any actions
 * the browser has to carry out (opening tabs, downloading files) since the
 * server has no window of its own.
 */
export async function runTool(name, input, session) {
  const clientActions = [];
  const push = (action) => clientActions.push(action);

  switch (name) {
    case "search_web": {
      const query = (input.query || "").trim();
      if (input.open_results !== false) push({ type: "open_url", url: web.searchUrl(query) });
      let answer = null;
      try {
        answer = await web.fetchAnswer(query);
      } catch {
        // An instant answer is a bonus; the open tab is the real result.
      }
      return {
        clientActions,
        result: {
          searched: query,
          opened_in_browser: input.open_results !== false,
          answer: answer?.summary || null,
          related: answer?.related || [],
          note: answer?.summary
            ? "Say this answer out loud in one sentence."
            : "No instant answer available — tell the user you pulled up the results.",
        },
      };
    }

    case "make_slides": {
      const deck = await buildDeck({
        title: input.title,
        subtitle: input.subtitle,
        theme: input.theme,
        slides: input.slides || [],
      });
      session.files.set(deck.fileId, deck);
      if (input.download !== false) {
        push({ type: "download", url: deck.downloadPath, fileName: deck.fileName });
      }
      return {
        clientActions,
        result: {
          file_id: deck.fileId,
          file_name: deck.fileName,
          slide_count: deck.slideCount,
          downloaded: input.download !== false,
        },
      };
    }

    case "send_email": {
      const to = (input.to || []).map(resolveEmail).filter(Boolean);
      const cc = (input.cc || []).map(resolveEmail).filter(Boolean);
      const unresolved = to.filter((t) => !t.includes("@"));
      if (unresolved.length) {
        return {
          clientActions,
          result: {
            sent: false,
            error: `No email address known for: ${unresolved.join(", ")}. Ask the user for the address.`,
          },
        };
      }

      const attachments = (input.attach_file_ids || [])
        .map((id) => readFileById(id))
        .filter(Boolean);

      if (!google.isConnected()) {
        push({
          type: "open_url",
          url: web.gmailComposeUrl({ to, cc, subject: input.subject, body: input.body }),
        });
        return {
          clientActions,
          result: {
            sent: false,
            opened_compose: true,
            attachments_skipped: attachments.length,
            note:
              "Gmail isn't connected, so a pre-filled compose window opened instead. Tell the user to hit send" +
              (attachments.length ? ", and that they'll need to attach the deck themselves (it downloaded)." : "."),
          },
        };
      }

      const sent = await google.sendEmail({
        to, cc, subject: input.subject, body: input.body, attachments,
      });
      return {
        clientActions,
        result: { sent: true, to, message_id: sent.id, attached: attachments.map((a) => a.fileName) },
      };
    }

    case "check_email": {
      if (!google.isConnected()) {
        return { clientActions, result: { error: "Gmail is not connected. Tell the user to connect it in Nova's settings." } };
      }
      const query = input.query || "is:unread in:inbox";
      const messages = await google.searchMessages(query, clamp(input.max, 10, 25));
      return {
        clientActions,
        result: {
          query,
          count: messages.length,
          messages: messages.map((m) => ({ id: m.id, from: m.from, subject: m.subject, snippet: m.snippet })),
          note: "Summarize these out loud in a sentence or two — don't read every one unless asked.",
        },
      };
    }

    case "clean_inbox": {
      if (!google.isConnected()) {
        return { clientActions, result: { error: "Gmail is not connected. Tell the user to connect it in Nova's settings." } };
      }
      const query = input.query;
      const mode = input.mode || "archive";
      const max = clamp(input.max, 50, 200);
      const total = await google.countMatching(query);

      if (!input.confirm) {
        const sample = await google.searchMessages(query, 5);
        return {
          clientActions,
          result: {
            preview: true,
            matching: total,
            would_affect: Math.min(total, max),
            mode,
            sample: sample.map((m) => ({ from: m.from, subject: m.subject })),
            note: `Nothing has been changed yet. Tell the user how many messages this would ${mode} and ask for a yes before calling again with confirm=true.`,
          },
        };
      }

      const messages = await google.searchMessages(query, max);
      const ids = messages.map((m) => m.id);
      if (!ids.length) return { clientActions, result: { affected: 0, note: "Nothing matched — inbox is already clear on that filter." } };

      if (mode === "trash") await google.trashMessages(ids);
      else if (mode === "mark_read") await google.markRead(ids);
      else await google.archiveMessages(ids);

      return {
        clientActions,
        result: {
          affected: ids.length,
          mode,
          remaining: Math.max(total - ids.length, 0),
          note: mode === "archive" ? "Archived, so it's all still searchable." : undefined,
        },
      };
    }

    case "send_text": {
      const outcome = await sendText({
        contactName: input.contact_name,
        handle: input.handle,
        message: input.message,
      });
      if (!outcome.delivered) push({ type: "open_url", url: outcome.url || smsLink("", input.message) });
      const resolved = Boolean(outcome.to && (outcome.to.includes("@") || /\d/.test(outcome.to)));
      return {
        clientActions,
        result: {
          delivered: outcome.delivered,
          to: outcome.to,
          via: outcome.via,
          note: outcome.delivered
            ? "Sent as a real iMessage."
            : resolved
              ? "Opened the user's messaging app with the text ready — tell them to hit send."
              : `No number is on file for ${input.contact_name || "them"}, so the message opened without a recipient. Ask the user for the number.`,
        },
      };
    }

    case "play_music": {
      const action = input.action || "play";
      if (!spotify.isConnected()) {
        if (action !== "play") {
          return { clientActions, result: { error: "Spotify is not connected, so playback can't be controlled. Tell the user to connect it in Nova's settings." } };
        }
        push({ type: "open_url", url: spotify.searchUrl(input.query || "") });
        return {
          clientActions,
          result: {
            playing: false,
            note: "Spotify isn't connected, so Nova opened Spotify to the search instead. Tell the user to press play, and that connecting Spotify in settings makes this automatic.",
          },
        };
      }

      try {
        if (action === "pause") { await spotify.pause(); return { clientActions, result: { paused: true } }; }
        if (action === "next") { await spotify.skipNext(); return { clientActions, result: { skipped: true } }; }

        const type = input.type || "track";
        const [best] = await spotify.search(input.query || "", type);
        if (!best) return { clientActions, result: { playing: false, error: `Nothing on Spotify matched "${input.query}".` } };

        const device = await spotify.activeDevice();
        if (!device) {
          push({ type: "open_url", url: best.url || spotify.searchUrl(input.query || "") });
          return {
            clientActions,
            result: {
              playing: false,
              found: `${best.name} by ${best.by}`,
              note: "No Spotify device is awake, so Nova opened the track in the web player. Tell the user to press play.",
            },
          };
        }
        await spotify.play({ uri: best.uri, deviceId: device.id });
        return { clientActions, result: { playing: true, track: best.name, by: best.by, device: device.name } };
      } catch (err) {
        push({ type: "open_url", url: spotify.searchUrl(input.query || "") });
        return {
          clientActions,
          result: {
            playing: false,
            error: String(err.message || err).slice(0, 200),
            note: err.status === 403
              ? "Spotify's play API needs Premium. Nova opened the search instead."
              : "Playback failed, so Nova opened Spotify to the search instead.",
          },
        };
      }
    }

    case "shop": {
      const url = input.asin ? web.amazonCartUrl(input.asin) : web.amazonSearchUrl(input.query);
      push({ type: "open_url", url });
      return {
        clientActions,
        result: {
          opened: url,
          note: input.asin
            ? "Added to the user's Amazon cart — tell them it's in the cart and they can check out."
            : "Opened Amazon search. Nova never buys anything on its own — say the results are up and they can pick one.",
        },
      };
    }

    case "open_website": {
      push({ type: "open_url", url: input.url });
      return { clientActions, result: { opened: input.url } };
    }

    default:
      return { clientActions, result: { error: `Unknown tool: ${name}` } };
  }
}

export function capabilityContext() {
  const contacts = contactDirectory();
  return [
    `Gmail: ${google.isConnected() ? "connected — you can really send, read and clear mail" : google.isConfigured() ? "not connected yet — email falls back to opening a pre-filled compose window" : "not set up — email falls back to opening a pre-filled compose window"}.`,
    `Spotify: ${spotify.isConnected() ? "connected — you can start playback directly" : "not connected — music falls back to opening Spotify to the search"}.`,
    `Texting: ${canSendDirectly ? "this machine is a Mac, so iMessage can be sent for real" : "not a Mac, so texts open in the user's messaging app pre-filled"}.`,
    contacts.length
      ? `Address book: ${contacts.map((c) => c.name).join(", ")}.`
      : "Address book: empty — ask for an address or number if the user names someone you don't have.",
    config.ownerName ? `The user's name is ${config.ownerName}.` : null,
  ].filter(Boolean).join("\n");
}
