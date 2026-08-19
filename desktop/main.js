require("dotenv/config");
const { app, Tray, Menu, nativeImage, BrowserWindow, screen, ipcMain } = require("electron");
const path = require("node:path");
const { runAssistant } = require("./assistant");
const { readConfig, writeConfig } = require("./config");

const DEFAULT_ELEVENLABS_VOICE_ID = "21m00Tcm4TlvDq8ikWAM"; // ElevenLabs' built-in "Rachel"

let tray;
let avatarWindow;
let settingsWindow;

function createAvatarWindow() {
  const { width } = screen.getPrimaryDisplay().workAreaSize;
  avatarWindow = new BrowserWindow({
    width: 200,
    height: 200,
    x: width - 220,
    y: 40,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    movable: true,
    skipTaskbar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "avatar-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  avatarWindow.loadFile(path.join(__dirname, "avatar.html"));
  avatarWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
}

function setAvatarState(state) {
  if (!avatarWindow) return;
  if (state === "hidden") {
    avatarWindow.hide();
    return;
  }
  if (!avatarWindow.isVisible()) avatarWindow.show();
  avatarWindow.webContents.send("assistant-state", state);
}

// The dropdown panel that appears under the tray icon when you click it —
// where the ElevenLabs key gets pasted in, instead of hand-editing .env.
function createSettingsWindow() {
  settingsWindow = new BrowserWindow({
    width: 300,
    height: 230,
    show: false,
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, "settings-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  settingsWindow.loadFile(path.join(__dirname, "settings.html"));
  settingsWindow.on("blur", () => settingsWindow.hide());
}

function toggleSettingsWindow() {
  if (!settingsWindow || !tray) return;

  if (settingsWindow.isVisible()) {
    settingsWindow.hide();
    return;
  }

  const trayBounds = tray.getBounds();
  const winBounds = settingsWindow.getBounds();
  const x = Math.round(trayBounds.x + trayBounds.width / 2 - winBounds.width / 2);
  const y = Math.round(trayBounds.y + trayBounds.height + 4);
  settingsWindow.setPosition(x, y, false);
  settingsWindow.show();
  settingsWindow.focus();
}

function registerSettingsIpc() {
  ipcMain.handle("settings:get", () => {
    const config = readConfig();
    return {
      elevenLabsApiKey: config.elevenLabsApiKey || "",
      elevenLabsVoiceId: config.elevenLabsVoiceId || DEFAULT_ELEVENLABS_VOICE_ID,
    };
  });

  ipcMain.handle("settings:save", (_event, data) => {
    writeConfig({
      elevenLabsApiKey: (data.elevenLabsApiKey || "").trim(),
      elevenLabsVoiceId: (data.elevenLabsVoiceId || "").trim() || DEFAULT_ELEVENLABS_VOICE_ID,
    });
    return true;
  });
}

app.whenReady().then(() => {
  app.dock?.hide();

  const iconPath = path.join(__dirname, "trayTemplate.png");
  const icon = nativeImage.createFromPath(iconPath);
  icon.setTemplateImage(true); // macOS then auto-adapts it to light/dark menu bars
  tray = new Tray(icon);
  tray.setToolTip('Nova — click for settings, say "Hey Claude" to talk');

  createSettingsWindow();
  registerSettingsIpc();

  tray.on("click", toggleSettingsWindow);
  tray.on("right-click", () => {
    tray.popUpContextMenu(Menu.buildFromTemplate([{ label: "Quit Nova", click: () => app.quit() }]));
  });

  createAvatarWindow();

  // If wake-word/whisper isn't configured yet (or crashes), keep the tray
  // icon and settings panel alive regardless — they don't depend on it.
  runAssistant({ onStateChange: setAvatarState }).catch((err) => {
    console.error("Assistant loop failed to start (tray/settings still work):", err.message);
    tray.setToolTip(`Nova — assistant not running: ${err.message}`);
  });
});

app.on("window-all-closed", (event) => event.preventDefault());
