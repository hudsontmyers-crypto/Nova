// STEP 2 (asset discovery) quant pre-screen: rank a watchlist by momentum,
// relative volume, and proximity to breakout/breakdown levels *before*
// spending an LLM call on deep research. This is a pure numeric shortlist,
// not a decision — it exists so the research step isn't biased toward
// "whatever ticker was mentioned first" and doesn't have to blindly
// deep-dive an entire watchlist.
import { getDailyHistory } from "./dataProviders/stooq.js";
import { buildTechnicalSnapshot } from "./indicators.js";

function clamp(x, lo, hi) {
  return Math.max(lo, Math.min(hi, x));
}

function scoreSnapshot(snapshot) {
  if (!snapshot.available) return { score: null, reason: snapshot.reason };

  const momentum3m = snapshot.return3m ?? 0;
  const momentum1m = snapshot.return1m ?? 0;
  const relVol = snapshot.relativeVolume ?? 1;
  const rsi = snapshot.rsi14 ?? 50;

  const breakoutProximity =
    snapshot.fiftyTwoWeekHigh > 0 ? clamp(1 - (snapshot.fiftyTwoWeekHigh - snapshot.price) / snapshot.fiftyTwoWeekHigh, 0, 1) : 0;
  const breakdownProximity =
    snapshot.fiftyTwoWeekLow > 0 ? clamp(1 - (snapshot.price - snapshot.fiftyTwoWeekLow) / snapshot.price, 0, 1) : 0;

  // Composite: momentum + volume confirmation + proximity to a meaningful
  // level (either direction — a breakdown can be as tradeable as a
  // breakout). Weights are a starting heuristic for ranking candidates,
  // not a trading signal by themselves.
  const score =
    momentum3m * 0.5 +
    momentum1m * 0.3 +
    (relVol - 1) * 15 +
    (rsi - 50) * 0.4 +
    Math.max(breakoutProximity, breakdownProximity) * 20;

  return { score, momentum3m, momentum1m, relVol, rsi, breakoutProximity, breakdownProximity };
}

export async function scanWatchlist(tickers, { years = 1.5 } = {}) {
  const results = await Promise.all(
    tickers.map(async (ticker) => {
      const hist = await getDailyHistory(ticker, { years });
      if (!hist.available) {
        return { ticker, dataAvailable: false, reason: hist.reason };
      }
      const snapshot = buildTechnicalSnapshot(hist.series);
      const scored = scoreSnapshot(snapshot);
      return { ticker, dataAvailable: true, snapshot, ...scored };
    })
  );

  const ranked = results
    .filter((r) => r.dataAvailable && r.score != null)
    .sort((a, b) => Math.abs(b.score) - Math.abs(a.score));

  const failed = results.filter((r) => !r.dataAvailable);

  return { ranked, failed };
}
