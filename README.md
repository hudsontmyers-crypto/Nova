# Nova

A "Hey Nova" voice superagent for your iPad. Say a Siri phrase, Nova figures out
what you meant, and your iPad carries it out: web search, play music, shop on
Amazon, or text a friend.

## What should I eat?

A standalone, no-build web app that asks a few quick questions (how you're
getting food, how hungry you are, how long you can wait, what sounds good,
budget, and any dietary restrictions) and gives you one specific dish to make
or order, plus a one-line tip on how to actually pull it off — with runner-up
options if the first one's wrong.

It also doubles as a food diary. Every dish carries estimated calories and
protein/carb/fat, so you can log whatever you land on straight from its
result card, or add anything else — searched from the same dish list, or
typed in by hand — from the **Diary** tab. The diary shows the day's totals
against goals you set, grouped by meal, with a 7-day calorie trend chart,
a water tracker, and day-by-day history. Tap any logged entry to adjust its
serving or fix the numbers, or "Browse the full menu" from the Decide tab
to explore every dish directly and star favorites for quick re-logging.

It's a single static file with no dependencies: open `web/what-to-eat/index.html`
directly in a browser, or serve the `web/what-to-eat/` folder from any static
host. It doesn't call the Nova backend or use the Anthropic API — all the
picking and tracking logic runs client-side. When hosted as a Claude Artifact
with the `artifact` capability, the diary syncs through that; otherwise (or
as a fallback) it's saved to the browser's local storage only.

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

## API contract

`POST /api/command` (header `x-nova-key: <NOVA_API_KEY>`, JSON body `{"text": "..."}`)

Returns one of:

```jsonc
{ "type": "open_url",   "speak": "...", "url": "..." }
{ "type": "play_music", "speak": "...", "query": "...", "service": "apple_music" | "spotify" }
{ "type": "send_text",  "speak": "...", "contact_name": "...", "message": "..." }
{ "type": "clarify",    "speak": "..." }
```

## Extending Nova

To add a new capability, add an enum value + fields to the `execute_action`
tool in `src/actions.js`, handle it in `toShortcutResponse`, and add one more
**Otherwise If** branch to the Shortcut.
