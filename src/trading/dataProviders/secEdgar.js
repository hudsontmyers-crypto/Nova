// Fundamentals straight from SEC EDGAR's XBRL company-facts API — the
// highest-quality source in the agent's SOURCE QUALITY ranking ("official
// company filings"). No API key required, but SEC requires a descriptive
// User-Agent identifying the requester; set SEC_USER_AGENT in .env.
import { fetchJson } from "./httpClient.js";
import { config } from "../config.js";

let tickerCikCache = null;

function headers() {
  if (!config.secUserAgent) {
    throw new Error(
      "SEC_USER_AGENT is not set. SEC EDGAR requires a descriptive User-Agent " +
        "(e.g. 'YourApp your-email@example.com'). Set it in .env before fetching fundamentals."
    );
  }
  return { "User-Agent": config.secUserAgent, "Accept-Encoding": "identity" };
}

async function loadTickerCikMap() {
  if (tickerCikCache) return tickerCikCache;
  const result = await fetchJson("https://www.sec.gov/files/company_tickers.json", { headers: headers() });
  if (!result.ok) {
    return { ok: false, error: result.error };
  }
  const map = new Map();
  for (const entry of Object.values(result.json)) {
    map.set(String(entry.ticker).toUpperCase(), String(entry.cik_str).padStart(10, "0"));
  }
  tickerCikCache = { ok: true, map };
  return tickerCikCache;
}

export async function lookupCik(ticker) {
  const loaded = await loadTickerCikMap();
  if (!loaded.ok) return { available: false, reason: `Could not load SEC ticker map: ${loaded.error}` };
  const cik = loaded.map.get(ticker.toUpperCase());
  if (!cik) return { available: false, reason: `No SEC CIK found for ticker ${ticker} (may not be a US filer).` };
  return { available: true, cik };
}

async function getCompanyFacts(cik) {
  const url = `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`;
  const result = await fetchJson(url, { headers: headers() });
  if (!result.ok) return { available: false, reason: `SEC companyfacts fetch failed: ${result.error}` };
  return { available: true, facts: result.json };
}

function unitsFor(facts, concept, unit) {
  return facts?.facts?.["us-gaap"]?.[concept]?.units?.[unit] || null;
}

function annualSeries(facts, concept, unit = "USD", n = 4) {
  const entries = unitsFor(facts, concept, unit);
  if (!entries) return null;
  const tenKs = entries.filter((e) => e.form === "10-K" && e.fp === "FY");
  const byFy = new Map();
  for (const e of tenKs) byFy.set(e.fy, e); // last one wins (most recently filed restatement)
  return [...byFy.values()]
    .sort((a, b) => a.fy - b.fy)
    .slice(-n)
    .map((e) => ({ fy: e.fy, end: e.end, val: e.val }));
}

function latestQuarterly(facts, concept, unit = "USD", n = 8) {
  const entries = unitsFor(facts, concept, unit);
  if (!entries) return null;
  const tenQs = entries.filter((e) => e.form === "10-Q");
  const byEnd = new Map();
  for (const e of tenQs) byEnd.set(e.end, e);
  return [...byEnd.values()]
    .sort((a, b) => (a.end < b.end ? -1 : 1))
    .slice(-n)
    .map((e) => ({ end: e.end, start: e.start, val: e.val }));
}

function pctChange(oldVal, newVal) {
  if (oldVal == null || newVal == null || oldVal === 0) return null;
  return ((newVal - oldVal) / Math.abs(oldVal)) * 100;
}

function findYoyQuarter(quarters, targetEnd) {
  // Find the quarterly entry ending ~350-380 days before targetEnd (same
  // quarter, prior year), tolerant of filing-date jitter.
  const target = new Date(targetEnd).getTime();
  let best = null;
  let bestDiff = Infinity;
  for (const q of quarters) {
    const diffDays = (target - new Date(q.end).getTime()) / 86400000;
    if (diffDays > 330 && diffDays < 400) {
      const diff = Math.abs(diffDays - 365);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = q;
      }
    }
  }
  return best;
}

