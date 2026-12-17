import { useEffect, useMemo, useState } from "react";
import { decimals, type Bar, type Quote } from "./market";
import { aggregate, trend } from "./technical";
import Chart from "./Chart";
const periods = {
  day: "日K",
  week: "周K",
  month: "月K",
  raw: "长日线",
  m1: "1分",
  m5: "5分",
  m15: "15分",
  m30: "30分",
  m60: "60分",
};
type Period = keyof typeof periods;
type Data = {
  symbol: string;
  period: string;
  bars: Bar[];
  source: string;
  cached: boolean;
  time: string;
};
export default function Periods({ q, cost }: { q: Quote; cost?: number }) {
  const [period, choose] = useState<Period>("day");
  const [data, loaded] = useState<Data>(),
    [error, fail] = useState("");
  const source = period === "week" || period === "month" ? "raw" : period;
  useEffect(() => {
    fail("");
    if (source === "day") return;
    if (q.cached) {
      fail("当前为历史缓存，切换周期前请刷新核对行情。");
      return;
    }
    const controller = new AbortController();
    fetch("/api/series/" + q.symbol + "/" + source, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        const x = await response.json();
        if (!response.ok) throw Error(x.detail);
        if (!controller.signal.aborted) loaded(x);
      })
      .catch((e) => {
        if (!controller.signal.aborted) fail(e.message);
      });
    return () => controller.abort();
  }, [q, source]);
  const bars = useMemo(() => {
    if (period === "day") return q.bars;
    if (data?.symbol !== q.symbol || data?.period !== source) return null;
    return period === "week" || period === "month"
      ? aggregate(data.bars, period)
      : data.bars;
  }, [q, data, period, source]);
  const mismatch =
    period !== "day" &&
    data &&
    bars &&
    (data.time.slice(0, 10) !== q.time.slice(0, 10) ||
      (q.time.slice(11, 16) >= "15:00" &&
        (Math.abs(bars.at(-1)![2] - q.price) >
          0.5 * 10 ** -decimals(q.symbol) + 1e-8 ||
          (source.startsWith("m") && data.time.slice(11, 16) < "15:00"))));
  return (
    <>
      <div className="tools periods">
        {Object.entries(periods).map(([k, label]) => (
          <button
            key={k}
            className={period === k ? "on" : ""}
            aria-pressed={period === k}
            onClick={() => choose(k as Period)}
          >
            {label}
          </button>
        ))}
      </div>
      {error && period !== "day" ? (
        <p>{error}</p>
      ) : !bars ? (
        <p>正在读取{periods[period]}…</p>
      ) : mismatch ? (
        <p>该周期截止 {data?.time}，与报价日期或收盘不一致，已暂停显示。</p>
      ) : (
        <>
          {period !== "day" && data && (
            <div className={"source " + (data.cached ? "warn" : "")}>
              {data.cached ? "历史缓存 · " : ""}
              {data.source} · 不复权 · 截至 {data.time} · {bars.length} 根
              {period === "month" || period === "week"
                ? " · 首尾周期可能不完整"
                : ""}
            </div>
          )}
          <Chart
            bars={bars}
            symbol={q.symbol}
            name={q.name}
            period={periods[period]}
            cost={cost}
          />
          {data && source === "raw" && (
            <div className="signals">
              同口径趋势{" "}
              {(["day", "week", "month"] as const).map((unit) => (
                <span key={unit}>
                  {periods[unit]} ·{" "}
                  {
                    trend(
                      unit === "day" ? data.bars : aggregate(data.bars, unit),
                    )[0]
                  }
                </span>
              ))}
            </div>
          )}
        </>
      )}
    </>
  );
}
