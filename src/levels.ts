import type { Bar } from "./market";

export function distribution(bars: Bar[], limit = 120) {
  const rows = bars.slice(-limit);
  const volume = rows.reduce((s, b) => s + b[5], 0);
  if (!volume) return null;
  const floor = Math.min(...rows.map((b) => b[3])),
    top = Math.max(...rows.map((b) => b[4]));
  const n = top === floor ? 1 : 36,
    step = (top - floor) / n;
  const bins = Array.from({ length: n }, (_, i) => ({
    price: floor + (i + 0.5) * step,
    weight: 0,
  }));
  // Approximate uniform trading within each candle. A flat bar belongs to a single bucket.
  for (const [, , , lo, hi, v] of rows) {
    if (lo === hi) {
      bins[
        step ? Math.min(n - 1, Math.floor((lo - floor) / step)) : 0
      ].weight += v;
      continue;
    }
    for (let i = 0; i < n; i++) {
      const overlap =
        Math.min(hi, floor + step * (i + 1)) - Math.max(lo, floor + step * i);
      if (overlap > 0) bins[i].weight += (v * overlap) / (hi - lo);
    }
  }
  const quantile = (p: number) => {
    let sum = 0;
    for (const bin of bins) {
      sum += bin.weight;
      if (sum >= volume * p) return bin.price;
    }
    return top;
  };
  const peak = bins.reduce((a, x) => (x.weight > a.weight ? x : a));
  const avg = bins.reduce((s, x) => s + x.price * x.weight, 0) / volume;
  const below =
    bins
      .filter((x) => x.price < rows.at(-1)![2])
      .reduce((s, x) => s + x.weight, 0) / volume;
  return {
    bins,
    peak,
    avg,
    below,
    volume,
    count: rows.length,
    range70: [quantile(0.15), quantile(0.85)],
    range90: [quantile(0.05), quantile(0.95)],
  };
}

export function zones(
  price: number,
  atr: number | null,
  levels: Record<string, number | null>,
) {
  const tolerance = Math.max(
    0.003 * price,
    Math.min((atr ?? 0) * 0.25, 0.012 * price),
  );
  const out: { low: number; high: number; labels: string[]; side: string }[] =
    [];
  for (const side of ["支撑", "压力"]) {
    const candidates = Object.entries(levels)
      .filter(
        ([, v]) =>
          v !== null && v > 0 && (side === "支撑" ? v < price : v > price),
      )
      .sort((a, b) => Math.abs(a[1]! - price) - Math.abs(b[1]! - price));
    const first = candidates[0]?.[1];
    if (first == null) continue;
    const nearby = candidates.filter(
      ([, v]) => Math.abs(v! - first) <= tolerance,
    );
    const values = nearby.map((x) => x[1]!);
    out.push({
      side,
      labels: nearby.map((x) => x[0]),
      low: Math.max(
        side === "压力" ? price : 0,
        Math.min(...values) - tolerance / 4,
      ),
      high: Math.min(
        side === "支撑" ? price : Infinity,
        Math.max(...values) + tolerance / 4,
      ),
    });
  }
  return out;
}

export function volumeSignals(b: Bar[], prev: number, partial: boolean) {
  if (b.length < 21 || partial) return [];
  const [, , c, l, h, v] = b.at(-1)!,
    prior = b.slice(-21, -1);
  const hi = Math.max(...prior.map((r) => r[4])),
    lo = Math.min(...prior.map((r) => r[3]));
  const base = prior.slice(-5).reduce((s, x) => s + x[5], 0) / 5;
  if (!base) return [];
  const ratio = v / base,
    position = hi === lo ? 0.5 : (c - lo) / (hi - lo),
    delta = c / prev - 1;
  const tags = [
    (ratio >= 1.2 ? "放量" : ratio < 0.8 ? "缩量" : "平量") +
      (delta > 0.005 ? "上涨" : delta < -0.005 ? "下跌" : "横盘"),
  ];
  if (b.at(-3)![5] > b.at(-2)![5] && b.at(-2)![5] > v) tags.push("连续缩量");
  if (c > hi) tags.push(ratio >= 1.2 ? "放量突破" : "站上前高");
  if (c < lo) tags.push("跌破前低");
  if (h > hi && c <= hi) tags.push("上破后回落");
  if (l < lo && c >= lo) tags.push("下破后收回");
  if (position >= 0.8 && ratio >= 1.5 && Math.abs(delta) <= 0.005)
    tags.push("高位放量滞涨");
  if (position <= 0.2 && ratio >= 1.5 && delta >= 0) tags.push("低位放量不跌");
  if (v > Math.max(...prior.map((x) => x[5])) && h >= hi)
    tags.push("成交量创新高且触及前高");
  if (v < Math.min(...prior.map((x) => x[5])) && l <= lo)
    tags.push("20日地量低点");
  const ma20 = b.slice(-20).reduce((s, x) => s + x[2], 0) / 20;
  if (ratio < 0.8 && l <= ma20 && c >= ma20 && prev >= ma20)
    tags.push("缩量回踩 MA20");
  const recent = prior.slice(-5);
  if (c > Math.max(...recent.map((x) => x[2])) && v < base * 0.8)
    tags.push("价创新高但量低于均值");
  return tags;
}

// Each test starts above the line. Do not select events based on future returns.
export function retests(b: Bar[], n: number) {
  const events: number[] = [];
  let held = 0;
  const ma = (i: number) =>
    b.slice(i - n + 1, i + 1).reduce((s, x) => s + x[2], 0) / n;
  for (let i = Math.max(n, b.length - 250); i + 5 < b.length; i++) {
    const line = ma(i);
    if (b[i - 1][2] <= ma(i - 1) || b[i][3] > line || b[i][4] < line) continue;
    events.push(100 * (b[i + 5][2] / b[i][2] - 1));
    if (b[i + 5][2] >= line) held++;
    i += 5;
  }
  return {
    n,
    count: events.length,
    held,
    avg: events.length
      ? events.reduce((a, v) => a + v, 0) / events.length
      : null,
  };
}
