// Assembles the per-candidate research dossier handed to the LLM: real
// technical, fundamental, and news data, each explicitly tagged
// available/unavailable. Never fills a gap with a guess.
import { getDailyHistory } from "./dataProviders/stooq.js";
import { getFundamentals, trailingPE } from "./dataProviders/secEdgar.js";
import { getRecentNews } from "./dataProviders/news.js";
import { buildTechnicalSnapshot } from "./indicators.js";

export async function buildCandidateDossier(ticker) {
  const [histResult, fundamentals, news] = await Promise.all([
    getDailyHistory(ticker, { years: 2 }),
    getFundamentals(ticker).catch((err) => ({ available: false, reason: err.message })),
    getRecentNews(ticker),
  ]);

  const technical = histResult.available
    ? { available: true, priceSource: histResult.source, ...buildTechnicalSnapshot(histResult.series) }
    : { available: false, reason: histResult.reason };

  let valuation = { available: false, reason: "Requires both price and trailing EPS data." };
  if (fundamentals.available && technical.available && fundamentals.ttmDilutedEps) {
    const pe = trailingPE(technical.price, fundamentals.ttmDilutedEps);
    valuation = {
      available: pe != null,
      trailingPE: pe,
      basis: "price / trailing-twelve-month diluted EPS (sum of last 4 quarterly 10-Q EPS figures from SEC EDGAR)",
    };
  }

  return { ticker, technical, fundamentals, valuation, news };
}

export async function buildDossier({ tickers, marketEnvironment }) {
  const candidates = await Promise.all(tickers.map((t) => buildCandidateDossier(t)));
  return {
    cycleTimestamp: new Date().toISOString(),
    marketEnvironment,
    candidates,
  };
}
