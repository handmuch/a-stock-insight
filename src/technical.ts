import type { Bar } from "./market";

export function aggregate(bars: Bar[], unit: "week" | "month"): Bar[] {
  const out: Bar[] = [];
  let last = "";
  for (const [stamp, o, c, l, h, v] of bars) {
    const date = new Date(stamp + "T00:00Z");
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    const key =
      unit === "week" ? date.toISOString().slice(0, 10) : stamp.slice(0, 7);
    const row = out.at(-1);
    if (!row || key !== last) out.push([stamp, o, c, l, h, v]);
    else {
      row[0] = stamp;
      row[2] = c;
      row[3] = Math.min(l, row[3]);
      row[4] = Math.max(h, row[4]);
      row[5] += v;
    }
    last = key;
  }
  return out;
}

const mean = (a: number[]) => a.reduce((s, n) => s + n, 0) / a.length;
export function channel(b: Bar[], n = 60) {
  if (b.length < n || n < 2) return null;
  const y = b.slice(-n).map((x) => x[2]),
    center = (n - 1) / 2,
    avg = mean(y);
  const slope =
    y.reduce((s, v, i) => s + (i - center) * (v - avg), 0) /
    ((n * (n * n - 1)) / 12);
  const line = y.map((_, i) => avg + slope * (i - center));
  const margin = 2 * Math.sqrt(mean(y.map((v, i) => (v - line[i]) ** 2)));
  return { slope, margin, line };
}

function wilder(n: number) {
  let value = 0,
    count = 0;
  return (input: number) => {
    count++;
    value = count <= n ? value + input / n : value + (input - value) / n;
    return count >= n ? value : null;
  };
}

export function studies(b: Bar[]) {
  const gain = wilder(14),
    loss = wilder(14),
    trueRange = wilder(14),
    plus = wilder(14),
    minus = wilder(14),
    adx = wilder(14);
  let fast = b[0]?.[2],
    slow = fast,
    dea = 0,
    k = 50,
    d = 50,
    obv = 0,
    total = 0,
    totalVol = 0;
  return b.map(([date, , c, l, h, vol], i) => {
    const prev = b[i - 1],
      delta = prev ? c - prev[2] : 0,
      up = prev ? h - prev[4] : 0,
      down = prev ? prev[3] - l : 0;
    fast += ((c - fast) * 2) / 13;
    slow += ((c - slow) * 2) / 27;
    const dif = fast - slow;
    dea += (dif - dea) * 0.2;
    obv += Math.sign(delta) * vol;
    const win = (n: number) => b.slice(i + 1 - n, i + 1);
    const position = (n: number) => {
      if (i + 1 < n) return null;
      const rows = win(n),
        low = Math.min(...rows.map((x) => x[3])),
        high = Math.max(...rows.map((x) => x[4]));
      return high === low ? null : ((c - low) * 100) / (high - low);
    };
    const rsv = position(9),
      r14 = position(14);
    if (rsv !== null) {
      k = (2 * k + rsv) / 3;
      d = (2 * d + k) / 3;
    }
    const a = prev ? gain(Math.max(0, delta)) : null,
      z = prev ? loss(Math.max(0, -delta)) : null;
    const atr = prev
      ? trueRange(Math.max(h - l, Math.abs(h - prev[2]), Math.abs(l - prev[2])))
      : null;
    const p = prev ? plus(up > down && up > 0 ? up : 0) : null,
      m = prev ? minus(down > up && down > 0 ? down : 0) : null;
    const typ = (c + l + h) / 3;
    const tp = i >= 13 ? win(14).map((v) => (v[2] + v[3] + v[4]) / 3) : [];
    const ma = tp.length ? mean(tp) : 0,
      dev = tp.length ? mean(tp.map((v) => Math.abs(v - ma))) : 0;
    if (!prev || prev[0].slice(0, 10) !== date.slice(0, 10))
      total = totalVol = 0;
    total += typ * vol;
    totalVol += vol;
    return {
      DIF: i >= 25 ? dif : null,
      DEA: i >= 33 ? dea : null,
      MACD: i >= 33 ? 2 * (dif - dea) : null,
      K: rsv === null ? null : k,
      D: rsv === null ? null : d,
      J: rsv === null ? null : 3 * k - 2 * d,
      RSI: a !== null && z !== null && a + z ? (100 * a) / (a + z) : null,
      ATR: atr,
      OBV: obv,
      WR: r14 === null ? null : r14 - 100,
      PDI: atr && p !== null ? (100 * p) / atr : null,
      MDI: atr && m !== null ? (100 * m) / atr : null,
      ADX:
        p !== null && m !== null
          ? adx(p + m ? (100 * Math.abs(p - m)) / (p + m) : 0)
          : null,
      CCI: dev ? (typ - ma) / (0.015 * dev) : null,
      BIAS: i >= 19 ? 100 * (c / mean(win(20).map((x) => x[2])) - 1) : null,
      VOL5: i >= 4 ? mean(win(5).map((x) => x[5])) : null,
      VOL10: i >= 9 ? mean(win(10).map((x) => x[5])) : null,
      VWAP: totalVol && date.length > 10 ? total / totalVol : null,
    };
  });
}

