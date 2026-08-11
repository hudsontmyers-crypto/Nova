// Pure technical-analysis math. No network calls, no LLM calls — every
// number here is computed directly from the OHLCV series it's given, so it
// can be unit tested and trusted the same way regardless of which data
// provider produced the candles.
//
// `series` throughout is an ascending-by-date array of
// { date, open, high, low, close, volume }.

export function sma(values, period) {
  if (values.length < period) return null;
  const slice = values.slice(values.length - period);
  return slice.reduce((a, b) => a + b, 0) / period;
}

export function smaSeries(values, period) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function emaSeries(values, period) {
  const out = new Array(values.length).fill(null);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  const seed = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  out[period - 1] = seed;
  for (let i = period; i < values.length; i++) {
    out[i] = values[i] * k + out[i - 1] * (1 - k);
  }
  return out;
}

export function ema(values, period) {
  const s = emaSeries(values, period);
  return s[s.length - 1];
}

export function stddev(values, period) {
  if (values.length < period) return null;
  const slice = values.slice(values.length - period);
  const mean = slice.reduce((a, b) => a + b, 0) / period;
  const variance = slice.reduce((a, b) => a + (b - mean) ** 2, 0) / period;
  return Math.sqrt(variance);
}

// Wilder's RSI.
export function rsi(closes, period = 14) {
  if (closes.length < period + 1) return null;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export function macd(closes, fast = 12, slow = 26, signalPeriod = 9) {
  if (closes.length < slow + signalPeriod) return null;
  const emaFast = emaSeries(closes, fast);
  const emaSlow = emaSeries(closes, slow);
  const macdLine = closes.map((_, i) =>
    emaFast[i] != null && emaSlow[i] != null ? emaFast[i] - emaSlow[i] : null
  );
  const macdValues = macdLine.filter((v) => v != null);
  const signalSeries = emaSeries(macdValues, signalPeriod);
  const signal = signalSeries[signalSeries.length - 1];
  const line = macdLine[macdLine.length - 1];
  return { line, signal, histogram: line - signal };
}

// Wilder's ATR (average true range).
export function atr(series, period = 14) {
  if (series.length < period + 1) return null;
  const trs = [];
  for (let i = 1; i < series.length; i++) {
    const cur = series[i];
    const prevClose = series[i - 1].close;
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prevClose),
      Math.abs(cur.low - prevClose)
    );
    trs.push(tr);
  }
  let avg = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < trs.length; i++) {
    avg = (avg * (period - 1) + trs[i]) / period;
  }
  return avg;
}

export function bollingerBands(closes, period = 20, mult = 2) {
  const mid = sma(closes, period);
  const sd = stddev(closes, period);
  if (mid == null || sd == null) return null;
  return { mid, upper: mid + mult * sd, lower: mid - mult * sd, bandwidthPct: (mult * sd * 2) / mid * 100 };
}

export function avgVolume(series, period = 20) {
  return sma(series.map((c) => c.volume), period);
}

export function relativeVolume(series, period = 20) {
  const avg = avgVolume(series.slice(0, -1), period);
  const latest = series[series.length - 1]?.volume;
  if (!avg || latest == null) return null;
  return latest / avg;
}

// Daily "VWAP" proxy: cumulative volume-weighted typical price across the
// whole provided window. This is NOT a true intraday session VWAP — daily
// candles can't produce that — so callers must label it as an approximation.
export function anchoredTypicalPriceVWAP(series) {
  if (series.length === 0) return null;
  let pv = 0;
  let v = 0;
  for (const c of series) {
    const typical = (c.high + c.low + c.close) / 3;
    pv += typical * c.volume;
    v += c.volume;
  }
  if (v === 0) return null;
  return pv / v;
}

// Simple local-pivot detection: a bar is a pivot high/low if it's the
// max/min within `window` bars on each side.
export function findPivots(series, window = 3) {
  const highs = [];
  const lows = [];
  for (let i = window; i < series.length - window; i++) {
    const slice = series.slice(i - window, i + window + 1);
    const cur = series[i];
    if (cur.high === Math.max(...slice.map((c) => c.high))) {
      highs.push({ index: i, date: cur.date, price: cur.high });
    }
    if (cur.low === Math.min(...slice.map((c) => c.low))) {
      lows.push({ index: i, date: cur.date, price: cur.low });
    }
  }
  return { highs, lows };
}

