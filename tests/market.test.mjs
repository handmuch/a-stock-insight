import test from "node:test";
import assert from "node:assert/strict";
import { symbol, indicators, sparkPoints } from "../src/market.ts";
test("交易所消歧及输入校验", () => {
  for (const [input, key] of [
    ["000001", "sz000001"],
    ["SH000001", "sh000001"],
    ["600000", "sh600000"],
    ["920001", "bj920001"],
    ["510300", "sh510300"],
    ["0000", null],
    ["/123456", null],
  ])
    assert.equal(symbol(input), key);
});
const bars = Array.from({ length: 21 }, (_, i) => [
  "day",
  i + 1,
  i + 1,
  i + 1,
  i + 1,
  100,
]);
test("均线与总体标准差", () => {
  const r = indicators(bars);
  assert.equal(r.MA5, 19);
  assert.equal(r.MA20, 11.5);
  assert.equal(r.MA250, null);
  assert.equal(r.BOLL上, 11.5 + 2 * Math.sqrt(33.25));
});
test("突破和量比基准排除当日", () => {
  const r = indicators([...bars, ["today", 100, 110, 99, 111, 200]]);
  assert.equal(r.前高, 21);
  assert.equal(r.前低, 2);
  assert.equal(r.ratio, 2);
});
test("样本不足不填零", () => {
  const r = indicators(bars.slice(0, 4));
  assert.equal(r.BOLL下, null);
  assert.equal(r.ratio, null);
  assert.equal(r.前低, null);
});
test("大数值与平盘缩略图不越界", () => {
  assert.equal(sparkPoints([3000, 3500, 4000]), "0,45 75,24 150,3");
  assert.equal(sparkPoints([20, 20]), "0,24 150,24");
});
import { refreshWindow } from "../src/market.ts";
test("北京时间、午休、周末、节日与盘后补刷", () => {
  const active = (s) => refreshWindow(new Date("2026-" + s + ":00+08:00"));
  for (const t of ["12-17T09:30", "12-17T14:59", "12-17T15:05"])
    assert.equal(active(t), true);
  for (const t of ["12-17T11:31", "12-17T18:00", "12-19T13:05", "10-01T10:00"])
    assert.equal(active(t), false);
});

import { dailyHistory } from "../src/market.ts";
test("日线落后时保留历史，核验失败排除报价当天及之后的记录", () => {
  const days = ["2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19"].map(
    (day) => [day, 10, 10, 9, 11, 30],
  );
  const quote = { time: "2026-12-18 14:13:39", matches: false, bars: days };
  assert.deepEqual(dailyHistory(quote), days.slice(0, 2));
  assert.deepEqual(
    dailyHistory({ ...quote, bars: days.slice(0, 2) }),
    days.slice(0, 2),
  );
  assert.deepEqual(dailyHistory({ ...quote, bars: days.slice(2) }), []);
  assert.equal(dailyHistory({ ...quote, matches: true }), days);
});

test("前端共用交易日历，跨年与长假不误刷新", () => {
  const active = (day) => refreshWindow(new Date(day + "T10:00:00+08:00"));
  assert.equal(active("2025-10-08"), false);
  assert.equal(active("2025-10-09"), true);
  assert.equal(active("2026-02-23"), false);
  assert.equal(active("2026-02-24"), true);
});
