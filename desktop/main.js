require("dotenv/config");
const { app, Tray, Menu, nativeImage, BrowserWindow, screen } = require("electron");
const path = require("node:path");
const { runAssistant } = require("./assistant");

// A blank 1x1 pixel — swap in a real icon at desktop/tray-icon.png later if you want one.
const BLANK_PIXEL_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

let tray;
let avatarWindow;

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

app.whenReady().then(() => {
  app.dock?.hide();

  tray = new Tray(nativeImage.createFromDataURL(`data:image/png;base64,${BLANK_PIXEL_PNG}`));
  tray.setToolTip('Nova — say "Hey Claude"');
  tray.setContextMenu(Menu.buildFromTemplate([{ label: "Quit Nova", click: () => app.quit() }]));

  createAvatarWindow();

  runAssistant({ onStateChange: setAvatarState }).catch((err) => {
    console.error("Assistant loop crashed:", err);
    app.quit();
  });
});

app.on("window-all-closed", (event) => event.preventDefault());
