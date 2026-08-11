// Deterministic facts about the broader market regime (STEP 1 of the
// agent's process). This module only computes numbers from real index/ETF
// price data — classifying the environment as bullish/bearish/neutral is an
// interpretive judgment (it also depends on macro/geopolitical context this
// code can't fetch), so that call is left to the research agent, which is
// told explicitly which raw facts are known vs. missing.
import { getDailyHistory } from "./dataProviders/stooq.js";
import { buildTechnicalSnapshot } from "./indicators.js";

const BROAD_MARKET = "SPY";
const GROWTH_TECH = "QQQ";
const VOLATILITY_PROXY = "^vix"; // may not resolve on every provider; degrade gracefully

export async function getMarketEnvironmentFacts() {
  const [spyHist, qqqHist, vixHist] = await Promise.all([
    getDailyHistory(BROAD_MARKET, { years: 1.5 }),
    getDailyHistory(GROWTH_TECH, { years: 1.5 }),
    getDailyHistory(VOLATILITY_PROXY, { years: 0.5 }),
  ]);

  const spy = spyHist.available ? buildTechnicalSnapshot(spyHist.series) : { available: false, reason: spyHist.reason };
  const qqq = qqqHist.available ? buildTechnicalSnapshot(qqqHist.series) : { available: false, reason: qqqHist.reason };

  let volatility = { available: false, reason: vixHist.available ? "VIX series returned but was unusable." : vixHist.reason };
  if (vixHist.available) {
    const last = vixHist.series[vixHist.series.length - 1];
    volatility = { available: true, source: vixHist.source, asOf: last.date, level: last.close };
  }

  return {
    asOf: new Date().toISOString(),
    broadMarket: { ticker: BROAD_MARKET, ...spy },
    growthTech: { ticker: GROWTH_TECH, ...qqq },
    volatility,
    dataGaps: [
      !spy.available ? `Broad market (${BROAD_MARKET}) data unavailable: ${spy.reason}` : null,
      !qqq.available ? `Growth/tech (${GROWTH_TECH}) data unavailable: ${qqq.reason}` : null,
      !volatility.available ? `Volatility index data unavailable: ${volatility.reason}` : null,
      "No automated feed for interest-rate decisions, economic calendar, or geopolitical events in this cycle — note as an information gap unless the user supplies it.",
    ].filter(Boolean),
  };
}
