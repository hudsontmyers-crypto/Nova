# Nova

Say **"hey Claude"** and a little Claude pops up in the corner of your screen:
*"Hey! What's up?"* Tell it what you need — make a deck, email it to your
teacher, text someone, look something up, play a song, find something on
Amazon, dig out your inbox — and it goes and does it.

Two ways to run it:

- **Desktop overlay** (`npm run desktop`) — the always-listening figure in the
  corner. This is the main event.
- **iPad / iPhone** — a Siri Shortcut that talks to the same server. See
  [Nova on your iPad](#nova-on-your-ipad) at the bottom.

## Quick start

Needs [Node.js](https://nodejs.org) 18+, Google Chrome, and an
[Anthropic API key](https://console.anthropic.com/).

```bash
npm install
cp .env.example .env        # put your ANTHROPIC_API_KEY in it
npm run desktop
```

Chrome opens a small window in the bottom-right corner of your screen. Click
**Allow** when it asks for the microphone — that's what the wake word listens
through. Then say **"hey Claude"**.

Nothing else is required. Gmail, Spotify and contacts are optional upgrades
that make Nova do things *silently* instead of *opening the right page with
everything filled in* — see [Connections](#connections).

## Talking to it

Say the wake word on its own and Nova greets you and waits:

> **You:** hey Claude
> **Nova:** Hey! What's up?
> **You:** make a slide deck on the water cycle for my science class
> **Nova:** Made you a six-slide deck on the water cycle — it's downloading now.

Or say it all in one breath and Nova skips the pleasantries:

> **You:** hey Claude, make a deck on the water cycle and email it to Ms. Rivera
> **Nova:** Deck's built and sent to Ms. Rivera.

Things it handles:

| Say | What happens |
| --- | --- |
| "make a slide on photosynthesis" | Builds a real `.pptx` and downloads it |
| "…and email it to my teacher" | Sends it from your Gmail, deck attached |
| "email coach that I'll miss practice" | Writes the email and sends it |
| "text Mom I'm on my way" | Real iMessage on a Mac; elsewhere opens your messaging app with it typed out |
| "clear out my promotions" | Counts what matches, tells you, waits for a yes, then archives |
| "what's in my inbox?" | Reads your unread mail back to you |
| "play Bohemian Rhapsody on Spotify" | Starts it on whatever device Spotify is on |
| "look up when the Roman empire fell" | Opens the results and says the short answer |
| "find me wireless earbuds on Amazon" | Opens Amazon with the search run |

After it answers it keeps listening for about nine seconds, so you can follow
up — "actually make it eight slides" — without saying the wake word again.

Other ways in: **click the figure** to talk without the wake word, **type** in
the box if you'd rather not speak, **space** wakes it, **esc** puts it back to
sleep.

## What it will and won't do on its own

Nova is built to act, not to ask permission for everything. Two exceptions,
on purpose:

- **It never completes a purchase.** "Buy this on Amazon" gets you the product
  page, or the item in your cart. You tap the buy button. Nova has no access to
  your Amazon account or your card.
- **It asks before deleting email.** Bulk clearing always runs as a preview
  first — "that's 214 promotional emails, want me to archive them?" — and only
  acts once you say yes. Archiving is the default because it's reversible;
  trashing only happens if you ask for it by name.

It also won't invent an address or a phone number. If it doesn't know who
"Ms. Rivera" is, it asks.

## Connections

Open the gear icon in the panel to connect these. Each one is optional and
Nova degrades gracefully without it.

| | Not connected | Connected |
| --- | --- | --- |
| **Gmail** | Opens a pre-filled Gmail compose window; you press send | Sends, reads and clears mail directly |
| **Spotify** | Opens Spotify to the search; you press play | Starts playback on your active device (needs Premium) |
| **iMessage** | Opens your messaging app with the text ready | Sends for real — automatic on macOS, no setup |

### Gmail

1. [console.cloud.google.com](https://console.cloud.google.com) → new project.
2. **APIs & Services → Library** → enable **Gmail API**.
3. **Credentials → Create credentials → OAuth client ID** → type **Web application**.
4. Under *Authorized redirect URIs* add exactly:
   `http://localhost:3000/oauth/google/callback`
5. Copy the client ID and secret into `.env` as `GOOGLE_CLIENT_ID` and
   `GOOGLE_CLIENT_SECRET`, then restart Nova and hit **Connect** in settings.

While your OAuth app is in "Testing" mode, add your own address under
**Audience → Test users** or Google will refuse the sign-in.

### Spotify

1. [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard) → **Create app**.
2. Redirect URI: `http://localhost:3000/oauth/spotify/callback`
3. Client ID and secret go in `.env` as `SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET`.

Starting playback is a Spotify **Premium** feature, and Spotify has to be open
somewhere (phone, desktop app, web player) for there to be a device to play on.
Without either, Nova opens the track instead.

### Contacts

So you can say "email my teacher" instead of spelling out an address. Copy
`contacts.example.json` to `contacts.json` in the project root:

```json
[
  { "name": "Mom", "email": "mom@example.com", "phone": "+15551234567" },
  { "name": "Ms. Rivera", "aka": ["my teacher"], "email": "srivera@school.example.org" }
]
```

On a Mac, Nova also searches your real Contacts app for anyone you text who
isn't in this file.

## The window

`npm run desktop` opens Chrome in app mode, sized and placed for you.

- **Other corner:** `NOVA_CORNER=bottom-left npm run desktop`, or flip it in
  settings.
- **Keep it above other windows:** browsers can't pin themselves on top, so use
  your OS — on macOS, right-click the app in Mission Control's window switcher
  or use a tool like Rectangle/Amethyst; on Windows, PowerToys' **Always on
  Top** (`Win+Ctrl+T`).
- **Just want a tab?** `npm start`, then open `http://localhost:3000`. Chrome
  or Edge only — the wake word runs on the browser's speech recognition, which
  Safari and Firefox don't provide.
- The window has to stay open for Nova to hear you. It's the whole app.

## How it's put together

```
src/
  server.js          Express: overlay, agent API, OAuth, file downloads
  agent.js           The Claude loop — tools, session memory, what to say back
  tools.js           The nine things Nova can do, and how each one is carried out
  connectors/        Gmail and Spotify: OAuth, token refresh, API calls
  skills/            Deck building, iMessage, contacts, link builders
public/              The overlay: the figure, the wake word, speech in and out
scripts/desktop.mjs  Starts the server and places the Chrome window
```

The split matters: the **server** does everything that needs credentials or a
filesystem (sending mail, building `.pptx`, hitting Spotify), and the **browser**
does everything that needs to be in front of you (hearing you, talking back,
opening tabs, saving files). The agent returns both a sentence to say and a
list of actions for the page to carry out.

Adding a capability is one entry in `TOOLS` and one `case` in `runTool` in
`src/tools.js`. The prompt and the UI pick it up from there — give it a label
in `STEP_LABELS` in `public/overlay.js` if you want it narrated.

## Privacy

Your OAuth tokens, generated decks and contacts live in `.nova/` and
`contacts.json` on your own machine, both gitignored. Speech is transcribed by
your browser and only the resulting text goes anywhere. That text, and whatever
the tools return, go to Anthropic's API to decide what to do — nothing else is
uploaded. The server binds to localhost, so nothing outside your machine can
talk to it.

## Nova on your iPad

iOS won't let a background app drive other apps, so the iPad version is a Siri
Shortcut that calls this same server and carries out what it returns using
Shortcuts' native actions. Set `NOVA_API_KEY` in `.env` to a long random string
(this turns the endpoint on), deploy the server somewhere always-on
([Render](https://render.com), [Railway](https://railway.app), [Fly.io](https://fly.io) — all work
with `npm start` and those env vars), then build the Shortcut:

1. **Dictate Text** — Stop Listening: After Pause.
2. **Get Contents of URL** — `POST https://YOUR-URL/api/command`, headers
   `x-nova-key: <your NOVA_API_KEY>` and `Content-Type: application/json`,
   JSON body `text` = the Dictated Text.
3. **Get Dictionary from Input**.
4. **Speak Text** — the `speak` value.
5. **If** `type` is `open_url` → **Open URLs** with `url`.
6. **Otherwise If** `type` is `play_music` → **Search Music** with `query`, then **Play Music**.
7. **Otherwise If** `type` is `send_text` → **Send Message** to `contact_name` with `message`.

Name the shortcut **Nova** and say "Hey Siri, Nova". (iOS reserves "Hey Siri"
itself; a bare custom wake word isn't available to third-party apps — which is
exactly why the desktop version exists.)

`POST /api/command` returns one of:

```jsonc
{ "type": "open_url",   "speak": "...", "url": "..." }
{ "type": "play_music", "speak": "...", "query": "...", "service": "apple_music" | "spotify" }
{ "type": "send_text",  "speak": "...", "contact_name": "...", "message": "..." }
{ "type": "clarify",    "speak": "..." }
```
