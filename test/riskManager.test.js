import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkMarketHours,
  computePositionSize,
  checkDuplicatePosition,
  checkDailyLoss,
  validateProposal,
} from "../src/trading/riskManager.js";

test("computePositionSize sizes a long trade from risk-per-trade cap", () => {
  const result = computePositionSize({
    direction: "long",
    entry: 100,
    stop: 95,
    target: 115,
    accountSize: 100000,
    maxRiskPctPerTrade: 1, // $1000 max risk
    maxPositionPct: 100,
  });
  assert.equal(result.ok, true);
  assert.equal(result.riskPerUnit, 5);
  assert.equal(result.rewardPerUnit, 15);
  assert.equal(result.riskRewardRatio, 3);
  assert.equal(result.units, 200); // 1000 / 5
  assert.equal(result.dollarRiskAtSize, 1000);
});

test("computePositionSize sizes a short trade with inverted risk math", () => {
  const result = computePositionSize({
    direction: "short",
    entry: 50,
    stop: 55,
    target: 40,
    accountSize: 50000,
    maxRiskPctPerTrade: 2, // $1000
    maxPositionPct: 100,
  });
  assert.equal(result.ok, true);
  assert.equal(result.riskPerUnit, 5);
  assert.equal(result.rewardPerUnit, 10);
  assert.equal(result.riskRewardRatio, 2);
  assert.equal(result.units, 200);
});

test("computePositionSize rejects a stop on the wrong side of entry", () => {
  const result = computePositionSize({
    direction: "long",
    entry: 100,
    stop: 105, // above entry on a long -> invalid
    target: 120,
    accountSize: 100000,
    maxRiskPctPerTrade: 1,
    maxPositionPct: 100,
  });
  assert.equal(result.ok, false);
  assert.match(result.reason, /Invalid stop placement/);
});

test("computePositionSize refuses to invent an account size", () => {
  const result = computePositionSize({
    direction: "long",
    entry: 100,
    stop: 95,
    target: 110,
    accountSize: 0,
    maxRiskPctPerTrade: 1,
    maxPositionPct: 100,
  });
  assert.equal(result.ok, false);
  assert.match(result.reason, /MISSING INFORMATION/);
});

test("computePositionSize caps size by max-position (buying power) rule", () => {
  const result = computePositionSize({
    direction: "long",
    entry: 100,
    stop: 99, // tiny risk per unit -> risk-based size would be huge
    target: 110,
    accountSize: 10000,
    maxRiskPctPerTrade: 5, // $500 risk budget -> 500 units by risk
    maxPositionPct: 20, // but only $2000 of buying power allowed -> 20 units
  });
  assert.equal(result.ok, true);
  assert.equal(result.units, 20);
  assert.ok(result.warnings.some((w) => /max-position-size/.test(w)));
});

test("checkDuplicatePosition finds an existing open trade in the same ticker", () => {
  const journal = { trades: [{ ticker: "AAPL", status: "open", direction: "long", entryDate: "2026-01-01" }] };
  const result = checkDuplicatePosition(journal, "AAPL");
  assert.equal(result.duplicate, true);
});

test("checkDuplicatePosition is clean when no open trade exists", () => {
  const journal = { trades: [{ ticker: "AAPL", status: "closed", direction: "long" }] };
  const result = checkDuplicatePosition(journal, "AAPL");
  assert.equal(result.duplicate, false);
});

test("checkDailyLoss breaches when today's realized loss hits the cap", () => {
  const today = new Date().toISOString().slice(0, 10);
  const journal = {
    trades: [{ status: "closed", exitDate: `${today}T15:00:00Z`, realizedPnl: -600 }],
  };
  const result = checkDailyLoss(journal, { accountSize: 10000, maxDailyLossPct: 5 }); // cap = $500
  assert.equal(result.breached, true);
});

test("checkDailyLoss does not breach on a profitable day", () => {
  const today = new Date().toISOString().slice(0, 10);
  const journal = {
    trades: [{ status: "closed", exitDate: `${today}T15:00:00Z`, realizedPnl: 600 }],
  };
  const result = checkDailyLoss(journal, { accountSize: 10000, maxDailyLossPct: 5 });
  assert.equal(result.breached, false);
});

test("checkMarketHours returns a well-formed verdict", () => {
  const result = checkMarketHours(new Date("2026-01-06T15:00:00Z")); // Tuesday
  assert.equal(typeof result.isOpen, "boolean");
  assert.ok(result.weekday);
});

test("validateProposal blocks execution when a duplicate position exists", () => {
  const journal = { trades: [{ ticker: "MSFT", status: "open", direction: "long" }] };
  const verdict = validateProposal({
    decision: "BUY",
    ticker: "MSFT",
    direction: "long",
    entry: 400,
    stop: 390,
    target: 420,
    config: { accountSize: 100000, maxRiskPctPerTrade: 1, maxPositionPct: 20, maxDailyLossPct: 3 },
    journal,
    now: new Date("2026-01-06T15:00:00Z"),
  });
  assert.equal(verdict.executionReady, false);
  assert.ok(verdict.blockers.length > 0);
});

test("validateProposal is execution-ready for a clean BUY proposal", () => {
  const journal = { trades: [] };
  const verdict = validateProposal({
    decision: "BUY",
    ticker: "MSFT",
    direction: "long",
    entry: 400,
    stop: 390,
    target: 430,
    config: { accountSize: 100000, maxRiskPctPerTrade: 1, maxPositionPct: 20, maxDailyLossPct: 3 },
    journal,
    now: new Date("2026-01-06T15:00:00Z"),
  });
  assert.equal(verdict.executionReady, true);
  assert.ok(verdict.positionSizing.units > 0);
});

test("validateProposal treats NO TRADE as trivially execution-ready with no sizing", () => {
  const verdict = validateProposal({
    decision: "NO TRADE",
    ticker: "N/A",
    direction: null,
    entry: null,
    stop: null,
    target: null,
    config: { accountSize: 100000, maxRiskPctPerTrade: 1, maxPositionPct: 20, maxDailyLossPct: 3 },
    journal: { trades: [] },
  });
  assert.equal(verdict.positionSizing, null);
});