export function trend(b: Bar[]) {
  const n = b.length;
  if (n < 20) return ["不足 20 根"];
  const ma = (len: number, end = n) =>
    mean(b.slice(end - len, end).map((x) => x[2]));
  const [a, c, m] = [ma(5), ma(10), ma(20)],
    last = b[n - 1];
  const gap = (100 * (Math.max(a, c, m) - Math.min(a, c, m))) / m;
  const items = [
    a > c && c > m
      ? "均线多头排列"
      : a < c && c < m
        ? "均线空头排列"
        : "均线交错",
  ];
  if (gap < 1) items.push("均线粘合");
  if (n > 20) {
    const before = ma(20, n - 1),
      slope = m - before;
    items.push("MA20 " + (slope > 0 ? "上行" : slope < 0 ? "下行" : "走平"));
    if (n > 21 && (before - ma(20, n - 2)) * slope < 0) items.push("MA20 拐点");
    if (a > c && ma(5, n - 1) <= ma(10, n - 1)) items.push("MA5 上穿 MA10");
    if (a < c && ma(5, n - 1) >= ma(10, n - 1)) items.push("MA5 下穿 MA10");
    if (b[n - 2][2] >= before && last[3] <= m && last[2] >= m)
      items.push("回踩 MA20 收回");
    if (b[n - 2][2] >= before && last[2] < m) items.push("跌破 MA20");
  }
  if (last[1] < Math.min(a, c, m) && last[2] > Math.max(a, c, m))
    items.push("一阳穿三线");
  if (last[1] > Math.max(a, c, m) && last[2] < Math.min(a, c, m))
    items.push("断头铡刀");
  if (
    n >= 25 &&
    gap > 2 &&
    gap > (100 * Math.abs(ma(5, n - 5) - ma(20, n - 5))) / ma(20, n - 5) &&
    items[0] !== "均线交错"
  )
    items.push("均线发散");
  return items;
}

export function bollinger(b: Bar[]) {
  if (b.length < 20) return null;
  const widths: number[] = [];
  let pos: number | null = null;
  for (let end = Math.max(20, b.length - 249); end <= b.length; end++) {
    const closes = b.slice(end - 20, end).map((v) => v[2]),
      avg = mean(closes);
    const width = 4 * Math.sqrt(mean(closes.map((c) => (c - avg) ** 2)));
    widths.push((width / avg) * 100);
    pos = width ? 50 + (100 * (closes[19] - avg)) / width : null;
  }
  const w = widths.at(-1)!,
    prev = widths.at(-6);
  const phase =
    prev === undefined
      ? ""
      : w > prev * 1.1
        ? "开口"
        : w < prev * 0.9
          ? "收口"
          : "平稳";
  return {
    width: w,
    position: pos,
    phase,
    rank:
      widths.length >= 20
        ? (widths.filter((x) => x <= w).length / widths.length) * 100
        : null,
    count: widths.length,
  };
}

// A pivot requires two subsequent candles. Project only the latest two confirmed points per side.
export function swingLines(b: Bar[]) {
  const lines = [];
  for (const column of [3, 4] as const) {
    const pivots: number[] = [];
    for (let i = Math.max(2, b.length - 60); i < b.length - 2; i++) {
      const x = b[i][column];
      if (
        [-2, -1, 1, 2].every((j) =>
          column === 3 ? x < b[i + j][column] : x > b[i + j][column],
        )
      )
        pivots.push(i);
    }
    if (pivots.length < 2) continue;
    const [a, z] = pivots.slice(-2);
    const slope = (b[z][column] - b[a][column]) / (z - a);
    const data = b.map((_, i) =>
      i < a ? null : b[a][column] + (i - a) * slope,
    );
    if (data.at(-1)! > 0)
      lines.push({ name: column === 3 ? "低点连线" : "高点连线", slope, data });
  }
  return lines;
}

// Minute bars use end times. Leave missing and future minutes empty, skipping lunch.
export function intraday(bars: Bar[]) {
  const day = bars.at(-1)?.[0].slice(0, 10);
  const latest = bars.filter(([stamp]) => stamp.slice(0, 10) === day);
  const metrics = studies(latest);
  const lookup = new Map(latest.map(([stamp], i) => [stamp.slice(11, 16), i]));
  return Array.from({ length: 241 }, (_, i) => {
    const minutes = i <= 120 ? 570 + i : 780 + i - 120;
    const time =
      String(Math.floor(minutes / 60)).padStart(2, "0") +
      ":" +
      String(minutes % 60).padStart(2, "0");
    const index = lookup.get(time);
    return {
      time,
      bar: index == null ? null : latest[index],
      average: index == null ? null : metrics[index].VWAP,
    };
  });
}
