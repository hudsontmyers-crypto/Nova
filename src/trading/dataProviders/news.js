// Optional news/catalyst feed via Finnhub. Absent an API key this simply
// reports itself unavailable — the research step must never invent
// headlines to fill the gap.
import { fetchJson } from "./httpClient.js";
import { config } from "../config.js";

function daysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}

export async function getRecentNews(ticker, { lookbackDays = 21 } = {}) {
  if (!config.finnhubApiKey) {
    return {
      available: false,
      reason: "No news source configured (set FINNHUB_API_KEY in .env to enable recent-news/catalyst lookup).",
    };
  }
  const url =
    `https://finnhub.io/api/v1/company-news?symbol=${encodeURIComponent(ticker)}` +
    `&from=${daysAgo(lookbackDays)}&to=${daysAgo(0)}&token=${config.finnhubApiKey}`;
  const result = await fetchJson(url);
  if (!result.ok) return { available: false, reason: `Finnhub news fetch failed: ${result.error}` };
  if (!Array.isArray(result.json)) return { available: false, reason: "Unexpected Finnhub response shape." };

  const items = result.json.slice(0, 15).map((a) => ({
    headline: a.headline,
    source: a.source,
    date: a.datetime ? new Date(a.datetime * 1000).toISOString().slice(0, 10) : null,
    url: a.url,
    summary: a.summary,
  }));

  return { available: true, source: "Finnhub company news", lookbackDays, items };
}
