import "dotenv/config";
import fs from "node:fs";
import path from "node:path";

export const ROOT = process.cwd();

// Everything Nova generates or remembers lives here: OAuth tokens, generated
// decks, attachments. Kept out of git (see .gitignore) because it holds creds.
export const DATA_DIR = process.env.NOVA_DATA_DIR || path.join(ROOT, ".nova");
export const FILES_DIR = path.join(DATA_DIR, "files");
fs.mkdirSync(FILES_DIR, { recursive: true });

const port = Number(process.env.PORT || 3000);

export const config = {
  port,
  host: process.env.NOVA_HOST || "127.0.0.1",
  // Where the browser can reach this server. OAuth redirect URIs are built
  // from it, so it must match what you registered with Google/Spotify.
  publicUrl: (process.env.NOVA_PUBLIC_URL || `http://localhost:${port}`).replace(/\/$/, ""),
  anthropicApiKey: process.env.ANTHROPIC_API_KEY,
  novaApiKey: process.env.NOVA_API_KEY,
  model: process.env.NOVA_MODEL || "claude-sonnet-5",
  wakeWord: process.env.NOVA_WAKE_WORD || "hey Claude",
  ownerName: process.env.NOVA_OWNER_NAME || "",
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID || "",
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
  },
  spotify: {
    clientId: process.env.SPOTIFY_CLIENT_ID || "",
    clientSecret: process.env.SPOTIFY_CLIENT_SECRET || "",
  },
};

export function redirectUri(provider) {
  return `${config.publicUrl}/oauth/${provider}/callback`;
}
