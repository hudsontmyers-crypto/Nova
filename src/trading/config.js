import "dotenv/config";

function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export const config = {
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || "",
  model: process.env.TRADING_MODEL || "claude-sonnet-5",

  // Deterministic risk parameters. These belong to the "separate deterministic
  // risk/execution system" the agent's prompt requires — the LLM never sets
  // these, it only proposes entries/stops/targets against them.
  accountSize: num(process.env.ACCOUNT_SIZE, 0),
  maxRiskPctPerTrade: num(process.env.MAX_RISK_PCT_PER_TRADE, 1), // % of account risked on one trade
  maxPositionPct: num(process.env.MAX_POSITION_PCT, 20), // % of account allowed in one position (buying-power cap)
  maxDailyLossPct: num(process.env.MAX_DAILY_LOSS_PCT, 3), // % of account; daily circuit breaker

  defaultWatchlist: (process.env.DEFAULT_WATCHLIST || "SPY,QQQ,AAPL,MSFT,NVDA,AMZN,GOOGL,META,AMD,TSLA")
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean),

  // SEC EDGAR requires a descriptive User-Agent identifying the requester
  // (https://www.sec.gov/os/webmaster-faq#developers). Fill in .env.
  secUserAgent: process.env.SEC_USER_AGENT || "",

  // Optional, richer data sources. Absent = that data source is simply
  // marked unavailable in the dossier, never faked.
  finnhubApiKey: process.env.FINNHUB_API_KEY || "",

  journalPath: process.env.TRADING_JOURNAL_PATH || "data/trade-journal.json",
  reportsDir: process.env.TRADING_REPORTS_DIR || "reports",
};

export function requireAnthropicKey() {
  if (!config.anthropicApiKey) {
    throw new Error("Missing ANTHROPIC_API_KEY in environment. Copy .env.example to .env and fill it in.");
  }
}
