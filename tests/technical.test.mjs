import test from "node:test";
import assert from "node:assert/strict";
import {
  aggregate,
  studies,
  channel,
  bollinger,
  trend,
} from "../src/technical.ts";
const b = Array.from({ length: 80 }, (_, i) => [
  String(i),
  9 + i,
  10 + i,
  8 + i,
  11 + i,
  10,
]);
test("周线跨年以周一分组，保留首开末收高低和量", () => {
  const bars = [
    ["2025-12-31", 9, 10, 8, 11, 10],
    ["2026-01-02", 10, 11, 9, 13, 20],
    ["2026-01-05", 11, 10, 8, 12, 30],
  ];
  assert.deepEqual(aggregate(bars, "week"), [
    ["2026-01-02", 9, 11, 8, 13, 30],
    bars[2],
  ]);
  assert.equal(aggregate(bars, "month")[1][5], 50);
});
test("单调上涨、预热、回归线和均线排列", () => {
  const s = studies(b);
  assert.equal(s[13].RSI, null);
  assert.equal(s[14].RSI, 100);
  assert.ok(Math.abs(s[30].ATR - 3) < 1e-8);
  assert.equal(s[79].OBV, 790);
  assert.equal(s[30].MACD, null);
  assert.equal(channel(b).slope, 1);
  assert.equal(channel(b).margin, 0);
  assert.ok(trend(b).includes("均线多头排列"));
  assert.equal(channel(b.slice(0, 20)), null);
});
test("平盘不产生无穷值", () => {
  const flat = Array(100).fill(["2026-03-01", 10, 10, 10, 10, 0]);
  assert.equal(bollinger(flat).position, null);
  assert.equal(studies(flat).at(-1).RSI, null);
  assert.ok(
    Object.values(studies(flat).at(-1)).every(
      (n) => n === null || Number.isFinite(n),
    ),
  );
});
test("分钟近似 VWAP 每日重置", () => {
  const x = studies([
    ["2026-01-05 15:00", 10, 10, 10, 10, 10],
    ["2026-01-06 09:31", 12, 12, 12, 12, 20],
  ]);
  assert.equal(x[1].VWAP, 12);
});
