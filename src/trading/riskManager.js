// The deterministic risk/execution-separation layer described in the
// agent's operating prompt: "A separate deterministic risk/execution
// system must be responsible for account-level risk limits, maximum
// position size, maximum daily loss, buying-power checks, duplicate-order
// prevention, market-hours checks..."
//
// Nothing here calls the LLM and nothing here is influenced by "confidence".
// It only ever consumes the LLM's proposed entry/stop/target as *inputs* and
// either sizes them against real account-risk parameters or blocks them.
// This module places no orders — there is no broker integration — it
// produces the sizing/gating verdict a human or a real execution system
// would act on.

export function checkMarketHours(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "numeric",
    minute: "numeric",
    hour12: false,
  }).formatToParts(now);

  const get = (type) => parts.find((p) => p.type === type)?.value;
  const weekday = get("weekday");
  const hour = Number(get("hour"));
  const minute = Number(get("minute"));
  const minutesSinceMidnight = hour * 60 + minute;

  const isWeekday = !["Sat", "Sun"].includes(weekday);
  const withinRegularHours = minutesSinceMidnight >= 9 * 60 + 30 && minutesSinceMidnight < 16 * 60;
  const isOpen = isWeekday && withinRegularHours;

  return {
    isOpen,
    weekday,
    localTimeEt: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    note: "Approximate: regular NYSE/Nasdaq session only, no market-holiday calendar. Verify against a real market-hours source before live execution.",
  };
}

export function computePositionSize({
  direction, // "long" | "short"
  entry,
  stop,
  target,
  accountSize,
  maxRiskPctPerTrade,
  maxPositionPct,
}) {
  const warnings = [];

  if (!accountSize || accountSize <= 0) {
    return {
      ok: false,
      reason: "MISSING INFORMATION: account size is not configured (ACCOUNT_SIZE in .env). Cannot size a position without it.",
    };
  }
  if (entry == null || stop == null) {
    return { ok: false, reason: "MISSING INFORMATION: entry and/or stop price were not provided." };
  }
  if (direction !== "long" && direction !== "short") {
    return { ok: false, reason: `Invalid direction '${direction}'; expected "long" or "short".` };
  }

  const riskPerUnit = direction === "long" ? entry - stop : stop - entry;
  if (!(riskPerUnit > 0)) {
    return {
      ok: false,
      reason:
        `Invalid stop placement for a ${direction} trade: stop must be ${direction === "long" ? "below" : "above"} entry. ` +
        `Got entry=${entry}, stop=${stop}.`,
    };
  }

  let rewardPerUnit = null;
  let riskRewardRatio = null;
  if (target != null) {
    rewardPerUnit = direction === "long" ? target - entry : entry - target;
    if (rewardPerUnit <= 0) {
      warnings.push(
        `Target ${target} is on the wrong side of entry for a ${direction} trade — reward is non-positive.`
      );
    } else {
      riskRewardRatio = rewardPerUnit / riskPerUnit;
    }
  } else {
    warnings.push("No target provided — risk/reward ratio cannot be computed.");
  }

  const maxDollarRisk = accountSize * (maxRiskPctPerTrade / 100);
  const unitsByRisk = Math.floor(maxDollarRisk / riskPerUnit);

  const maxPositionDollars = accountSize * (maxPositionPct / 100);
  const unitsByBuyingPower = Math.floor(maxPositionDollars / entry);

  let units = Math.min(unitsByRisk, unitsByBuyingPower);
  if (unitsByBuyingPower < unitsByRisk) {
    warnings.push(
      `Position capped by max-position-size rule (${maxPositionPct}% of account) rather than by risk-per-trade.`
    );
  }
  if (units <= 0) {
    warnings.push("Computed position size rounds to zero units at current risk/account parameters.");
    units = 0;
  }

  return {
    ok: true,
    direction,
    entry,
    stop,
    target: target ?? null,
    riskPerUnit,
    rewardPerUnit,
    riskRewardRatio,
    maxDollarRisk: Number(maxDollarRisk.toFixed(2)),
    units,
    dollarRiskAtSize: Number((units * riskPerUnit).toFixed(2)),
    positionValue: Number((units * entry).toFixed(2)),
    positionPctOfAccount: Number(((units * entry) / accountSize) * 100).toFixed(2),
    warnings,
  };
}

