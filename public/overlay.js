/* Nova's overlay: wake word, the little guy, and the round trip to the agent. */

const body = document.body;
const panel = document.getElementById("panel");
const statusText = document.getElementById("status-text");
const transcriptEl = document.getElementById("transcript");
const chipsEl = document.getElementById("chips");
const claudeBtn = document.getElementById("claude");
const typeForm = document.getElementById("type-form");
const typeInput = document.getElementById("type-input");
const micBtn = document.getElementById("mic-btn");
const levelBars = [...document.querySelectorAll("#levels i")];

const SESSION_ID = `desktop-${Math.random().toString(36).slice(2, 10)}`;

const urlCorner = new URLSearchParams(location.search).get("corner");
const prefs = {
  // The desktop launcher passes ?corner= to match the window it just placed.
  corner: urlCorner || localStorage.getItem("nova.corner") || "bottom-right",
  voice: localStorage.getItem("nova.voice") !== "off",
};
if (urlCorner) localStorage.setItem("nova.corner", urlCorner);

let status = { wakeWord: "hey Claude", connections: {} };

/* ------------------------------- the figure ------------------------------- */

// Claude's mark is a burst of tapered rays. Drawn here rather than shipped as
// a file so the ray count and length stay tweakable.
(function drawRays() {
  const rays = document.getElementById("rays");
  const COUNT = 11;
  for (let i = 0; i < COUNT; i++) {
    const angle = (360 / COUNT) * i;
    const long = i % 2 === 0;
    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    const height = long ? 27 : 18;
    rect.setAttribute("x", -3.1);
    rect.setAttribute("y", -(21 + height));
    rect.setAttribute("width", 6.2);
    rect.setAttribute("height", height);
    rect.setAttribute("rx", 3.1);
    rect.setAttribute("transform", `rotate(${angle})`);
    rect.style.opacity = long ? 1 : 0.75;
    rays.appendChild(rect);
  }
})();

