import test from "node:test";
import assert from "node:assert/strict";
import { distribution, zones, retests, volumeSignals } from "../src/levels.ts";
import { swingLines } from "../src/technical.ts";
const b = Array.from({ length: 24 }, (_, i) => [String(i), 10, 10, 9, 11, 100]);
test("区间均摊守恒，平价归单桶，无量为空", () => {
  const dist = distribution([...b, ["end", 11, 11, 11, 11, 300]]);
  assert.ok(
    Math.abs(dist.bins.reduce((s, x) => s + x.weight, 0) - 2700) < 1e-6,
  );
  assert.equal(distribution([["x", 10, 10, 10, 10, 10]]).avg, 10);
  assert.equal(distribution([["x", 10, 10, 10, 10, 0]]), null);
});
test("支撑压力分侧聚合，不跨过现价", () => {
  const [a, c] = zones(10, 0.2, {
    ma: 9.999,
    boll: 9.96,
    peak: 8,
    res: 10.001,
  });
  assert.deepEqual(a.labels, ["ma", "boll"]);
  assert.ok(a.high <= 10 && c.low >= 10);
});
test("未收盘不产生全天量价信号，放量突破比较前20根", () => {
  const bars = [...b, ["end", 11, 12, 11, 12, 200]];
  assert.deepEqual(volumeSignals(bars, 10, true), []);
  assert.ok(volumeSignals(bars, 10, false).includes("放量突破"));
});
test("仅统计可观察满五天的回踩", () => {
  const bars = b.map((r, i) => [r[0], 10 + i, 10 + i, 1, 11 + i, 10]);
  assert.equal(retests(bars.slice(0, 10), 5).count, 0);
  const r = retests(bars.slice(0, 11), 5);
  assert.equal(r.count, 1);
  assert.equal(r.held, 1);
});
test("分型等待两根后续蜡烛确认", () => {
  const bars = [1, 2, 6, 2, 1, 2, 8, 2, 1].map((v, i) => [
    String(i),
    1,
    1,
    1,
    v,
    100,
  ]);
  assert.equal(swingLines(bars.slice(0, -1)).length, 0);
  assert.equal(swingLines(bars)[0].slope, 0.5);
});
