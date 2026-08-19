import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { findContact } from "./contacts.js";

const run = promisify(execFile);
const isMac = process.platform === "darwin";

function escapeAppleScript(text) {
  return text.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

async function osascript(script) {
  const { stdout } = await run("osascript", ["-e", script], { timeout: 15000 });
  return stdout.trim();
}

// Looks the name up in macOS Contacts so "text Mom" finds a real number.
async function lookupHandleOnMac(name) {
  const script = `tell application "Contacts"
    set matches to (every person whose name contains "${escapeAppleScript(name)}")
    if (count of matches) is 0 then return ""
    set thePerson to item 1 of matches
    if (count of phones of thePerson) > 0 then return value of first phone of thePerson
    if (count of emails of thePerson) > 0 then return value of first email of thePerson
    return ""
  end tell`;
  try {
    return await osascript(script);
  } catch {
    return "";
  }
}

async function resolveHandle(contactName, explicitHandle) {
  if (explicitHandle) return explicitHandle;
  const known = findContact(contactName);
  if (known?.phone) return known.phone;
  if (known?.email) return known.email;
  if (isMac) return await lookupHandleOnMac(contactName);
  return "";
}

/**
 * Sends a real iMessage/SMS when running on macOS with Messages signed in.
 * Everywhere else (and when the handle can't be resolved) it hands the browser
 * an sms: link, which opens the user's own messaging app with the text ready.
 */
export async function sendText({ contactName, handle, message }) {
  const target = await resolveHandle(contactName, handle);

  if (isMac && target) {
    const script = `tell application "Messages"
      set targetService to 1st account whose service type = iMessage
      set targetBuddy to participant "${escapeAppleScript(target)}" of targetService
      send "${escapeAppleScript(message)}" to targetBuddy
    end tell`;
    try {
      await osascript(script);
      return { delivered: true, via: "imessage", to: target };
    } catch (err) {
      return {
        delivered: false,
        via: "sms_link",
        to: target,
        error: String(err.message || err).slice(0, 200),
        url: smsLink(target, message),
      };
    }
  }

  return {
    delivered: false,
    via: "sms_link",
    to: target || contactName || "",
    url: smsLink(target, message),
  };
}

export function smsLink(handle, message) {
  const body = encodeURIComponent(message || "");
  return handle ? `sms:${encodeURIComponent(handle)}?&body=${body}` : `sms:?&body=${body}`;
}

export const canSendDirectly = isMac;
