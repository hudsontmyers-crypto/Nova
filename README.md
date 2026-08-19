# Nova

Your own AI assistant, running on your own computer. Ask it questions, have it
look things up on the web, and tell it to write emails — you approve each one
before it sends.

It runs entirely free: the model can be Google Gemini's free tier, Groq's free
tier, or a model running locally on your machine with zero accounts involved.
Email goes out through your normal mail account over SMTP, which costs nothing.

```
┌──────────────────────────────────────────────┐
│ ✦ Nova      [Gemini · free]  [you@gmail.com] │
├──────────────────────────────────────────────┤
│  You                                         │
│  email alex@example.com that I'll be late    │
│                                              │
│  Nova                                        │
│  Drafted below — nothing sent until you say. │
│  ┌────────────────────────────────────────┐  │
│  │ Email ready to send   needs approval   │  │
│  │ To: alex@example.com                   │  │
│  │ [ Running ~10 min late              ]  │  │
│  │ [ Hi Alex, running about 10 minutes ]  │  │
│  │ ( Send email )  ( Discard )            │  │
│  └────────────────────────────────────────┘  │
└──────────────────────────────────────────────┘
```

## Setting it up

You need [Node.js](https://nodejs.org) (click the big LTS button, install it,
done). Then, in this folder:

```bash
npm install
npm run setup
```

`npm run setup` asks you three or four questions and writes your settings for
you. Then start it:

```bash
npm start
```

Open **http://localhost:4321** in your browser. That's Nova.

On Mac you can skip the terminal entirely after the first install — double-click
**start-nova.command**. On Windows, double-click **start-nova.bat**. Both start
the server and open your browser for you.

### Picking a brain (all three are free)

The setup script asks which one you want. Any of them works:

