// Free, no-API-key daily OHLCV history from Stooq. This is end-of-day data,
// not real-time — every consumer must label it as such (see
// INFORMATION FRESHNESS in the agent's operating prompt).
import { fetchText } from "./httpClient.js";

function normalizeSymbol(ticker) {
  const t = ticker.trim().toLowerCase();
  if (t.startsWith("^")) return t; // indices, e.g. ^spx
  if (t.includes(".")) return t; // already qualified
  return `${t}.us`; // US equities/ETFs
}

function parseCsv(text) {
  const lines = text.trim().split("\n");
  if (lines.length < 2) return [];
  const header = lines[0].split(",").map((h) => h.trim().toLowerCase());
  const idx = (name) => header.indexOf(name);
  const iDate = idx("date");
  const iOpen = idx("open");
  const iHigh = idx("high");
  const iLow = idx("low");
  const iClose = idx("close");
  const iVolume = idx("volume");

  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(",");
    if (cols.length < 6) continue;
    const close = Number(cols[iClose]);
    if (!Number.isFinite(close)) continue;
    rows.push({
      date: cols[iDate],
      open: Number(cols[iOpen]),
      high: Number(cols[iHigh]),
      low: Number(cols[iLow]),
      close,
      volume: Number(cols[iVolume]) || 0,
    });
  }
  return rows.sort((a, b) => (a.date < b.date ? -1 : 1));
}

// years=0 → max available history stooq will give us.
export async function getDailyHistory(ticker, { years = 2 } = {}) {
  const symbol = normalizeSymbol(ticker);
  const url = `https://stooq.com/q/d/l/?s=${encodeURIComponent(symbol)}&i=d`;
  const result = await fetchText(url);
  if (!result.ok) {
    return { available: false, ticker, reason: `Stooq fetch failed: ${result.error}` };
  }
  if (/no data|not found/i.test(result.text) || result.text.trim().length === 0) {
    return { available: false, ticker, reason: "Stooq returned no data for this symbol." };
  }
  const series = parseCsv(result.text);
  if (series.length === 0) {
    return { available: false, ticker, reason: "Stooq response did not parse into any daily bars." };
  }
  const trimmed = years > 0 ? series.slice(-Math.round(years * 252)) : series;
  return {
    available: true,
    ticker,
    source: "stooq.com (end-of-day, delayed)",
    asOf: trimmed[trimmed.length - 1].date,
    series: trimmed,
  };
}

export async function getLastDailyClose(ticker) {
  const history = await getDailyHistory(ticker, { years: 0.1 });
  if (!history.available) return history;
  const last = history.series[history.series.length - 1];
  return {
    available: true,
    ticker,
    source: history.source,
    asOf: last.date,
    close: last.close,
    volume: last.volume,
    note: "Last daily close, not a real-time quote.",
  };
}
