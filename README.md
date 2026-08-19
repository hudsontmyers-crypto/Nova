# Nova

A "Hey Nova" voice superagent for your iPad. Say a Siri phrase, Nova figures out
what you meant, and carries it out: web search, play music, shop on Amazon,
text a friend, create a Google Doc or Slides deck, or send/check email.

## Why it works this way

iOS doesn't let a background app silently control other apps (Amazon, Messages,
Music) — there's no such API, by design. So Nova is split in two pieces:

1. **This backend** (deployed once, runs in the cloud) — receives your spoken
   request as text, uses Claude to decide what you meant, and returns a small
   JSON instruction.
2. **An iOS Shortcut** you build once in the Shortcuts app — captures your
   voice via Siri, sends the text to this backend, and carries out whatever
   comes back using Shortcuts' own native actions (open a URL, play music,
   send a message). All of that runs locally on your iPad, which is the only
   way iMessage can actually be sent on your behalf.

Texting uses Shortcuts' built-in "Send Message" action (real iMessage/SMS, run
locally on your device) — not a third-party SMS service. "Shop on Amazon"
opens Amazon with your search pre-filled, ready for you to tap Buy; Nova
never touches your Amazon account or payment info.

Google Docs, Slides, and Gmail are different: there's a real API for those, so
the backend performs them directly using an OAuth-connected Google account —
no Shortcut step needed. That Google account is independent of whatever
account you use for anything else; pick whichever one you want Nova reading
and sending mail as.

## 1. Deploy the backend