| Option | What it costs | What you need | Good for |
| --- | --- | --- | --- |
| **Google Gemini** | Free tier | A free key from [aistudio.google.com](https://aistudio.google.com/apikey) | Easiest, and the smartest of the free options |
| **Groq** | Free tier | A free key from [console.groq.com](https://console.groq.com/keys) | Very fast replies |
| **Ollama** | Free forever | [Install Ollama](https://ollama.com), then `ollama pull` the model setup names | Total privacy, no account or signup at all, works offline |

Free tiers have rate limits (a few requests a minute). If you hit one, Nova
tells you to wait a moment. Ollama has no limits at all, but replies are only as
fast as your computer and smaller models are less sharp.

**Note on accounts:** Gemini and Groq both require you to be 18+ to sign up for
an API key. Ollama has no account and no signup — you download it and it runs,
so it's the option to use if you can't (or would rather not) register for a
cloud service. Setup asks how much memory your computer has and picks a model
that fits: `llama3.1:8b` for 16 GB or more, `llama3.2:3b` for 8 GB.

You can switch any time by editing `.env` — set `NOVA_PROVIDER` to `gemini`,
`groq`, or `ollama`.

### Connecting your email

Mail providers won't accept your normal password from an app. You need an **app
password**, which is a separate password just for Nova:

- **Gmail** — turn on 2-Step Verification first, then create one at
  [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords).
  It looks like `abcd efgh ijkl mnop`.
- **Outlook / Yahoo / iCloud** — same idea, in each provider's account security
  settings.

`npm run setup` asks for your address and that password, and fills in the right
mail-server settings for you. You can also skip email during setup and add it to
`.env` later.

The status bar at the top of the app shows a green pill with your address once
it's connected. If the password is wrong, hovering the pill tells you why.

## How it works

```
your browser  ──►  Nova server (your computer)  ──►  free model API (or Ollama, local)
                          │
                          └──►  your mail provider's SMTP  ──►  the recipient
```

The server only listens on `127.0.0.1`, so nothing outside your computer can
reach it. Your mail password stays in `.env` on your own disk and is only ever
sent to your own mail provider.

Nova has three abilities beyond talking, and the app tells you whenever it uses
one:

- **`send_email`** — writes an email and shows it to you. **It cannot send
  anything on its own.** The draft appears with the subject and body in editable
  boxes; change whatever you like, then press Send. Press Discard and it's gone.
- **`web_search`** — looks things up through DuckDuckGo and Wikipedia (both free
  and keyless) so it can answer questions about things it wouldn't otherwise
  know.
- **`get_datetime`** — checks today's date before doing any date maths.

If you'd rather it just sent email without asking, set `NOVA_AUTO_SEND=true` in
`.env`. The approval step exists for a reason, though — AI models do
occasionally get a recipient or a fact wrong, and email can't be unsent.

## Things to try

- "Explain the Pythagorean theorem like I'm 12."
- "Email coach@example.com that I can't make practice Thursday, keep it short."
- "What's a good first step for starting a lawn-care business?"
- "Look up when the next solar eclipse is."
- "Draft a thank-you email to grandma@example.com for the birthday money."

Nova remembers the conversation while the app is open, so you can say "make that
shorter" or "change the subject line" and it knows what you mean. **New chat**
clears it.

## Configuration reference

Everything lives in `.env` (see `.env.example` for a commented copy):

| Setting | Default | What it does |
| --- | --- | --- |
| `NOVA_PROVIDER` | auto-detected | `gemini`, `groq`, `ollama`, `anthropic`, or `openai` |
| `NOVA_MODEL` | provider's default | Override the model name |
| `GEMINI_API_KEY` / `GROQ_API_KEY` | — | Your free API key |
| `SMTP_USER` / `SMTP_PASS` | — | Your email address and app password |
| `SMTP_HOST` / `SMTP_PORT` | Gmail's | Only needed for non-Gmail accounts |
| `SMTP_FROM` | same as `SMTP_USER` | The "From" name shown to recipients |
| `NOVA_AUTO_SEND` | `false` | `true` skips the approval button |
| `NOVA_DESK_PORT` | `4321` | Port the app runs on |

Leave `NOVA_PROVIDER` blank and Nova picks whichever provider you have a key
for, falling back to Ollama.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| "No model configured" | Add a key to `.env`, or set `NOVA_PROVIDER=ollama` |
| "Ollama isn't running" | Start the Ollama app, and run `ollama pull <model>` once (the status pill names the model) |
| "Email not set up" | Add `SMTP_USER` and `SMTP_PASS` to `.env` |
| "SMTP login failed" | You almost certainly used your normal password — you need an app password |
| "rate limit hit" | Free-tier limit. Wait a minute, or switch providers |
| Model ignores the email request | Small local models are worse at tool use. Say it plainly ("email alex@example.com about X"), or move up to `llama3.1:8b` |

## Project layout

```
desk/
  server.js        the local web server and its API
  agent.js         the loop: ask model → run tools → ask again → answer
  setup.js         the "npm run setup" question-and-answer wizard
  providers/       one adapter per model service (gemini, openai-compatible, anthropic)
  tools/           email drafting/sending, web search, clock
  public/          the chat interface
src/               the older iPad voice backend (see below)
```

To give Nova a new ability, add a schema to `TOOLS` in `desk/tools/index.js` and
a case to `runTool` beside it. Every provider picks it up automatically.

---

## Also in this repo: the iPad voice backend

The original version of Nova was a backend for an iOS Shortcut — say
"Hey Siri, Nova" on an iPad and it decides what you meant (web search, play
music, shop Amazon, send a text) and hands an instruction back to the Shortcut.
It's unchanged and still works:

```bash
npm run voice-backend
```

It needs `ANTHROPIC_API_KEY` and `NOVA_API_KEY` in `.env`, and it's meant to be
deployed somewhere always-on (Render, Railway, Fly.io) so your iPad can reach it.

**Why it's split in two:** iOS doesn't let a background app silently control
other apps — there's no such API, by design. So the backend decides *what* to
do, and an iOS Shortcut you build once carries it out locally on the device
using Shortcuts' own native actions. That's the only way iMessage can actually
be sent on your behalf. "Shop on Amazon" opens Amazon with your search
pre-filled, ready for you to tap Buy; Nova never touches your Amazon account.

### Building the Shortcut

Open **Shortcuts** → **+** → name it **Nova** (the name becomes the Siri
phrase). Add, in order:

1. **Dictate Text** — Stop Listening: "After Pause".
2. **Get Contents of URL** — `https://YOUR-DEPLOY-URL/api/command`, Method
   `POST`, headers `x-nova-key: <your NOVA_API_KEY>` and
   `Content-Type: application/json`, JSON body with one field `text` set to the
   **Dictated Text** variable.
3. **Get Dictionary from Input**.
4. **Speak Text** — the `speak` key. Every response has one.
5. **If** `type` **is** `open_url` → **Open URLs** with the `url` key.
6. **Otherwise If** `type` **is** `play_music` → **Search Music** with `query`,
   then **Play Music**.
7. **Otherwise If** `type` **is** `send_text` → **Send Message** to
   `contact_name` with `message`.
8. **End If**

Then confirm **Use with Siri** is on. "Hey Siri, Nova" runs it.

> iOS reserves the wake word "Hey Siri" itself — a bare "Hey Nova" isn't
> possible for third-party automations. "Hey Siri, Nova" is the closest
> equivalent.

### API contract

`POST /api/command` (header `x-nova-key`, body `{"text": "..."}`) returns one of:

```jsonc
{ "type": "open_url",   "speak": "...", "url": "..." }
{ "type": "play_music", "speak": "...", "query": "...", "service": "apple_music" | "spotify" }
{ "type": "send_text",  "speak": "...", "contact_name": "...", "message": "..." }
{ "type": "clarify",    "speak": "..." }
```

To add a capability, extend the `execute_action` tool in `src/actions.js`,
handle it in `toShortcutResponse`, and add one more **Otherwise If** branch to
the Shortcut.
