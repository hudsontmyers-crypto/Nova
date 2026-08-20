# Nova

A "Hey Nova" voice superagent for your iPad. Say a Siri phrase, Nova figures out
what you meant, and your iPad carries it out: web search, play music, shop on
Amazon, text a friend, or write up everything you have due tomorrow.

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

## Homework: "What's due tomorrow?"

Nova can check **ManageBac** and **Blackbaud**, pull everything due tomorrow,
and write it into a **Google Doc**. Ask by voice ("Hey Siri, Nova" → *"what's
due tomorrow?"*), hit the endpoint on a schedule, or run it from a terminal.

### Step 1 — get your two calendar feed URLs

Both platforms publish a personal feed of *your* deadlines. This is the route
that works without asking your school for anything.

- **ManageBac** — click **Calendar** in the left menu, then **Subscribe to
  calendar** (scroll down if you don't see it) and copy the URL.
- **Blackbaud** — in your student portal's calendar or assignment view, use the
  subscribe / iCal / "add to calendar" option and copy the URL.

Paste both into `.env` as `MANAGEBAC_ICAL_URL` and `BLACKBAUD_ICAL_URL`
(swap a leading `webcal://` for `https://`). Anyone holding those URLs can read
your deadlines, so keep them out of screenshots and commits — `.env` is
already gitignored.

> Heads up on the ManageBac feed: it covers roughly one month back and three
> months forward, which is plenty for "tomorrow" but not for next semester.

### Step 2 — let Nova write to Google Docs

At [console.cloud.google.com](https://console.cloud.google.com): create a
project → enable the **Google Docs API** → OAuth consent screen (External, add
your own email as a test user) → **Credentials → Create OAuth client ID →
Desktop app**. Put the client ID and secret in `.env`, then:

```bash
npm run google-auth
```

Open the URL it prints, approve, and paste the resulting
`GOOGLE_REFRESH_TOKEN` into `.env`.

By default each run creates a new doc. Set `GOOGLE_DOC_ID` to a document ID and
Nova appends to that one instead — one bookmarkable doc that grows a dated
section every day.

### Step 3 — run it

```bash
npm run due-tomorrow                       # check both, write the doc
npm run due-tomorrow -- --dry-run          # check both, print only
npm run due-tomorrow -- --date 2026-09-02  # check one specific day
```

```
Due Friday, August 21, 2026  (America/Boise)

• Chapter 7 problem set — DP Physics HL  [ManageBac]
• Essay outline — English A Lang & Lit (due 11:59 PM)  [ManageBac]
```

To have it waiting for you every morning, POST to the endpoint on a schedule
(cron, a Render cron job, or an iOS Automation):

```bash
curl -X POST https://YOUR-DEPLOY-URL/api/due-tomorrow -H "x-nova-key: $NOVA_API_KEY"
```

Set `NOVA_TIMEZONE` to your timezone. A server running in UTC otherwise rolls
over to "tomorrow" in the middle of your evening and writes down the wrong day.

If only one platform is configured — or one is down — Nova still writes the
other one's assignments and notes what it couldn't reach, rather than failing
the whole digest.

### If your school gives you real API access

Both platforms have proper REST APIs, and Nova will use them instead of the
feeds if you fill in the keys. Be aware of what they cost you: a ManageBac
Public API token is minted by an admin under *Settings → Develop → API Manager*
and acts as a master key to school-wide data, and Blackbaud's SKY API needs a
developer subscription key plus an OAuth app your school's Blackbaud
administrator approves. Schools don't usually hand either to a student. See
`.env.example` for the variables; the exact ManageBac assignments path differs
slightly between deployments, so `MANAGEBAC_API_PATH` is overridable — check
your school's in-product Reference Docs tab.

## API contract

`POST /api/command` (header `x-nova-key: <NOVA_API_KEY>`, JSON body `{"text": "..."}`)

Returns one of:

```jsonc
{ "type": "open_url",   "speak": "...", "url": "..." }
{ "type": "play_music", "speak": "...", "query": "...", "service": "apple_music" | "spotify" }
{ "type": "send_text",  "speak": "...", "contact_name": "...", "message": "..." }
{ "type": "clarify",    "speak": "..." }
```

Asking about homework returns an `open_url` pointing at the Google Doc, so the
Shortcut needs no extra branch for it — step 5's "Open URLs" action already
handles it.

`POST /api/due-tomorrow` (same `x-nova-key` header, no body) runs the homework
digest on its own and returns the parsed list plus `doc_url`.

## Extending Nova

To add a new capability, add an enum value + fields to the `execute_action`
tool in `src/actions.js`, handle it in `toShortcutResponse`, and add one more
**Otherwise If** branch to the Shortcut.
