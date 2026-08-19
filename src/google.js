// Thin wrapper around the Google APIs Nova is allowed to touch: Docs, Slides,
// and Gmail. Auth is a single OAuth2 refresh token for whichever Google
// account you want Nova to act as (set up once via scripts/get-google-refresh-token.mjs).
import { google } from "googleapis";

const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN } = process.env;

let oauth2Client;

function getAuth() {
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_REFRESH_TOKEN) {
    throw new Error(
      "Google isn't connected. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REFRESH_TOKEN " +
        "in .env — see README.md, or run `node scripts/get-google-refresh-token.mjs`."
    );
  }
  if (!oauth2Client) {
    oauth2Client = new google.auth.OAuth2(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET);
    oauth2Client.setCredentials({ refresh_token: GOOGLE_REFRESH_TOKEN });
  }
  return oauth2Client;
}

export async function createDoc(title, content) {
  const auth = getAuth();
  const docs = google.docs({ version: "v1", auth });
  const { data } = await docs.documents.create({ requestBody: { title } });

  if (content) {
    await docs.documents.batchUpdate({
      documentId: data.documentId,
      requestBody: {
        requests: [{ insertText: { location: { index: 1 }, text: content } }],
      },
    });
  }

  return { id: data.documentId, url: `https://docs.google.com/document/d/${data.documentId}/edit` };
}

export async function createSlides(title, slideTexts = []) {
  const auth = getAuth();
  const slides = google.slides({ version: "v1", auth });
  const { data } = await slides.presentations.create({ requestBody: { title } });
  const presentationId = data.presentationId;

  const requests = slideTexts.flatMap((text, i) => {
    const slideId = `nova_slide_${i}`;
    const bodyId = `nova_body_${i}`;
    return [
      {
        createSlide: {
          objectId: slideId,
          slideLayoutReference: { predefinedLayout: "TITLE_AND_BODY" },
          placeholderIdMappings: [{ layoutPlaceholder: { type: "BODY", index: 0 }, objectId: bodyId }],
        },
      },
      { insertText: { objectId: bodyId, text } },
    ];
  });

  if (requests.length) {
    await slides.presentations.batchUpdate({ presentationId, requestBody: { requests } });
  }

  return { id: presentationId, url: `https://docs.google.com/presentation/d/${presentationId}/edit` };
}

export async function sendEmail(to, subject, body) {
  const auth = getAuth();
  const gmail = google.gmail({ version: "v1", auth });
  const message = [`To: ${to}`, `Subject: ${subject}`, "Content-Type: text/plain; charset=utf-8", "", body].join(
    "\n"
  );
  const raw = Buffer.from(message).toString("base64url");
  await gmail.users.messages.send({ userId: "me", requestBody: { raw } });
}

export async function checkRecentEmail(max = 5) {
  const auth = getAuth();
  const gmail = google.gmail({ version: "v1", auth });
  const { data } = await gmail.users.messages.list({ userId: "me", labelIds: ["INBOX", "UNREAD"], maxResults: max });
  const messages = data.messages || [];

  return Promise.all(
    messages.map(async (m) => {
      const { data: msg } = await gmail.users.messages.get({
        userId: "me",
        id: m.id,
        format: "metadata",
        metadataHeaders: ["From", "Subject"],
      });
      const headers = Object.fromEntries((msg.payload?.headers || []).map((h) => [h.name, h.value]));
      return { from: headers.From || "unknown sender", subject: headers.Subject || "(no subject)" };
    })
  );
}
