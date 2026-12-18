export type Bar = [string, number, number, number, number, number]; // date, open, close, low, high, lots
export type Quote = {
  symbol: string;
  name: string;
  time: string;
  price: number;
  prev: number;
  amount: number;
  bars: Bar[];
  matches: boolean;
  adjusted: boolean;
  today: boolean;
  cached: boolean;
  source: string;
  check: string;
  journalError?: boolean;
  forecast?: {
    direction: number;
    close: number;
    high: number;
    low: number;
    volume: number;
    saved: string;
    ma: number[];
  } | null;
  comparison?: { time: string; price: number };
};
export const indices = [
  "sh000001",
  "sz399001",
  "sz399006",
  "sh000688",
  "sh000300",
  "sh000016",
  "sh000905",
  "sh000852",
  "sh000510",
];
export const funds =
  "510300 510310 510330 159919 510050 510500 512100 159915 588000 588080"
    .split(" ")
    .map((s) => symbol(s)!);
export function symbol(raw: string) {
  const s = raw.trim().toLowerCase();
  if (/^(sh|sz|bj)\d{6}$/.test(s)) return s;
  if (!/^\d{6}$/.test(s)) return null;
  return (/^(4|8|92)/.test(s) ? "bj" : /^[56]/.test(s) ? "sh" : "sz") + s;
}
export const change = (q: Quote) => 100 * (q.price / q.prev - 1);
export const decimals = (s: string) => (/^(sh5|sz1)/.test(s) ? 3 : 2);
export const pct = (x: number) => (x > 0 ? "+" : "") + x.toFixed(2) + "%";
export const tone = (x: number) => (x > 0 ? "up" : x < 0 ? "down" : "");
const mean = (a: number[]) => a.reduce((s, n) => s + n, 0) / a.length;
export function indicators(b: Bar[], i = b.length - 1) {
  const ma = (n: number) =>
    i + 1 < n ? null : mean(b.slice(i + 1 - n, i + 1).map((x) => x[2]));
  const mid = ma(20);
  const sigma =
    mid === null
      ? null
      : Math.sqrt(mean(b.slice(i - 19, i + 1).map((x) => (x[2] - mid) ** 2)));
  const prior = i < 20 ? [] : b.slice(i - 20, i);
  const base = i < 5 ? 0 : mean(b.slice(i - 5, i).map((x) => x[5]));
  return {
    MA5: ma(5),
    MA10: ma(10),
    MA20: mid,
    MA30: ma(30),
    MA60: ma(60),
    MA120: ma(120),
    MA250: ma(250),
    BOLL上: mid !== null && sigma !== null ? mid + 2 * sigma : null,
    BOLL下: mid !== null && sigma !== null ? mid - 2 * sigma : null,
    前高: prior.length ? Math.max(...prior.map((x) => x[4])) : null,
    前低: prior.length ? Math.min(...prior.map((x) => x[3])) : null,
    ratio: base ? b[i][5] / base : null,
  };
}
export function sparkPoints(prices: number[]) {
  const low = Math.min(...prices),
    spread = Math.max(...prices) - low;
  return prices
    .map(
      (p, i) =>
        (i * 150) / (prices.length - 1 || 1) +
        "," +
        (spread ? 45 - ((p - low) * 42) / spread : 24),
    )
    .join(" ");
}

// Shanghai Stock Exchange annual holiday notice, weekends excluded separately.
export function refreshWindow(now: Date) {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const time = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  const day = time.month + time.day,
    clock = time.hour + time.minute;
  const weekday = new Date(
    time.year + "-" + time.month + "-" + time.day + "T00:00:00Z",
  ).getUTCDay();
  if (weekday === 0 || weekday === 6) return false;
  if (
    time.year === "2026" &&
    [
      ["0101", "0103"],
      ["0215", "0223"],
      ["0404", "0406"],
      ["0501", "0505"],
      ["0619", "0621"],
      ["0925", "0927"],
      ["1001", "1007"],
    ].some(([a, b]) => day >= a && day <= b)
  )
    return false;
  return (
    (clock >= "0930" && clock <= "1130") ||
    (clock >= "1300" && clock <= "1500") ||
    clock === "1505" ||
    clock === "1535"
  );
}

// A failed quote check must not introduce the disputed day's candle or hide earlier sessions.
export function dailyHistory(q: Quote) {
  if (q.matches) return q.bars;
  const date = q.time.slice(0, 10);
  return q.bars.filter(([day]) => day < date);
}
