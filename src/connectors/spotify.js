import { config, redirectUri } from "../config.js";
import { getTokens, saveTokens, clearTokens } from "../store.js";
import { NotConnectedError } from "./google.js";

const SCOPES = [
  "user-read-playback-state",
  "user-modify-playback-state",
  "streaming",
  "playlist-read-private",
];

export function isConfigured() {
  return Boolean(config.spotify.clientId && config.spotify.clientSecret);
}

export function isConnected() {
  return Boolean(getTokens("spotify")?.refresh_token);
}

export function authUrl() {
  const params = new URLSearchParams({
    client_id: config.spotify.clientId,
    response_type: "code",
    redirect_uri: redirectUri("spotify"),
    scope: SCOPES.join(" "),
  });
  return `https://accounts.spotify.com/authorize?${params}`;
}

function basicAuth() {
  return Buffer.from(`${config.spotify.clientId}:${config.spotify.clientSecret}`).toString("base64");
}

export async function exchangeCode(code) {
  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${basicAuth()}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri("spotify"),
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Spotify token exchange failed: ${JSON.stringify(data)}`);
  saveTokens("spotify", {
    refresh_token: data.refresh_token,
    access_token: data.access_token,
    expires_at: Date.now() + (data.expires_in - 60) * 1000,
  });
}

export function disconnect() {
  clearTokens("spotify");
}

async function accessToken() {
  const tokens = getTokens("spotify");
  if (!tokens?.refresh_token) throw new NotConnectedError("spotify");
  if (tokens.access_token && tokens.expires_at > Date.now()) return tokens.access_token;

  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${basicAuth()}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: tokens.refresh_token }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Spotify token refresh failed: ${JSON.stringify(data)}`);
  const saved = saveTokens("spotify", {
    access_token: data.access_token,
    expires_at: Date.now() + (data.expires_in - 60) * 1000,
    // Spotify sometimes rotates the refresh token; keep the newest one.
    ...(data.refresh_token ? { refresh_token: data.refresh_token } : {}),
  });
  return saved.access_token;
}

async function api(pathname, { method = "GET", query, body } = {}) {
  const token = await accessToken();
  const url = new URL(`https://api.spotify.com/v1/${pathname}`);
  for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, v);
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return {};
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) throw new SpotifyError(data?.error?.message || text, res.status);
  return data;
}

export class SpotifyError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export function searchUrl(query) {
  return `https://open.spotify.com/search/${encodeURIComponent(query)}`;
}

export async function search(query, type = "track") {
  const data = await api("search", { query: { q: query, type, limit: "5" } });
  const items = data[`${type}s`]?.items?.filter(Boolean) || [];
  return items.map((item) => ({
    uri: item.uri,
    name: item.name,
    url: item.external_urls?.spotify,
    by: (item.artists || []).map((a) => a.name).join(", ") || item.owner?.display_name || "",
  }));
}

export async function activeDevice() {
  const data = await api("me/player/devices");
  const devices = data.devices || [];
  return devices.find((d) => d.is_active) || devices[0] || null;
}

// A track plays as `uris`; an album/playlist/artist plays as a `context_uri`.
export async function play({ uri, deviceId }) {
  const isTrack = uri.startsWith("spotify:track:");
  await api("me/player/play", {
    method: "PUT",
    query: deviceId ? { device_id: deviceId } : undefined,
    body: isTrack ? { uris: [uri] } : { context_uri: uri },
  });
}

export async function pause() {
  await api("me/player/pause", { method: "PUT" });
}

export async function skipNext() {
  await api("me/player/next", { method: "POST" });
}
