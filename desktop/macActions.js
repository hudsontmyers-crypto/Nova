// The on-device half of the contract: whatever Nova's backend can't do
// itself (Music, Messages, opening URLs) this app does via macOS automation,
// the same role the iOS Shortcut plays for the iPad.
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");

const execFileAsync = promisify(execFile);

function escapeAppleScriptString(str) {
  return String(str).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

async function runAppleScript(script) {
  await execFileAsync("osascript", ["-e", script]);
}

async function speak(text) {
  if (!text) return;
  await execFileAsync("say", [text]);
}

async function openUrl(url) {
  if (!url) return;
  await execFileAsync("open", [url]);
}

async function playMusic(query, service = "apple_music") {
  if (!query) return;
  const q = escapeAppleScriptString(query);

  if (service === "spotify") {
    // Spotify's AppleScript dictionary doesn't support a reliable search+play;
    // open a search instead and let the user hit play.
    await execFileAsync("open", [`spotify:search:${encodeURIComponent(query)}`]);
    return;
  }

  await runAppleScript(`
    tell application "Music"
      activate
      set theTracks to (every track of library playlist 1 whose name contains "${q}" or artist contains "${q}")
      if (count of theTracks) > 0 then
        play (item 1 of theTracks)
      end if
    end tell
  `);
}

async function sendText(contactName, message) {
  if (!contactName || !message) return;
  const name = escapeAppleScriptString(contactName);
  const msg = escapeAppleScriptString(message);

  await runAppleScript(`
    tell application "Messages"
      set targetService to id of 1st service whose service type = iMessage
      set targetBuddy to buddy "${name}" of service id targetService
      send "${msg}" to targetBuddy
    end tell
  `);
}

module.exports = { speak, openUrl, playMusic, sendText };
