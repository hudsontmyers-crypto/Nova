// The core loop: listen for "Hey Claude" on-device (Porcupine), record what
// follows, transcribe it locally (whisper.cpp), hand the text to Nova's
// existing brain, then carry out whatever comes back.
const Porcupine = require("@picovoice/porcupine-node");
const { PvRecorder } = require("@picovoice/pvrecorder-node");
const { encodeWav } = require("./wav");
const { transcribe } = require("./transcribe");
const { sendCommand } = require("./novaClient");
const { speak, openUrl, playMusic, sendText } = require("./macActions");

const {
  PICOVOICE_ACCESS_KEY,
  PICOVOICE_KEYWORD_PATH,
  WAKE_SENSITIVITY = "0.6",
  WHISPER_CLI = "whisper-cli",
  WHISPER_MODEL_PATH,
  NOVA_URL,
  NOVA_API_KEY,
} = process.env;

const SILENCE_AMPLITUDE_THRESHOLD = 500;
const SILENCE_MS_TO_STOP = 900;
const MIN_SPEECH_MS_BEFORE_STOP = 400;
const MAX_CAPTURE_MS = 8000;

function isSilentFrame(frame) {
  let sum = 0;
  for (let i = 0; i < frame.length; i++) sum += Math.abs(frame[i]);
  return sum / frame.length < SILENCE_AMPLITUDE_THRESHOLD;
}

async function captureCommand(recorder, frameDurationMs) {
  const frames = [];
  let silentFrames = 0;
  let elapsedMs = 0;
  const silentFramesToStop = Math.round(SILENCE_MS_TO_STOP / frameDurationMs);
  const minFramesBeforeStop = Math.round(MIN_SPEECH_MS_BEFORE_STOP / frameDurationMs);

  while (elapsedMs < MAX_CAPTURE_MS) {
    const frame = await recorder.read();
    frames.push(frame);
    elapsedMs += frameDurationMs;

    silentFrames = isSilentFrame(frame) ? silentFrames + 1 : 0;
    if (frames.length > minFramesBeforeStop && silentFrames >= silentFramesToStop) break;
  }

  const totalSamples = frames.reduce((n, f) => n + f.length, 0);
  const combined = new Int16Array(totalSamples);
  let offset = 0;
  for (const f of frames) {
    combined.set(f, offset);
    offset += f.length;
  }
  return combined;
}

async function actOnResponse(response) {
  switch (response.type) {
    case "open_url":
      await openUrl(response.url);
      break;
    case "play_music":
      await playMusic(response.query, response.service);
      break;
    case "send_text":
      await sendText(response.contact_name, response.message);
      break;
    // "info" (Google actions, already done server-side) and "clarify" need
    // nothing further — the speak line below covers both.
  }
  await speak(response.speak);
}

async function handleCommand(text, onStateChange) {
  if (!text) {
    await speak("Sorry, I didn't catch that.");
    return;
  }

  onStateChange("thinking");

  let response;
  try {
    response = await sendCommand({ novaUrl: NOVA_URL, novaApiKey: NOVA_API_KEY, text });
  } catch (err) {
    console.error("Nova request failed:", err);
    await speak("Sorry, I couldn't reach Nova.");
    return;
  }

  onStateChange("speaking");
  await actOnResponse(response);
}

async function runAssistant({ onStateChange }) {
  if (!PICOVOICE_ACCESS_KEY || !PICOVOICE_KEYWORD_PATH) {
    throw new Error("Set PICOVOICE_ACCESS_KEY and PICOVOICE_KEYWORD_PATH in .env — see README.md.");
  }
  if (!NOVA_URL || !NOVA_API_KEY) {
    throw new Error("Set NOVA_URL and NOVA_API_KEY in .env — see README.md.");
  }

  const porcupine = new Porcupine(PICOVOICE_ACCESS_KEY, [PICOVOICE_KEYWORD_PATH], [Number(WAKE_SENSITIVITY)]);
  const frameDurationMs = (porcupine.frameLength / porcupine.sampleRate) * 1000;
  const recorder = new PvRecorder(porcupine.frameLength);
  recorder.start();

  onStateChange("hidden");

  for (;;) {
    const frame = await recorder.read();
    const keywordIndex = porcupine.process(frame);
    if (keywordIndex === -1) continue;

    onStateChange("listening");

    try {
      const samples = await captureCommand(recorder, frameDurationMs);
      onStateChange("thinking");
      const wavBuffer = encodeWav(samples, porcupine.sampleRate);
      const text = await transcribe(wavBuffer, { whisperCli: WHISPER_CLI, modelPath: WHISPER_MODEL_PATH });
      await handleCommand(text, onStateChange);
    } catch (err) {
      console.error("Command handling failed:", err);
      await speak("Sorry, something went wrong.");
    }

    onStateChange("hidden");
  }
}

module.exports = { runAssistant };
