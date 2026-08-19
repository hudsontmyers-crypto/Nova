// Settings the tray dropdown edits (currently just ElevenLabs), persisted
// outside the repo so pasting a key in the UI doesn't require touching
// .env or restarting the app.
const fs = require("node:fs");
const path = require("node:path");
const { app } = require("electron");

function configPath() {
  return path.join(app.getPath("userData"), "config.json");
}

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(configPath(), "utf8"));
  } catch {
    return {};
  }
}

function writeConfig(partial) {
  const next = { ...readConfig(), ...partial };
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(next, null, 2));
  return next;
}

module.exports = { readConfig, writeConfig };
