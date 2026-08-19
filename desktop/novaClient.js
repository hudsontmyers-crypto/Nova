// Reuses Nova's existing /api/command contract — this app is just another
// client alongside the iOS Shortcut, so the Google Docs/Slides/Gmail actions
// keep working unchanged (the backend still executes those server-side).
async function sendCommand({ novaUrl, novaApiKey, text }) {
  const res = await fetch(`${novaUrl.replace(/\/$/, "")}/api/command`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-nova-key": novaApiKey },
    body: JSON.stringify({ text }),
  });

  if (!res.ok) {
    throw new Error(`Nova backend returned ${res.status}`);
  }

  return res.json();
}

module.exports = { sendCommand };