// The rays spin while Nova is working. Driven from script rather than CSS so
// the rotation is anchored to the figure's own origin, whatever the layout.
(function spinRays() {
  const rays = document.getElementById("rays");
  let angle = 0;
  let last = performance.now();
  const frame = (now) => {
    const delta = now - last;
    last = now;
    if (document.body.dataset.state === "thinking") {
      angle = (angle + delta * 0.105) % 360;
      rays.setAttribute("transform", `rotate(${angle.toFixed(1)})`);
    } else if (angle !== 0) {
      angle = 0;
      rays.removeAttribute("transform");
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})();

/* -------------------------------- state ----------------------------------- */

let state = "idle";
const MOUTHS = {
  idle: "M -6 7 Q 0 11 6 7",
  greeting: "M -6.5 6 Q 0 14 6.5 6",
  listening: "M -5 8 Q 0 9 5 8",
  thinking: "M -5 8 Q 0 6 5 8",
  speaking: "M -6 7 Q 0 13 6 7",
};

function setState(next, label) {
  state = next;
  body.dataset.state = next;
  document.getElementById("mouth").setAttribute("d", MOUTHS[next] || MOUTHS.idle);
  if (label) statusText.textContent = label;
}

function say(kind, text) {
  const el = document.createElement("div");
  el.className = `bubble ${kind}`;
  el.textContent = text;
  transcriptEl.appendChild(el);
  // Keep the panel from growing forever during a long session.
  while (transcriptEl.children.length > 40) transcriptEl.firstChild.remove();
  transcriptEl.scrollTop = transcriptEl.scrollHeight;
  return el;
}

let interimBubble = null;
function showInterim(text) {
  if (!text) {
    interimBubble?.remove();
    interimBubble = null;
    return;
  }
  if (!interimBubble) interimBubble = say("you interim", text);
  else interimBubble.textContent = text;
  transcriptEl.scrollTop = transcriptEl.scrollHeight;
}

/* --------------------------------- voice ---------------------------------- */

let preferredVoice = null;
function pickVoice() {
  const voices = speechSynthesis.getVoices().filter((v) => v.lang.startsWith("en"));
  if (!voices.length) return;
  const liked = ["Samantha", "Google US English", "Ava", "Serena", "Karen", "Daniel", "Alex"];
  preferredVoice = voices.find((v) => liked.some((n) => v.name.includes(n))) || voices[0];
}
pickVoice();
speechSynthesis.addEventListener("voiceschanged", pickVoice);

const normalize = (text) => text.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
let nowSpeaking = "";

function speak(text) {
  return new Promise((resolve) => {
    if (!prefs.voice || !("speechSynthesis" in window)) return resolve();
    speechSynthesis.cancel();
    nowSpeaking = normalize(text);
    const utterance = new SpeechSynthesisUtterance(text);
    if (preferredVoice) utterance.voice = preferredVoice;
    utterance.rate = 1.04;
    utterance.pitch = 1.05;
    const done = () => { nowSpeaking = ""; resolve(); };
    utterance.onend = done;
    utterance.onerror = done;
    speechSynthesis.speak(utterance);
  });
}

const GREETINGS = [
  "Hey! What's up?",
  "Hey — what do you need?",
  "Yeah? What's up?",
  "I'm here. What do you need?",
  "Hey! What are we doing?",
];

/* ---------------------------- speech recognition -------------------------- */

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
// "hey claude" survives a lot of mangling on the way through the recognizer,
// so match the family of things it actually comes back as.
const WAKE_RE = /\b(?:hey|hay|hi|hello|ok|okay|a)[,!.]?\s+(?:claude|clawed|cloud|clod|claud|clyde|nova)\b/i;

let recognition = null;
let resetIndex = 0;
let silenceTimer = null;
let followUpTimer = null;
let busy = false;
let micDenied = false;

function startRecognition() {
  if (!SpeechRecognition || micDenied) return;
  if (recognition) return;

  recognition = new SpeechRecognition();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = navigator.language?.startsWith("en") ? navigator.language : "en-US";

  recognition.onstart = () => { resetIndex = 0; };

  recognition.onresult = (event) => {
    const results = event.results;
    let heard = "";
    for (let i = resetIndex; i < results.length; i++) heard += `${results[i][0].transcript} `;
    heard = heard.replace(/\s+/g, " ").trim();
    if (!heard) return;

    if (state === "idle") {
      const match = WAKE_RE.exec(heard);
      if (!match) return;
      const rest = heard.slice(match.index + match[0].length).replace(/^[,.\s]+/, "");
      // Everything already in the buffer belongs to the wake phrase, so only
      // what comes after it counts as the request.
      resetIndex = results.length - (rest ? 1 : 0);
      wake(rest);
      return;
    }

    if (state === "listening" && !busy) {
      const cleaned = heard.replace(WAKE_RE, "").replace(/^[,.\s]+/, "");
      showInterim(cleaned);
      clearTimeout(followUpTimer);
      clearTimeout(silenceTimer);
      // Wait for a beat of quiet before deciding the sentence is finished.
      silenceTimer = setTimeout(() => {
        if (cleaned.trim().length > 1) submit(cleaned.trim());
      }, 1300);
    }

    if (state === "speaking" && heard.length > 2) {
      // Barge-in: talking over Nova cuts it off. The mic also picks up Nova's
      // own voice, so anything that's part of what it's saying doesn't count.
      const echo = nowSpeaking && nowSpeaking.includes(normalize(heard));
      if (!echo) speechSynthesis.cancel();
    }
  };

  recognition.onerror = (event) => {
    if (event.error === "not-allowed" || event.error === "service-not-allowed") {
      micDenied = true;
      setState("idle", "Mic blocked — click the lock icon to allow it");
      openPanelBriefly();
      say("claude", "I can't hear anything — the microphone is blocked for this page. Allow it in the address bar and reload, or just type to me down there.");
    }
  };

  // Chrome ends recognition on its own every so often; just pick it back up.
  recognition.onend = () => {
    recognition = null;
    if (!micDenied) setTimeout(startRecognition, 350);
  };

  try {
    recognition.start();
  } catch {
    recognition = null;
  }
}

function resetHeard() {
  // Drop whatever's already in the recognizer's buffer so the next turn starts
  // from silence rather than replaying the last sentence.
  resetIndex = Number.MAX_SAFE_INTEGER;
  if (recognition) {
    try { recognition.abort(); } catch { /* onend restarts it */ }
  }
}

/* --------------------------------- meter ---------------------------------- */

let meterStarted = false;
async function startMeter() {
  if (meterStarted) return;
  meterStarted = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);

    const tick = () => {
      analyser.getByteFrequencyData(data);
      const band = Math.floor(data.length / levelBars.length);
      levelBars.forEach((bar, i) => {
        const slice = data.slice(i * band, (i + 1) * band);
        const avg = slice.reduce((a, b) => a + b, 0) / slice.length;
        bar.style.height = `${Math.max(4, Math.min(16, (avg / 255) * 42))}px`;
      });
      requestAnimationFrame(tick);
    };
    tick();
  } catch {
    meterStarted = false; // No meter is fine; recognition has its own stream.
  }
}

