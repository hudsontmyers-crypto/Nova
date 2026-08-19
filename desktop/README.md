# Nova desktop ("Hey Claude")

A menu-bar app for your Mac: say **"Hey Claude"**, a little orb pops up while
it listens, and it carries out the same things the iOS Shortcut does — plus
whatever's connected server-side (Google Docs/Slides/Gmail) — by talking to
your existing Nova backend.

It's a second client for the same `/api/command` endpoint the iOS Shortcut
uses — the "brain" (Claude, via `src/actions.js`) doesn't change at all.
What changes is who carries out the *on-device* actions: on the iPad that's
the Shortcut; here, it's this app using macOS's own `open`, `say`, and
Music/Messages automation.

Everything runs locally except the actual request to your Nova backend and
Claude: wake-word detection and speech-to-text both happen on-device.

## How it works

1. **Porcupine** (Picovoice) listens continuously for the phrase "Hey Claude"
   — a small, efficient wake-word model, not full transcription, so it can
   run all the time without hammering your CPU or sending audio anywhere.
2. On wake, it shows the orb and records what you say next, stopping after a
   pause (or 8 seconds, whichever's first).
3. **whisper.cpp**, running locally, transcribes that recording to text.
4. The text is POSTed to your Nova backend, exactly like the iOS Shortcut
   does — same auth header, same JSON contract.
5. The response comes back and this app acts on it: opens a URL, plays
   music, sends an iMessage, or (for Docs/Slides/email) just speaks the
   confirmation, since the backend already did that part.

## Setup

### 1. Install the system dependencies

```bash
brew install whisper-cpp
```

Then download a model (the small English-only "base" model is a good
balance of speed/accuracy on a Mac):

```bash
mkdir -p ~/whisper-models && cd ~/whisper-models
curl -L -o ggml-base.en.bin \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin
```

Confirm the CLI works before wiring it up:

```bash
whisper-cli --help
```

(If `whisper-cli` isn't found, check `brew list whisper-cpp` for where it
installed the binary and use the full path in `.env`'s `WHISPER_CLI`.)

### 2. Get a "Hey Claude" wake word

1. Create a free account at [console.picovoice.ai](https://console.picovoice.ai/).
2. Copy your **AccessKey** from the console's home page.
3. Under **Porcupine → Create Wake Word**, type `Hey Claude`, choose
   platform **macOS**, and download the generated `.ppn` file.
4. Save that file somewhere permanent, e.g. `~/nova/Hey-Claude_en_mac.ppn`.

(Custom wake words on the free tier are for personal/development use — see
Picovoice's terms if you'd ever want to distribute this app to other people.)

### 3. Configure this app

```bash
cd desktop
npm install
cp .env.example .env
```

Edit `.env`:
- `NOVA_URL` / `NOVA_API_KEY` — same values as your deployed (or locally
  running) Nova backend.
- `PICOVOICE_ACCESS_KEY` — from step 2.
- `PICOVOICE_KEYWORD_PATH` — full path to the `.ppn` file from step 2.
- `WHISPER_MODEL_PATH` — full path to `ggml-base.en.bin` from step 1.
- `WHISPER_CLI` — leave as `whisper-cli` if it's on your PATH.

(Skip the `ELEVENLABS_*` lines in `.env.example` entirely — that's set up
through the app's UI instead, see below.)

### 4. Run it

```bash
npm start
```

The first launch will prompt for **Microphone** access — allow it. Playing
music or sending texts will also prompt for **Automation** access to Music
and Messages the first time each is used — allow those too (System Settings
→ Privacy & Security → Microphone / Automation if you need to fix a denial).

Say "Hey Claude, ..." — the orb should appear in the top-right of your
screen.

### 5. (Optional) Set up an ElevenLabs voice

A small dot icon appears in your menu bar, top-right of the screen. Click it
— a settings panel drops down. Paste your ElevenLabs API key in, optionally
change the voice ID (defaults to ElevenLabs' "Rachel" voice), hit **Save**.
That's it — no restart needed, the very next thing Nova says uses that
voice. Leave it empty and Nova just uses macOS's built-in `say`, which needs
no setup at all; it's also the automatic fallback if an ElevenLabs request
ever fails.

Right-click the same icon to quit the app.

## Known rough edges (v1)

This hasn't been run end-to-end on real hardware while building it — the
pieces (WAV encoding, the Nova request, the state machine) are tested where
they can be without a Mac, a microphone, and Xcode/Electron in the loop, but
plan to debug a bit on first run:

- **Music playback via AppleScript** searches your local Music.app library
  by name/artist; it won't find anything not in your library, and very large
  libraries may make the search slow. Spotify instead opens a search in the
  Spotify app rather than auto-playing (its AppleScript search support is
  unreliable) — you'll need to tap play yourself.
- **Sending texts** looks up the contact by exact name as it appears in
  Messages. If `send_text` fails, try the exact name shown in the Messages
  app, or a phone number/email directly.
- **whisper-cli's exact flags** can vary a bit by version — if transcription
  comes back empty, run `whisper-cli -m <model> -f <a-test-wav-file> -nt`
  by hand first to confirm the invocation works on your machine.
- **Wake sensitivity** — if "Hey Claude" isn't triggering, or triggers too
  often on nothing, adjust `WAKE_SENSITIVITY` in `.env` (0.0–1.0).

## Running at login

Once it's working: System Settings → General → Login Items → add this app
(or wrap it with something like `electron-builder` to make it a proper
`.app` you can add there — not set up yet, `npm start` runs it from source).