const REVENUE_CONCEPTS = ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "SalesRevenueNet"];

function firstAvailable(facts, concepts, unit, extractor) {
  for (const c of concepts) {
    const v = extractor(facts, c, unit);
    if (v && v.length) return { concept: c, series: v };
  }
  return null;
}

export async function getFundamentals(ticker) {
  const cikLookup = await lookupCik(ticker);
  if (!cikLookup.available) return { available: false, reason: cikLookup.reason };

  const factsResult = await getCompanyFacts(cikLookup.cik);
  if (!factsResult.available) return { available: false, reason: factsResult.reason };
  const facts = factsResult.facts;

  const revenueAnnual = firstAvailable(facts, REVENUE_CONCEPTS, "USD", annualSeries);
  const revenueQuarterly = firstAvailable(facts, REVENUE_CONCEPTS, "USD", latestQuarterly);
  const netIncomeAnnual = annualSeries(facts, "NetIncomeLoss");
  const netIncomeQuarterly = latestQuarterly(facts, "NetIncomeLoss");
  const epsDilutedAnnual = annualSeries(facts, "EarningsPerShareDiluted", "USD/shares");
  const epsDilutedQuarterly = latestQuarterly(facts, "EarningsPerShareDiluted", "USD/shares");
  const grossProfitAnnual = annualSeries(facts, "GrossProfit");
  const operatingIncomeAnnual = annualSeries(facts, "OperatingIncomeLoss");
  const cash = latestQuarterly(facts, "CashAndCashEquivalentsAtCarryingValue", "USD", 1);
  const assets = latestQuarterly(facts, "Assets", "USD", 1);
  const liabilities = latestQuarterly(facts, "Liabilities", "USD", 1);
  const longTermDebt = latestQuarterly(facts, "LongTermDebtNoncurrent", "USD", 1);

  let revenueYoyLatestQuarterPct = null;
  if (revenueQuarterly?.series?.length) {
    const latest = revenueQuarterly.series[revenueQuarterly.series.length - 1];
    const prior = findYoyQuarter(revenueQuarterly.series, latest.end);
    revenueYoyLatestQuarterPct = pctChange(prior?.val, latest.val);
  }

  let revenueYoyLatestAnnualPct = null;
  if (revenueAnnual?.series?.length >= 2) {
    const s = revenueAnnual.series;
    revenueYoyLatestAnnualPct = pctChange(s[s.length - 2].val, s[s.length - 1].val);
  }

  const ttmEps = (() => {
    const q = epsDilutedQuarterly?.slice(-4);
    if (!q || q.length < 4) return null;
    return q.reduce((sum, e) => sum + e.val, 0);
  })();

  return {
    available: true,
    ticker,
    cik: cikLookup.cik,
    source: "SEC EDGAR XBRL company facts (official filings)",
    revenueAnnual: revenueAnnual?.series || null,
    revenueQuarterly: revenueQuarterly?.series || null,
    revenueConceptUsed: revenueAnnual?.concept || revenueQuarterly?.concept || null,
    revenueYoyLatestQuarterPct,
    revenueYoyLatestAnnualPct,
    netIncomeAnnual,
    netIncomeQuarterly,
    epsDilutedAnnual,
    epsDilutedQuarterly,
    ttmDilutedEps: ttmEps,
    grossProfitAnnual,
    operatingIncomeAnnual,
    cashAndEquivalents: cash?.[0] || null,
    totalAssets: assets?.[0] || null,
    totalLiabilities: liabilities?.[0] || null,
    longTermDebtNoncurrent: longTermDebt?.[0] || null,
    note:
      "Derived from as-filed XBRL tags; some companies use non-standard tag names and a field may " +
      "legitimately come back null. Treat null as 'not disclosed under a tag this tool checks', not zero.",
  };
}

export function trailingPE(price, ttmDilutedEps) {
  if (price == null || !ttmDilutedEps || ttmDilutedEps <= 0) return null;
  return price / ttmDilutedEps;
}
