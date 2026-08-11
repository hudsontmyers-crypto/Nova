import { test } from "node:test";
import assert from "node:assert/strict";
import {
  sma,
  ema,
  rsi,
  macd,
  atr,
  bollingerBands,
  trailingReturnPct,
  buildTechnicalSnapshot,
} from "../src/trading/indicators.js";

test("sma computes a simple moving average", () => {
  assert.equal(sma([1, 2, 3, 4, 5], 5), 3);
  assert.equal(sma([1, 2, 3], 5), null);
});

test("ema converges toward recent values faster than sma", () => {
  const values = [10, 10, 10, 10, 10, 20, 20, 20, 20, 20];
  const smaVal = sma(values, 10);
  const emaVal = ema(values, 5);
  assert.ok(emaVal > smaVal, "EMA should weight recent (higher) values more heavily than SMA");
});

test("rsi is 100 when there are no losses", () => {
  const closes = Array.from({ length: 20 }, (_, i) => 100 + i);
  assert.equal(rsi(closes, 14), 100);
});

test("rsi is between 0 and 100 for mixed data", () => {
  const closes = [100, 102, 101, 105, 103, 107, 106, 110, 108, 112, 111, 115, 113, 118, 116];
  const value = rsi(closes, 14);
  assert.ok(value > 0 && value < 100);
});

test("macd returns null when insufficient history", () => {
  assert.equal(macd([1, 2, 3]), null);
});

test("macd returns line/signal/histogram for enough history", () => {
  const closes = Array.from({ length: 40 }, (_, i) => 100 + Math.sin(i / 3) * 5 + i * 0.5);
  const result = macd(closes);
  assert.ok(result);
  assert.equal(typeof result.line, "number");
  assert.equal(typeof result.signal, "number");
  assert.equal(result.histogram, result.line - result.signal);
});

test("atr is positive for volatile series", () => {
  const series = Array.from({ length: 20 }, (_, i) => ({
    date: `2024-01-${String(i + 1).padStart(2, "0")}`,
    open: 100,
    high: 105 + i,
    low: 95 + i,
    close: 100 + i,
    volume: 1000,
  }));
  const value = atr(series, 14);
  assert.ok(value > 0);
});

test("bollingerBands upper is above mid is above lower", () => {
  const closes = Array.from({ length: 25 }, () => 100 + Math.random() * 10 - 5);
  const bands = bollingerBands(closes, 20, 2);
  assert.ok(bands.upper > bands.mid);
  assert.ok(bands.mid > bands.lower);
});

test("trailingReturnPct computes percent change over N bars", () => {
  const closes = [100, 100, 100, 100, 110];
  assert.equal(trailingReturnPct(closes, 4), 10);
});

test("buildTechnicalSnapshot flags insufficient data instead of guessing", () => {
  const snapshot = buildTechnicalSnapshot([{ date: "2024-01-01", open: 1, high: 1, low: 1, close: 1, volume: 1 }]);
  assert.equal(snapshot.available, false);
  assert.ok(snapshot.reason);
});

test("buildTechnicalSnapshot produces a full set of fields with enough history", () => {
  const series = Array.from({ length: 300 }, (_, i) => {
    const price = 100 + i * 0.2 + Math.sin(i / 10) * 3;
    return {
      date: new Date(2023, 0, i + 1).toISOString().slice(0, 10),
      open: price,
      high: price + 1,
      low: price - 1,
      close: price,
      volume: 1_000_000 + (i % 5) * 10000,
    };
  });
  const snapshot = buildTechnicalSnapshot(series);
  assert.equal(snapshot.available, true);
  assert.equal(typeof snapshot.price, "number");
  assert.equal(typeof snapshot.sma50, "number");
  assert.equal(typeof snapshot.rsi14, "number");
  assert.ok(snapshot.trend.structure);
  assert.ok(snapshot.supportResistance.resistance >= snapshot.price || snapshot.supportResistance.resistance != null);
});