/* -------------------------------- the loop -------------------------------- */

async function wake(immediateCommand = "") {
  clearTimeout(followUpTimer);
  chipsEl.innerHTML = "";
  startMeter();

  if (immediateCommand && immediateCommand.split(/\s+/).length >= 2) {
    // "Hey Claude, make me a deck on the water cycle" — one breath, act on it.
    setState("listening", "Listening…");
    showInterim(immediateCommand);
    clearTimeout(silenceTimer);
    silenceTimer = setTimeout(() => submit(immediateCommand), 1100);
    return;
  }

  setState("greeting", "Hey!");
  const greeting = GREETINGS[Math.floor(Math.random() * GREETINGS.length)];
  say("claude", greeting);
  await speak(greeting);
  if (state === "greeting") listen();
}

function listen() {
  resetHeard();
  setState("listening", "Listening…");
  clearTimeout(followUpTimer);
  followUpTimer = setTimeout(() => { if (state === "listening" && !busy) sleep(); }, 9000);
}

function sleep() {
  clearTimeout(silenceTimer);
  clearTimeout(followUpTimer);
  showInterim(null);
  setState("idle", `Listening for “${status.wakeWord}”`);
  resetHeard();
}

function openPanelBriefly() {
  if (state === "idle") setState("listening", "Listening…");
}

async function submit(text) {
  if (busy || !text) return;
  busy = true;
  clearTimeout(silenceTimer);
  clearTimeout(followUpTimer);
  showInterim(null);
  say("you", text);
  setState("thinking", "Working on it…");

  try {
    const res = await fetch("/api/agent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: SESSION_ID, text }),
    });
    const data = await res.json();

    for (const step of data.steps || []) say("step", describeStep(step));
    for (const action of data.actions || []) runAction(action);

    const reply = data.speak || "Done.";
    say("claude", reply);
    setState("speaking", "Talking…");
    await speak(reply);
  } catch (err) {
    const message = "I couldn't reach my brain just then — is the Nova server still running?";
    say("claude", message);
    await speak(message);
  } finally {
    busy = false;
    // Stay awake a moment so you can follow up without the wake word.
    if (state !== "idle") listen();
  }
}

const STEP_LABELS = {
  search_web: (i) => `Searching for “${i.query}”`,
  make_slides: (i) => `Building “${i.title}” (${(i.slides || []).length + 1} slides)`,
  send_email: (i) => `Emailing ${(i.to || []).join(", ")}`,
  check_email: (i) => `Checking mail: ${i.query || "unread"}`,
  clean_inbox: (i) => `${i.confirm ? "Clearing" : "Checking"} ${i.query}`,
  send_text: (i) => `Texting ${i.contact_name || i.handle || "…"}`,
  play_music: (i) => (i.action === "play" || !i.action ? `Playing ${i.query}` : `${i.action} on Spotify`),
  shop: (i) => `Shopping for ${i.query}`,
  open_website: (i) => `Opening ${shortUrl(i.url)}`,
};

function describeStep(step) {
  const label = STEP_LABELS[step.tool];
  return label ? label(step.input || {}) : step.tool.replace(/_/g, " ");
}

function shortUrl(url) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
}

function addChip(label, href, download) {
  const a = document.createElement("a");
  a.textContent = label;
  a.href = href;
  if (download) a.download = download;
  else a.target = "_blank";
  a.rel = "noopener";
  chipsEl.appendChild(a);
  return a;
}

function runAction(action) {
  if (action.type === "open_url") {
    const opened = window.open(action.url, "_blank", "noopener");
    // Chrome blocks popups outside a click, so leave a tap target either way.
    if (!opened) addChip(`Open ${shortUrl(action.url)}`, action.url);
  } else if (action.type === "download") {
    const link = addChip(`⤓ ${action.fileName}`, action.url, action.fileName);
    link.click();
  }
}

/* ------------------------------- interaction ------------------------------ */

claudeBtn.addEventListener("click", () => {
  if (busy) return;
  startMeter();
  if (state === "idle") wake();
  else sleep();
});

