#!/usr/bin/env node
// One-time helper: turns a Google OAuth client into a refresh token Nova can
// use forever. Run it on your own machine (it opens a browser), then paste the
// printed line into .env.
//
// Before running, in console.cloud.google.com:
//   1. Create a project → enable the "Google Docs API".
//   2. OAuth consent screen → External → add your own email as a test user.
//   3. Credentials → Create OAuth client ID → Desktop app (or Web app with the
//      redirect URI below) → copy the client ID and secret into .env.
import "dotenv/config";
import http from "node:http";

const PORT = Number(process.env.GOOGLE_AUTH_PORT || 5858);
const REDIRECT_URI = `http://localhost:${PORT}/oauth2callback`;
const SCOPE = "https://www.googleapis.com/auth/documents";

const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } = process.env;
if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
  console.error("Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env first.");
  process.exit(1);
}

const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
authUrl.searchParams.set("client_id", GOOGLE_CLIENT_ID);
authUrl.searchParams.set("redirect_uri", REDIRECT_URI);
authUrl.searchParams.set("response_type", "code");
authUrl.searchParams.set("scope", SCOPE);
// Without both of these Google returns an access token but no refresh token.
authUrl.searchParams.set("access_type", "offline");
authUrl.searchParams.set("prompt", "consent");

console.log(`\nMake sure ${REDIRECT_URI} is an authorized redirect URI on your OAuth client.`);
console.log(`\nOpen this URL and approve access:\n\n${authUrl}\n`);

async function exchange(code) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: GOOGLE_CLIENT_ID,
      client_secret: GOOGLE_CLIENT_SECRET,
      redirect_uri: REDIRECT_URI,
      grant_type: "authorization_code",
    }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error_description || JSON.stringify(json));
  return json;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname !== "/oauth2callback") {
    res.writeHead(404).end();
    return;
  }

  const error = url.searchParams.get("error");
  const code = url.searchParams.get("code");
  if (error || !code) {
    res.writeHead(400, { "content-type": "text/plain" }).end(`Authorization failed: ${error || "no code returned"}`);
    server.close();
    process.exit(1);
  }

  try {
    const tokens = await exchange(code);
    res.writeHead(200, { "content-type": "text/plain" }).end("Done — you can close this tab and go back to the terminal.");
    if (!tokens.refresh_token) {
      console.error("\nGoogle didn't return a refresh token. Revoke Nova's access at\nhttps://myaccount.google.com/permissions and run this again.");
      server.close();
      process.exit(1);
    }
    console.log(`\nAdd this to .env:\n\n  GOOGLE_REFRESH_TOKEN=${tokens.refresh_token}\n`);
  } catch (err) {
    res.writeHead(500, { "content-type": "text/plain" }).end(`Token exchange failed: ${err.message}`);
    console.error(`\nToken exchange failed: ${err.message}`);
    server.close();
    process.exit(1);
  }
  server.close();
});

server.listen(PORT, () => console.log(`Waiting for the redirect on port ${PORT}...`));
