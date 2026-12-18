import { useEffect, useMemo, useState } from "react";
import { dailyHistory, decimals, type Bar, type Quote } from "./market";
import { aggregate, trend } from "./technical";
import Chart, { Intraday } from "./Chart";
const periods = {
  day: "日K",
  intraday: "分时",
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
type Props = {
  symbol: string;
  q: Quote | null;
  cost?: number;
  version: number;
};
export default function Periods({ symbol, q, cost, version }: Props) {
  const [period, choose] = useState<Period>("day");
  const [data, loaded] = useState<Data>(),
    [error, fail] = useState("");
  const source =
    period === "intraday"
      ? "m1"
      : period === "week" || period === "month"
        ? "raw"
        : period;
  useEffect(() => {
    fail("");
    if (source === "day") return;
    const controller = new AbortController();
    fetch("/api/series/" + symbol + "/" + source, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        const x = await response.json();
        if (!response.ok) throw Error(x.detail);
        if (x.symbol !== symbol || x.period !== source || !x.bars?.length)
          throw Error("未取得对应证券的有效数据");
        if (!controller.signal.aborted) loaded(x);
      })
      .catch((e) => {
        if (!controller.signal.aborted) fail(e.message);
      });
    return () => controller.abort();
  }, [symbol, source, version]);
  const series =
    data?.symbol === symbol && data.period === source ? data : undefined;
  const bars = useMemo(() => {
    if (period === "day") return q ? dailyHistory(q) : [];
    if (!series) return null;
    return period === "week" || period === "month"
      ? aggregate(series.bars, period)
      : series.bars;
  }, [q, series, period]);
  const sameDay =
    q && series && series.time.slice(0, 10) === q.time.slice(0, 10);
  const closeConflict =
    q?.matches &&
    !q.cached &&
    sameDay &&
    series &&
    q.time.slice(11, 16) >= "15:00" &&
    (Math.abs(series.bars.at(-1)![2] - q.price) >
      0.5 * 10 ** -decimals(symbol) + 1e-8 ||
      (source.startsWith("m") && series.time.slice(11, 16) < "15:00"));
  const name = q?.name ?? symbol;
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
      ) : !bars.length ? (
        <div className="source warn">
          {q ? "暂无可用的历史日线" : "等待日线数据"}，可切换到分时或其他周期。
        </div>
      ) : closeConflict ? (
        <div className="source warn">
          该周期截至 {series.time}，与收盘报价不一致，已暂停显示。
        </div>
      ) : (
        <>
          {period === "day" && q && !q.matches && (
            <div className="source warn">
              历史日K · 截至 {bars.at(-1)![0]}
              {q.historyOnly ? " · 历史收盘" : " · 未纳入待核报价"}
            </div>
          )}
          {series && (
            <div
              className={"source " + (series.cached || !sameDay ? "warn" : "")}
            >
              {series.cached ? "历史缓存 · " : ""}
              {series.source} · 不复权 · 截至 {series.time}
              {period === "intraday"
                ? " · 1 分钟采样"
                : " · " + bars.length + " 根"}
              {q && !sameDay ? " · 与报价日期不同，独立展示" : ""}
              {period === "month" || period === "week"
                ? " · 首尾周期可能不完整"
                : ""}
            </div>
          )}
          {period === "intraday" ? (
            <Intraday bars={bars} symbol={symbol} name={name} />
          ) : (
            <Chart
              bars={bars}
              symbol={symbol}
              name={name}
              period={periods[period]}
              cost={cost}
            />
          )}
          {series && source === "raw" && (
            <div className="signals">
              同口径趋势{" "}
              {(["day", "week", "month"] as const).map((unit) => (
                <span key={unit}>
                  {periods[unit]} ·{" "}
                  {
                    trend(
                      unit === "day"
                        ? series.bars
                        : aggregate(series.bars, unit),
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
