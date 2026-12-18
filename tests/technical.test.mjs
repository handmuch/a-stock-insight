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

import { intraday } from "../src/technical.ts";
test("分时按最新交易日重算均价，保留午休前后两端，空缺不补价", () => {
  const bars = [
    ["2026-12-17 15:00", 20, 20, 20, 20, 100],
    ["2026-12-18 09:30", 10, 10, 10, 10, 1],
    ["2026-12-18 11:30", 12, 12, 12, 12, 3],
    ["2026-12-18 13:01", 14, 14, 14, 14, 1],
  ];
  const points = intraday(bars);
  assert.equal(points.length, 241);
  assert.equal(points[0].average, 10);
  assert.equal(points[1].bar, null);
  assert.equal(points[120].time, "11:30");
  assert.equal(points[120].average, 11.5);
  assert.equal(points[121].time, "13:01");
  assert.equal(points[121].average, 12);
  assert.equal(points.at(-1).time, "15:00");
  assert.equal(points.at(-1).bar, null);
  assert.equal(
    intraday([["2026-12-18 09:31", 10, 10, 10, 10, 0]])[1].average,
    null,
  );
});
