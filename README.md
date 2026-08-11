# Nova

A "Hey Nova" voice superagent for your iPad. Say a Siri phrase, Nova figures out
what you meant, and your iPad carries it out: web search, play music, shop on
Amazon, or text a friend.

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

---

## Trading research agent

`src/trading/` is a separate feature: an autonomous trading **research and
decision** CLI. It runs a disciplined research process — market environment,
candidate discovery, fundamentals, technicals, catalysts, sentiment, a bull
case, an adversarial bear case, a confidence score, and risk/reward — and
outputs either a structured trade proposal or `NO TRADE`. It does not place
orders; there is no broker integration.

**Not investment advice.** This is a research tool, and a disciplined `NO
TRADE` is treated as a successful outcome, not a failure.

### Architecture

The design mirrors the agent's own **TRADE EXECUTION SEPARATION** rule: the
LLM never touches money math.

- **Deterministic data + math** (no LLM, unit tested in `test/`):
  - `dataProviders/stooq.js` — free end-of-day OHLCV history (no API key).
  - `dataProviders/secEdgar.js` — fundamentals straight from SEC EDGAR's
    XBRL company-facts API (official filings — no API key, but requires
    `SEC_USER_AGENT`).
  - `dataProviders/news.js` — optional recent-news/catalysts via Finnhub
    (`FINNHUB_API_KEY`); without a key this is simply reported unavailable,
    never faked.
  - `indicators.js` — SMA/EMA/RSI/MACD/ATR/Bollinger, volume, support/
    resistance, trend structure.
  - `marketEnvironment.js` / `scanner.js` — SPY/QQQ regime facts and a
    momentum/volume pre-screen of a watchlist before spending an LLM call.
  - `riskManager.js` — position sizing from your configured account risk,
    market-hours check, duplicate-position check, daily-loss circuit
    breaker. This is the layer that has final say on whether a proposal is
    "execution ready" — the model's output can never bypass it.
  - `journal.js` — trade journal with MFE/MAE computed from real price
    history for continuous-learning review.
- **LLM synthesis** (`researchAgent.js`, `systemPrompt.js`): Claude receives
  the exact operating prompt for this agent and the real dossier assembled
  above, and must call a tool to return a decision (`BUY` / `SELL` /
  `SHORT` / `COVER` / `NO TRADE`), proposed entry/stop/target, a confidence
  score, and the full structured report — it proposes, the risk layer
  decides whether it's actionable.

### Setup

In `.env` (see `.env.example`): `ANTHROPIC_API_KEY` (reused from Nova
above), `ACCOUNT_SIZE`, `MAX_RISK_PCT_PER_TRADE`, `MAX_POSITION_PCT`,
`MAX_DAILY_LOSS_PCT`, `SEC_USER_AGENT` (required for fundamentals), and
optionally `FINNHUB_API_KEY` for news.

```bash
npm install
npm test   # runs the indicator/risk-manager unit tests
```

### Usage

```bash
# Deep-dive a specific ticker
npm run trade -- analyze AAPL

# Scan a watchlist, rank by momentum/volume, deep-dive the top candidates
npm run trade -- scan --watchlist AAPL,MSFT,NVDA,AMD --top 3

# Trade journal (continuous learning)
npm run trade -- journal list
npm run trade -- journal open 1 --entry-date 2026-08-11 --price 190.50
npm run trade -- journal close 1 --exit-date 2026-09-01 --price 205 --thesis-correct true
npm run trade -- journal review
```

Each cycle prints the full report and saves it to `reports/`. `BUY`/`SHORT`
decisions are recorded in `data/trade-journal.json` as `proposed`; mark one
`open` only once you've actually taken the trade, and `close` it to record
the outcome and let `journal review` surface patterns over many trades.

### Known limitations

- Price data is end-of-day (Stooq), not real-time — every report labels it
  as such.
- No live news/web search inside a research cycle unless `FINNHUB_API_KEY`
  is set; without it, catalyst/sentiment analysis is explicitly flagged as
  data-limited rather than guessed.
- `SEC_USER_AGENT` fundamentals only cover US filers with XBRL data (SEC
  EDGAR) — no forward estimates, analyst ratings, or options data.
- Market-hours check has no holiday calendar.