Requires Node.js 18+ and an [Anthropic API key](https://console.anthropic.com/).

```bash
npm install
cp .env.example .env
```

Edit `.env`:
- `ANTHROPIC_API_KEY` — your Anthropic API key.
- `NOVA_API_KEY` — a random shared secret only your Shortcut will know. Generate one:
  ```bash
  node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
  ```

Run it locally to test:

```bash
npm start
```

For real use, deploy it somewhere always-on and HTTPS-reachable (your iPad
needs to hit this over the internet). Any of these work with zero code
changes — just set the same two environment variables in their dashboard:

- **[Render](https://render.com)** — New Web Service → connect this repo → Build command `npm install`, Start command `npm start`.
- **[Railway](https://railway.app)** — New Project → Deploy from repo → set env vars → it auto-detects `npm start`.
- **[Fly.io](https://fly.io)** — `fly launch`, then `fly secrets set ANTHROPIC_API_KEY=... NOVA_API_KEY=...`.

Once deployed, note your public URL, e.g. `https://nova-yourname.onrender.com`.

Sanity check:

```bash
curl https://YOUR-DEPLOY-URL/health
# {"ok":true}
```

## 2. Build the "Nova" Shortcut on your iPad

Open the **Shortcuts** app → tap **+** to create a new shortcut → name it **Nova**
(the name becomes the Siri phrase: "Hey Siri, Nova"). Add these actions in order:

1. **Dictate Text** — Language: your language, Stop Listening: "After Pause".
   (This captures what you say after invoking the Shortcut. Alternatively use
   **Ask for Input** if you'd rather type it during testing.)
2. **Get Contents of URL**
   - URL: `https://YOUR-DEPLOY-URL/api/command`
   - Method: `POST`
   - Headers: add `x-nova-key` → your `NOVA_API_KEY` value, and `Content-Type` → `application/json`
   - Request Body: JSON, with one field: `text` → set its value to the **Dictated Text** variable from step 1.
3. **Get Dictionary from Input** (turns the response into a usable dictionary; input = Contents of URL from step 2).
4. **Speak Text** — Text: **Get Dictionary Value** for key `speak` (from step 3). This gives Nova a spoken voice for every response.
5. **If** — Condition: **Get Dictionary Value** for key `type` (from step 3) **is** `open_url`
   - **Open URLs** — URLs: **Get Dictionary Value** for key `url`
6. **Otherwise If** — `type` **is** `play_music`
   - **Search Music** — Search: **Get Dictionary Value** for key `query`
   - **Play Music** (plays the result of Search Music). If you chose Spotify, swap these two for the Spotify app's own "Play" Shortcuts actions, gated behind checking `service` equals `spotify`.
7. **Otherwise If** — `type` **is** `send_text`
   - **Send Message** — Recipients: tap the field → **Select Variable** → **Get Dictionary Value** for key `contact_name`; Message: **Get Dictionary Value** for key `message`
8. **End If**

That's it — everything else (`clarify` responses) is already handled by the
**Speak Text** action in step 4 running for every response.

### Enable the Siri phrase

In the Shortcut's settings (the "..." menu while editing), confirm **Use with
Siri** is on. Saying **"Hey Siri, Nova"** will now run it — Siri will listen,
Nova will figure out what you meant, say it back to you, and do it.

> iOS reserves the wake word "Hey Siri" itself — a fully custom wake word like
> a bare "Hey Nova" isn't possible for third-party automations. "Hey Siri,
> Nova" is the closest real equivalent and is what the Shortcut name gives you.

## 3. Connecting Google (Docs, Slides, Gmail)

Optional. Without this, Nova still works for web search, music, Amazon, and
texting — it'll just apologize if you ask it to touch Docs/Slides/email.

1. In the [Google Cloud Console](https://console.cloud.google.com/), create a
   project (or reuse one) and enable three APIs: **Google Docs API**,
   **Google Slides API**, and **Gmail API**.
2. Configure the **OAuth consent screen** (External is fine; it can stay in
   "Testing" mode). Add the Google account you want Nova to act as under
   **Test users** — this can be any Gmail account, separate from any other
   Google account you use elsewhere.
3. Create an **OAuth client ID** (Application type: **Web application**), and
   add `http://localhost:3939/oauth2callback` as an authorized redirect URI.
4. Copy the client ID and secret into `.env` as `GOOGLE_CLIENT_ID` and
   `GOOGLE_CLIENT_SECRET`.
5. Run the one-time setup script locally:
   ```bash
   node scripts/get-google-refresh-token.mjs
   ```
   Open the printed URL, sign in as the account from step 2, approve access,
   then copy the `GOOGLE_REFRESH_TOKEN=...` line it prints into `.env`.
6. Redeploy/restart the backend with the three new env vars set.

To let Nova email people by name ("email Mom..."), copy
`contacts.example.json` to `contacts.json` in the repo root and map names to
addresses. Saying a full email address out loud also works without any
contacts file.

## API contract

`POST /api/command` (header `x-nova-key: <NOVA_API_KEY>`, JSON body `{"text": "..."}`)

Returns one of:

```jsonc
{ "type": "open_url",   "speak": "...", "url": "..." }
{ "type": "play_music", "speak": "...", "query": "...", "service": "apple_music" | "spotify" }
{ "type": "send_text",  "speak": "...", "contact_name": "...", "message": "..." }
{ "type": "info",       "speak": "..." } // Google action already completed server-side
{ "type": "clarify",    "speak": "..." }
```

## 4. "Hey Claude" on your Mac (optional)

Want the same thing on your computer instead of (or alongside) your iPad? See
[`desktop/README.md`](desktop/README.md) — a menu-bar app that listens for
"Hey Claude", shows a little orb while it listens, and talks to this same
backend.

## Extending Nova

Two kinds of capability:

- **On-device actions** (web search, music, Amazon, texting) — things only
  the Shortcut can actually do. Add an enum value + fields to the
  `execute_action` tool in `src/actions.js`, handle it in
  `toShortcutResponse`, and add one more **Otherwise If** branch to the
  Shortcut.
- **Server-side actions** (Docs, Slides, Gmail, or any other API Nova's
  Google account can reach) — things the backend can just do itself. Add the
  enum value + fields the same way, then handle it in `runServerAction` in
  `src/googleActions.js` and add the action name to the `SERVER_ACTIONS` set.
  No Shortcut changes needed — the response's `speak` text is read aloud by
  the Shortcut's existing Speak Text step either way.