// Nearest pivot-based support (below price) and resistance (above price)
// from recent swing points, plus the rolling window high/low as a fallback.
export function supportResistance(series, { pivotWindow = 3, lookback = 120 } = {}) {
  const recent = series.slice(-lookback);
  const { highs, lows } = findPivots(recent, pivotWindow);
  const price = series[series.length - 1].close;

  const resistanceCandidates = highs.map((h) => h.price).filter((p) => p > price).sort((a, b) => a - b);
  const supportCandidates = lows.map((l) => l.price).filter((p) => p < price).sort((a, b) => b - a);

  return {
    resistance: resistanceCandidates[0] ?? Math.max(...recent.map((c) => c.high)),
    secondaryResistance: resistanceCandidates[1] ?? null,
    support: supportCandidates[0] ?? Math.min(...recent.map((c) => c.low)),
    secondarySupport: supportCandidates[1] ?? null,
    periodHigh: Math.max(...recent.map((c) => c.high)),
    periodLow: Math.min(...recent.map((c) => c.low)),
  };
}

// Trend classification from swing structure + moving-average alignment.
// Returns facts, not a verdict — the research agent interprets these.
export function trendStructure(series, { pivotWindow = 3, lookback = 120 } = {}) {
  const recent = series.slice(-lookback);
  const { highs, lows } = findPivots(recent, pivotWindow);
  const closes = series.map((c) => c.close);
  const price = closes[closes.length - 1];
  const sma50 = sma(closes, 50);
  const sma200 = sma(closes, 200);

  let structure = "insufficient_data";
  if (highs.length >= 2 && lows.length >= 2) {
    const lastTwoHighs = highs.slice(-2).map((h) => h.price);
    const lastTwoLows = lows.slice(-2).map((l) => l.price);
    const higherHighs = lastTwoHighs[1] > lastTwoHighs[0];
    const higherLows = lastTwoLows[1] > lastTwoLows[0];
    const lowerHighs = lastTwoHighs[1] < lastTwoHighs[0];
    const lowerLows = lastTwoLows[1] < lastTwoLows[0];
    if (higherHighs && higherLows) structure = "uptrend";
    else if (lowerHighs && lowerLows) structure = "downtrend";
    else structure = "mixed_or_ranging";
  }

  return {
    structure,
    price,
    sma50,
    sma200,
    priceAboveSma50: sma50 != null ? price > sma50 : null,
    priceAboveSma200: sma200 != null ? price > sma200 : null,
    sma50AboveSma200: sma50 != null && sma200 != null ? sma50 > sma200 : null,
    recentPivotHighs: highs.slice(-3),
    recentPivotLows: lows.slice(-3),
  };
}

// Trailing return over N bars, e.g. momentum(closes, 63) ~= 3-month return.
export function trailingReturnPct(closes, bars) {
  if (closes.length <= bars) return null;
  const past = closes[closes.length - 1 - bars];
  const now = closes[closes.length - 1];
  if (!past) return null;
  return ((now - past) / past) * 100;
}

export function buildTechnicalSnapshot(series) {
  if (!series || series.length < 30) {
    return { available: false, reason: "Insufficient price history (need 30+ daily bars)." };
  }
  const closes = series.map((c) => c.close);
  return {
    available: true,
    asOf: series[series.length - 1].date,
    price: closes[closes.length - 1],
    sma20: sma(closes, 20),
    sma50: sma(closes, 50),
    sma200: sma(closes, 200),
    ema20: ema(closes, 20),
    rsi14: rsi(closes, 14),
    macd: macd(closes),
    atr14: atr(series, 14),
    atrPctOfPrice: (() => {
      const a = atr(series, 14);
      return a != null ? (a / closes[closes.length - 1]) * 100 : null;
    })(),
    bollinger: bollingerBands(closes, 20, 2),
    avgVolume20: avgVolume(series, 20),
    relativeVolume: relativeVolume(series, 20),
    anchoredVWAP: anchoredTypicalPriceVWAP(series.slice(-20)),
    supportResistance: supportResistance(series),
    trend: trendStructure(series),
    return1m: trailingReturnPct(closes, 21),
    return3m: trailingReturnPct(closes, 63),
    return6m: trailingReturnPct(closes, 126),
    return12m: trailingReturnPct(closes, 252),
    fiftyTwoWeekHigh: Math.max(...series.slice(-252).map((c) => c.high)),
    fiftyTwoWeekLow: Math.min(...series.slice(-252).map((c) => c.low)),
  };
}