micBtn.addEventListener("click", () => {
  if (busy) return;
  startMeter();
  listen();
});

typeForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = typeInput.value.trim();
  if (!text) return;
  typeInput.value = "";
  if (state === "idle") setState("listening", "Listening…");
  submit(text);
});

typeInput.addEventListener("focus", () => { if (state === "idle") setState("listening", "Type away"); });

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    speechSynthesis.cancel();
    sleep();
  }
  // Space anywhere but the text box wakes him up.
  if (event.code === "Space" && document.activeElement !== typeInput && state === "idle") {
    event.preventDefault();
    wake();
  }
});

/* -------------------------------- settings -------------------------------- */

const settings = document.getElementById("settings");
document.getElementById("settings-btn").addEventListener("click", () => {
  settings.hidden = false;
  renderConnections();
});
document.getElementById("settings-close").addEventListener("click", () => { settings.hidden = true; });

function applyPrefs() {
  body.dataset.corner = prefs.corner;
  for (const btn of document.querySelectorAll("#corner-choice button")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.corner === prefs.corner));
  }
  for (const btn of document.querySelectorAll("#voice-choice button")) {
    btn.setAttribute("aria-pressed", String((btn.dataset.voice === "on") === prefs.voice));
  }
}

document.getElementById("corner-choice").addEventListener("click", (event) => {
  const btn = event.target.closest("button");
  if (!btn) return;
  prefs.corner = btn.dataset.corner;
  localStorage.setItem("nova.corner", prefs.corner);
  applyPrefs();
});

document.getElementById("voice-choice").addEventListener("click", (event) => {
  const btn = event.target.closest("button");
  if (!btn) return;
  prefs.voice = btn.dataset.voice === "on";
  localStorage.setItem("nova.voice", prefs.voice ? "on" : "off");
  if (!prefs.voice) speechSynthesis.cancel();
  applyPrefs();
});

document.getElementById("reset-btn").addEventListener("click", async () => {
  await fetch("/api/reset", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId: SESSION_ID }),
  });
  transcriptEl.innerHTML = "";
  chipsEl.innerHTML = "";
  settings.hidden = true;
});

const CONNECTION_LABELS = {
  gmail: "Gmail — send, read and clear your mail",
  spotify: "Spotify — actually start playback",
  imessage: "iMessage — send texts from this Mac",
};

function renderConnections() {
  const list = document.getElementById("connections");
  list.innerHTML = "";
  for (const [key, info] of Object.entries(status.connections || {})) {
    const li = document.createElement("li");
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = CONNECTION_LABELS[key] || key;
    li.appendChild(name);

    if (info.connected) {
      const state = document.createElement("span");
      state.className = "state on";
      state.textContent = "connected";
      li.appendChild(state);
      if (info.authPath) {
        const btn = document.createElement("button");
        btn.textContent = "Disconnect";
        btn.addEventListener("click", async () => {
          await fetch("/api/disconnect", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ provider: key }),
          });
          await loadStatus();
          renderConnections();
        });
        li.appendChild(btn);
      }
    } else if (info.configured && info.authPath) {
      const btn = document.createElement("button");
      btn.textContent = "Connect";
      btn.addEventListener("click", () => window.open(info.authPath, "_blank", "noopener"));
      li.appendChild(btn);
    } else {
      const state = document.createElement("span");
      state.className = "state";
      state.textContent = key === "imessage" ? "Mac only" : "needs setup";
      li.appendChild(state);
    }
    list.appendChild(li);
  }
}

async function loadStatus() {
  try {
    const res = await fetch("/api/status");
    status = await res.json();
    document.getElementById("wake-hint").textContent = status.wakeWord;
    if (state === "idle") statusText.textContent = `Listening for “${status.wakeWord}”`;
  } catch {
    statusText.textContent = "Can't reach the Nova server";
  }
}

/* --------------------------------- boot ----------------------------------- */

applyPrefs();
loadStatus();
setState("idle", "Listening for “hey Claude”");

if (SpeechRecognition) {
  startRecognition();
} else {
  statusText.textContent = "Type to me — this browser has no speech input";
  say("claude", "Your browser can't do speech recognition, so the wake word won't work here. Open Nova in Chrome for that. In the meantime you can type to me.");
  setState("listening", "Type to me");
}

// Some browsers need a gesture before they'll hand over the mic at all.
window.addEventListener("click", () => { startMeter(); startRecognition(); }, { once: true });
