// Trade journal for CONTINUOUS LEARNING: every proposal is recorded, and
// closing a trade captures MFE/MAE (computed from real price history, not
// guessed) alongside the operator's own correctness assessment. Aggregation
// is left as plain stats — this module deliberately never auto-adjusts any
// strategy parameter from journal results ("Do NOT modify your strategy
// simply because of one losing trade").
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { getDailyHistory } from "./dataProviders/stooq.js";

async function ensureDir(filePath) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
}

export async function loadJournal() {
  try {
    const text = await fs.readFile(config.journalPath, "utf8");
    return JSON.parse(text);
  } catch (err) {
    if (err.code === "ENOENT") return { trades: [] };
    throw err;
  }
}

export async function saveJournal(journal) {
  await ensureDir(config.journalPath);
  await fs.writeFile(config.journalPath, JSON.stringify(journal, null, 2));
}

function nextId(journal) {
  return (journal.trades.reduce((max, t) => Math.max(max, t.id || 0), 0) || 0) + 1;
}

export async function recordProposal({
  ticker,
  decision,
  direction,
  thesisSummary,
  confidence,
  entryPrice,
  stopPrice,
  targetPrice,
  secondaryTargetPrice,
  positionSizing,
}) {
  const journal = await loadJournal();
  const id = nextId(journal);
  const trade = {
    id,
    ticker,
    decision,
    direction,
    status: "proposed",
    thesisSummary,
    confidence,
    entryPrice: entryPrice ?? null,
    stopPrice: stopPrice ?? null,
    targetPrice: targetPrice ?? null,
    secondaryTargetPrice: secondaryTargetPrice ?? null,
    proposedPositionSize: positionSizing?.units ?? null,
    proposedDollarRisk: positionSizing?.dollarRiskAtSize ?? null,
    createdAt: new Date().toISOString(),
    entryDate: null,
    filledPrice: null,
    exitDate: null,
    exitPrice: null,
    exitReason: null,
    realizedPnl: null,
    mfe: null,
    mae: null,
    thesisCorrect: null,
    notes: null,
  };
  journal.trades.push(trade);
  await saveJournal(journal);
  return trade;
}

export async function openPosition(id, { entryDate, filledPrice }) {
  const journal = await loadJournal();
  const trade = journal.trades.find((t) => t.id === Number(id));
  if (!trade) throw new Error(`No journal entry with id ${id}`);
  if (trade.status !== "proposed") throw new Error(`Trade ${id} is not in 'proposed' status (currently '${trade.status}').`);
  trade.status = "open";
  trade.entryDate = entryDate;
  trade.filledPrice = filledPrice;
  await saveJournal(journal);
  return trade;
}

export async function closeTrade(id, { exitDate, exitPrice, exitReason, thesisCorrect, notes }) {
  const journal = await loadJournal();
  const trade = journal.trades.find((t) => t.id === Number(id));
  if (!trade) throw new Error(`No journal entry with id ${id}`);
  if (trade.status !== "open") throw new Error(`Trade ${id} is not 'open' (currently '${trade.status}').`);

  const entryPrice = trade.filledPrice ?? trade.entryPrice;
  const isLong = trade.direction === "long";
  const realizedPnlPerUnit = isLong ? exitPrice - entryPrice : entryPrice - exitPrice;
  const realizedPnl = trade.proposedPositionSize ? realizedPnlPerUnit * trade.proposedPositionSize : realizedPnlPerUnit;

  let mfe = null;
  let mae = null;
  const hist = await getDailyHistory(trade.ticker, { years: 2 });
  if (hist.available && trade.entryDate) {
    const window = hist.series.filter((c) => c.date >= trade.entryDate && c.date <= exitDate);
    if (window.length > 0) {
      const maxHigh = Math.max(...window.map((c) => c.high));
      const minLow = Math.min(...window.map((c) => c.low));
      mfe = isLong ? maxHigh - entryPrice : entryPrice - minLow;
      mae = isLong ? entryPrice - minLow : maxHigh - entryPrice;
    }
  }

  trade.status = "closed";
  trade.exitDate = exitDate;
  trade.exitPrice = exitPrice;
  trade.exitReason = exitReason ?? null;
  trade.realizedPnl = Number(realizedPnl.toFixed(2));
  trade.mfe = mfe != null ? Number(mfe.toFixed(4)) : null;
  trade.mae = mae != null ? Number(mae.toFixed(4)) : null;
  trade.thesisCorrect = thesisCorrect ?? null;
  trade.notes = notes ?? null;

  await saveJournal(journal);
  return trade;
}

export function reviewPatterns(journal) {
  const closed = journal.trades.filter((t) => t.status === "closed");
  if (closed.length === 0) {
    return { count: 0, note: "No closed trades yet." };
  }
  const wins = closed.filter((t) => t.realizedPnl > 0);
  const losses = closed.filter((t) => t.realizedPnl <= 0);
  const avgR = closed.reduce((sum, t) => {
    if (!t.proposedDollarRisk) return sum;
    return sum + t.realizedPnl / t.proposedDollarRisk;
  }, 0) / closed.length;
  const thesisJudged = closed.filter((t) => t.thesisCorrect !== null);
  const thesisCorrectRate = thesisJudged.length
    ? thesisJudged.filter((t) => t.thesisCorrect).length / thesisJudged.length
    : null;

  return {
    count: closed.length,
    winRate: wins.length / closed.length,
    avgRealizedPnl: closed.reduce((s, t) => s + t.realizedPnl, 0) / closed.length,
    avgRMultiple: Number.isFinite(avgR) ? avgR : null,
    avgMfe: average(closed.map((t) => t.mfe).filter((v) => v != null)),
    avgMae: average(closed.map((t) => t.mae).filter((v) => v != null)),
    thesisCorrectRate,
    winCount: wins.length,
    lossCount: losses.length,
  };
}

function average(arr) {
  if (arr.length === 0) return null;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}
