#!/usr/bin/env node
/**
 * Starts Nova and opens the overlay as its own little always-visible window
 * pinned to a corner of your screen.
 *
 * Chrome is used deliberately: its speech recognition is what makes the wake
 * word work without any API key or model download.
 */
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PORT = Number(process.env.PORT || 3000);
const URL_BASE = process.env.NOVA_PUBLIC_URL || `http://localhost:${PORT}`;
const WIDTH = Number(process.env.NOVA_WINDOW_WIDTH || 400);
const HEIGHT = Number(process.env.NOVA_WINDOW_HEIGHT || 600);
const CORNER = process.env.NOVA_CORNER || "bottom-right";
const MARGIN = 24;

const CHROME_CANDIDATES = {
  darwin: [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  ],
  linux: [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/microsoft-edge",
    "/opt/pw-browsers/chromium",
  ],
  win32: [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    `${process.env.LOCALAPPDATA || ""}\\Google\\Chrome\\Application\\chrome.exe`,
  ],
};

function findChrome() {
  if (process.env.NOVA_BROWSER) return process.env.NOVA_BROWSER;
  return (CHROME_CANDIDATES[process.platform] || []).find((p) => fs.existsSync(p)) || null;
}

function screenSize() {
  try {
    if (process.platform === "darwin") {
      const out = execFileSync("osascript", [
        "-e",
        'tell application "Finder" to get bounds of window of desktop',
      ]).toString();
      const [, , w, h] = out.split(",").map((n) => Number(n.trim()));
      if (w && h) return { width: w, height: h };
    }
    if (process.platform === "linux") {
      const out = execFileSync("sh", ["-c", "xrandr | grep '\\*' | head -1"]).toString();
      const match = out.match(/(\d+)x(\d+)/);
      if (match) return { width: Number(match[1]), height: Number(match[2]) };
    }
    if (process.platform === "win32") {
      const out = execFileSync("powershell", [
        "-NoProfile",
        "-Command",
        "Add-Type -AssemblyName System.Windows.Forms; $s=[System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea; \"$($s.Width)x$($s.Height)\"",
      ]).toString();
      const match = out.match(/(\d+)x(\d+)/);
      if (match) return { width: Number(match[1]), height: Number(match[2]) };
    }
  } catch {
    // Fall through to a sane default rather than refusing to launch.
  }
  return { width: 1440, height: 900 };
}

function windowPosition() {
  const { width, height } = screenSize();
  const y = height - HEIGHT - MARGIN - 40; // leave room for a taskbar/dock
  const x = CORNER.endsWith("left") ? MARGIN : width - WIDTH - MARGIN;
  return { x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)) };
}

async function waitForServer(timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/health`);
      if (res.ok) return true;
    } catch {
      // Not up yet.
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

const chrome = findChrome();
if (!chrome) {
  console.error(
    "\n  Couldn't find Chrome (or Chromium/Edge/Brave).\n" +
      "  Install Chrome, or point Nova at your browser:  NOVA_BROWSER=/path/to/chrome npm run desktop\n",
  );
  process.exit(1);
}

console.log("  Starting Nova…");
const server = spawn(process.execPath, [path.join(process.cwd(), "src", "server.js")], {
  stdio: "inherit",
  env: process.env,
});

const ready = await waitForServer();
if (!ready) {
  console.error("  Nova's server didn't come up — check the errors above.");
  server.kill();
  process.exit(1);
}

const { x, y } = windowPosition();
const profile = path.join(os.tmpdir(), "nova-chrome-profile");

const browser = spawn(
  chrome,
  [
    `--app=${URL_BASE}/?corner=${CORNER}`,
    `--window-size=${WIDTH},${HEIGHT}`,
    `--window-position=${x},${y}`,
    // A dedicated profile keeps the mic permission granted for Nova alone and
    // stops the overlay inheriting whatever your main Chrome has open.
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    // Speech recognition needs a secure context; localhost already counts.
    `--unsafely-treat-insecure-origin-as-secure=${URL_BASE}`,
    "--autoplay-policy=no-user-gesture-required",
  ],
  { stdio: "ignore", detached: false },
);

console.log(`  Overlay open at the ${CORNER.replace("-", " ")} of your screen. Say "hey Claude".\n`);

function shutdown() {
  browser.kill();
  server.kill();
  process.exit(0);
}
browser.on("exit", shutdown);
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
