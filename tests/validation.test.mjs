import test from "node:test";
import assert from "node:assert/strict";
import { summarize, percentage } from "../src/validation.ts";
test("待验、缺失与观望分开计数，命中率只算方向样本", () => {
  const rows = [
    { direction: 1, outcome: { hit: true, zone: 1, ratio: 1.2 } },
    { direction: -1, outcome: { hit: false, zone: 0, ratio: 1.5 } },
    { direction: 0, outcome: { hit: null, zone: 1, ratio: 1.1 } },
    { direction: 1, outcome: null },
    { direction: -1, outcome: { skipped: "停牌" } },
  ];
  assert.deepEqual(summarize(rows), {
    done: 3,
    calls: 2,
    hits: 1,
    inside: 1,
    breakouts: 2,
    confirmed: 1,
    pending: 1,
    skipped: 1,
  });
  assert.equal(percentage(2, 3), "66.7%");
  assert.equal(percentage(0, 0), "—");
});