export function checkDuplicatePosition(journal, ticker) {
  const open = (journal.trades || []).filter((t) => t.ticker === ticker && t.status === "open");
  if (open.length === 0) return { duplicate: false };
  return {
    duplicate: true,
    reason: `An open position in ${ticker} already exists in the journal (opened ${open[0].entryDate}, direction ${open[0].direction}). Duplicate-order prevention blocks a second entry.`,
    existing: open[0],
  };
}

export function checkDailyLoss(journal, { accountSize, maxDailyLossPct, now = new Date() }) {
  if (!accountSize || accountSize <= 0) {
    return { breached: false, note: "Cannot evaluate daily-loss limit without a configured account size." };
  }
  const today = now.toISOString().slice(0, 10);
  const closedToday = (journal.trades || []).filter((t) => t.status === "closed" && (t.exitDate || "").slice(0, 10) === today);
  const realizedPnl = closedToday.reduce((sum, t) => sum + (t.realizedPnl || 0), 0);
  const maxDailyLossDollars = accountSize * (maxDailyLossPct / 100);
  const breached = realizedPnl < 0 && Math.abs(realizedPnl) >= maxDailyLossDollars;
  return {
    breached,
    realizedPnlToday: Number(realizedPnl.toFixed(2)),
    maxDailyLossDollars: Number(maxDailyLossDollars.toFixed(2)),
    reason: breached
      ? `Realized loss today ($${Math.abs(realizedPnl).toFixed(2)}) has reached the daily loss limit ($${maxDailyLossDollars.toFixed(2)}). New entries are blocked for the rest of the day.`
      : null,
  };
}

// Combines every deterministic check into one execution-readiness verdict
// for a proposed BUY/SHORT. This is the gate the LLM's proposal must pass
// through — it can override nothing here.
export function validateProposal({ decision, ticker, direction, entry, stop, target, config, journal, now = new Date() }) {
  const blockers = [];
  const warnings = [];

  if (decision === "NO TRADE" || decision === "SELL" || decision === "COVER") {
    // Sizing/gating only applies to new risk-on entries (BUY/SHORT).
    return { executionReady: decision !== "NO TRADE", blockers, warnings, positionSizing: null, marketHours: checkMarketHours(now) };
  }

  const marketHours = checkMarketHours(now);
  if (!marketHours.isOpen) {
    warnings.push(`Market appears closed (${marketHours.weekday} ${marketHours.localTimeEt} ET). Order would need to queue for next session.`);
  }

  const dup = checkDuplicatePosition(journal, ticker);
  if (dup.duplicate) blockers.push(dup.reason);

  const dailyLoss = checkDailyLoss(journal, {
    accountSize: config.accountSize,
    maxDailyLossPct: config.maxDailyLossPct,
    now,
  });
  if (dailyLoss.breached) blockers.push(dailyLoss.reason);

  const sizing = computePositionSize({
    direction,
    entry,
    stop,
    target,
    accountSize: config.accountSize,
    maxRiskPctPerTrade: config.maxRiskPctPerTrade,
    maxPositionPct: config.maxPositionPct,
  });

  if (!sizing.ok) {
    blockers.push(sizing.reason);
  } else {
    warnings.push(...sizing.warnings);
    if (sizing.units <= 0) blockers.push("Position size computed as 0 units — trade cannot be sized under current risk parameters.");
  }

  return {
    executionReady: blockers.length === 0,
    blockers,
    warnings,
    positionSizing: sizing.ok ? sizing : null,
    marketHours,
    dailyLoss,
  };
}
