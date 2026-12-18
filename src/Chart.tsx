import { useMemo, useEffect, useRef, useState } from "react";
import * as ec from "echarts/core";
import { CandlestickChart, LineChart, BarChart } from "echarts/charts";
import {
  TooltipComponent,
  GridComponent,
  DataZoomComponent,
  MarkLineComponent,
  MarkAreaComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { indicators, decimals, type Bar } from "./market";
import { distribution, zones } from "./levels";
import {
  swingLines,
  bollinger,
  channel,
  studies,
  trend,
  intraday,
} from "./technical";
const panels = {
  成交量: ["VOL5", "VOL10"],
  MACD: ["DIF", "DEA", "MACD"],
  KDJ: ["K", "D", "J"],
  RSI: ["RSI"],
  ATR: ["ATR"],
  DMI: ["PDI", "MDI", "ADX"],
  OBV: ["OBV"],
  CCI: ["CCI"],
  WR: ["WR"],
  BIAS: ["BIAS"],
} as const;
const colors = ["#ffc652", "#e498ff", "#31ebeb"];
ec.use([
  CandlestickChart,
  LineChart,
  BarChart,
  TooltipComponent,
  GridComponent,
  DataZoomComponent,
  MarkLineComponent,
  MarkAreaComponent,
  CanvasRenderer,
]);
const palette = {
  MA5: "#ffc652",
  MA10: "#e498ff",
  MA20: "#31ebeb",
  MA30: "#92c66a",
  MA60: "#628fff",
  MA120: "#ff9d66",
  MA250: "#fa86aa",
  BOLL上: "#9fbdff",
  BOLL下: "#9fbdff",
  前高: "#ff9767",
  前低: "#72a9ff",
};
type Key = keyof typeof palette;
export default function Chart({
  bars,
  symbol,
  name,
  period,
  cost,
}: {
  bars: Bar[];
  symbol: string;
  name: string;
  period: string;
  cost?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [keys, set] = useState<Key[]>(["MA5", "MA10", "MA20"]);
  const [days, range] = useState(90);
  const [panel, show] = useState<keyof typeof panels>("成交量");
  const [swing, connect] = useState(false);
  const lines = useMemo(() => swingLines(bars), [bars]);
  const [reg, toggle] = useState(false);
  const metrics = useMemo(() => studies(bars), [bars]);
  const boll = bollinger(bars),
    fit = channel(bars),
    current = metrics.at(-1)!;
  const last = indicators(bars),
    d = decimals(symbol);
  const [shaded, shade] = useState(false);
  const levels = useMemo(() => {
    if (bars.length < 21) return [];
    const close = bars.at(-1)![2],
      mid = fit?.line.at(-1);
    return zones(close, current.ATR, {
      MA10: last.MA10,
      MA20: last.MA20,
      MA60: last.MA60,
      前高: last.前高,
      前低: last.前低,
      布林上轨: last.BOLL上,
      布林下轨: last.BOLL下,
      回归上轨: mid && fit ? mid + fit.margin : null,
      回归下轨: mid && fit ? mid - fit.margin : null,
      成交密集: distribution(bars)?.peak.price ?? null,
    });
  }, [bars]);
  const volume = panel === "成交量";
  const extra = panels[panel].map((k, i) => ({
    name: k,
    type: k === "MACD" ? "bar" : "line",
    xAxisIndex: 1,
    yAxisIndex: 1,
    symbol: "none",
    lineStyle: { width: 1.3 },
    color: colors[i],
    data: metrics.map((m) =>
      m[k] === null
        ? "-"
        : k === "MACD"
          ? {
              value: m[k].toFixed(4),
              itemStyle: { color: m[k] >= 0 ? "#ff545c" : "#16cb91" },
            }
          : m[k].toFixed(3),
    ),
  }));
  useEffect(() => {
    const chart = ec.init(ref.current!),
      b = bars,
      series = b.map((_, i) => indicators(b, i));
    const red = "#ff545c",
      green = "#16cb91";
    const axes = [0, 1].map((gridIndex) => ({
      gridIndex,
      type: "category",
      data: b.map((x) => x[0]),
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { show: !!gridIndex, color: "#9baaba", hideOverlap: true },
    }));
    chart.setOption({
      animation: false,
      backgroundColor: "transparent",
      grid: [
        { top: 12, bottom: "30%", left: 4, right: 12, containLabel: true },
        { top: "75%", bottom: 6, left: 4, right: 12, containLabel: true },
      ],
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: "#141f2b",
        borderColor: "#435365",
        textStyle: { color: "#eef5ff" },
        axisPointer: { type: "cross" },
      },
      axisPointer: { link: [{ xAxisIndex: "all" }] },
      dataZoom: [
        {
          type: "inside",
          xAxisIndex: [0, 1],
          startValue: Math.max(0, b.length - days),
          endValue: b.length - 1,
          minValueSpan: 5,
        },
      ],
      xAxis: axes,
      yAxis: [0, 1].map((gridIndex) => ({
        gridIndex,
        scale: !gridIndex || !volume,
        splitNumber: gridIndex ? 2 : 5,
        axisLabel: {
          width: 64,
          align: "right",
          color: "#b8c5d3",
          formatter: (v: number) =>
            gridIndex
              ? volume || panel === "OBV"
                ? (v / 10000).toFixed(1) + "万"
                : String(v)
              : v.toFixed(d),
        },
        splitLine: { lineStyle: { color: "#202e3d" } },
      })),
      series: [
        {
          name: period,
          type: "candlestick",
          data: b.map((x) => x.slice(1, 5)),
          itemStyle: {
            color: red,
            color0: green,
            borderColor: red,
            borderColor0: green,
          },
          markArea: shaded
            ? {
                silent: true,
                data: levels.map((z) => [
                  {
                    yAxis: z.low,
                    itemStyle: {
                      color: z.side === "支撑" ? "#439cff33" : "#ffab4533",
                    },
                  },
                  { yAxis: z.high },
                ]),
              }
            : undefined,
          markLine: cost
            ? {
                symbol: "none",
                label: { position: "insideEndTop", formatter: "成本 " + cost },
                lineStyle: { color: "#ffc652" },
                data: [{ yAxis: cost }],
              }
            : undefined,
        },
        ...keys.map((k) => ({
          name: k,
          type: "line",
          symbol: "none",
          color: palette[k],
          lineStyle: { width: 1.45 },
          data: series.map((s) => s[k]?.toFixed(d) ?? "-"),
        })),
        ...(swing
          ? lines.map(({ name, data }) => ({
              name,
              type: "line",
              symbol: "none",
              color: name === "低点连线" ? "#54b4ff" : "#ffb35a",
              lineStyle: { width: 1.6, type: "dashed" },
              data: data.map((x) => x?.toFixed(d) ?? "-"),
            }))
          : []),
        ...(reg && fit
          ? [-1, 0, 1].map((mult, i) => ({
              type: "line",
              name: ["回归下轨", "回归中线", "回归上轨"][i],
              symbol: "none",
              color: "#9bafff",
              lineStyle: { width: 1.3, type: mult ? "dashed" : "solid" },
              data: [
                ...Array(b.length - 60).fill("-"),
                ...fit.line.map((x) => (x + mult * fit.margin).toFixed(d)),
              ],
            }))
          : []),
        ...(current.VWAP !== null
          ? [
              {
                type: "line",
                name: "近似 VWAP",
                color: "#f9f1d8",
                symbol: "none",
                lineStyle: { width: 1.2, type: "dotted" },
                data: metrics.map((m) => m.VWAP?.toFixed(d) ?? "-"),
              },
            ]
          : []),
        ...extra,
        ...(volume
          ? [
              {
                name: "成交量（手）",
                type: "bar",
                xAxisIndex: 1,
                yAxisIndex: 1,
                data: b.map((x) => ({
                  value: x[5],
                  itemStyle: {
                    color: x[2] > x[1] ? red : x[2] < x[1] ? green : "#8995a2",
                  },
                })),
              },
            ]
          : []),
      ],
    });
    const resize = new ResizeObserver(() => chart.resize());
    resize.observe(ref.current!);
    return () => {
      resize.disconnect();
      chart.dispose();
    };
  }, [
    bars,
    cost,
    keys,
    days,
    panel,
    reg,
    period,
    d,
    shaded,
    levels,
    swing,
    lines,
  ]);
  return (
    <>
      <div className="tools">
        <select
          aria-label="显示范围"
          value={days}
          onChange={(e) => range(+e.target.value)}
        >
          {[30, 60, 90, 120, 250].map((n) => (
            <option value={n} key={n}>
              近 {n} 根
            </option>
          ))}
        </select>
        {Object.keys(palette)
          .slice(0, 7)
          .map((k) => [k as Key])
          .concat([
            ["BOLL上", "BOLL下"],
            ["前高", "前低"],
          ])
          .map((group) => (
            <button
              key={group[0]}
              className={keys.includes(group[0]) ? "on" : ""}
              onClick={() =>
                set(
                  keys.includes(group[0])
                    ? keys.filter((k) => !group.includes(k))
                    : [...keys, ...group],
                )
              }
            >
              {group[0] === "前高"
                ? "轨道"
                : group[0] === "BOLL上"
                  ? "BOLL"
                  : group[0]}
            </button>
          ))}
        <button
          disabled={!fit}
          className={reg && fit ? "on" : ""}
          onClick={() => toggle(!reg)}
        >
          回归 60
        </button>
        <button
          disabled={!lines.length}
          className={swing ? "on" : ""}
          onClick={() => connect(!swing)}
        >
          趋势线
        </button>
        <button
          disabled={!levels.length}
          className={shaded ? "on" : ""}
          onClick={() => shade(!shaded)}
        >
          支撑压力
        </button>
      </div>
      <div className="legend">
        {keys.map((k) => (
          <span key={k} style={{ color: palette[k] }}>
            {k} {last[k]?.toFixed(d) ?? "—"}
          </span>
        ))}
        {current.VWAP !== null && (
          <span>近似 VWAP {current.VWAP.toFixed(d)}</span>
        )}
        {panels[panel].map((k, i) => (
          <span key={k} style={{ color: colors[i] }}>
            {k} {current[k]?.toFixed(3) ?? "—"}
          </span>
        ))}
      </div>
      <div
        ref={ref}
        className="chart"
        role="img"
        aria-label={name + period + panel + "，滚轮缩放"}
      />
      <div className="tools">
        {(Object.keys(panels) as Array<keyof typeof panels>).map((k) => (
          <button
            className={k === panel ? "on" : ""}
            key={k}
            onClick={() => show(k)}
          >
            {k}
          </button>
        ))}
      </div>
      <div className="signals">
        <b>{period}形态</b>
        {trend(bars).map((t) => (
          <span key={t}>{t}</span>
        ))}
        {boll && (
          <span>
            布林{boll.phase} · 带宽 {boll.width.toFixed(2)}% · %B{" "}
            {boll.position?.toFixed(1) ?? "—"}%{" "}
            {boll.rank !== null
              ? " · 近 " +
                boll.count +
                " 期带宽分位 " +
                boll.rank.toFixed(0) +
                "%"
              : ""}
          </span>
        )}
        {fit && (
          <span>
            {Math.abs(fit.slope * 59) / bars.at(-1)![2] < 0.03
              ? "水平通道"
              : fit.slope > 0
                ? "上升通道"
                : "下降通道"}{" "}
            · 60 期回归斜率 {fit.slope.toFixed(4)} / 期
          </span>
        )}
      </div>
      {levels.length > 0 && (
        <div className="signals">
          {levels.map((z) => (
            <span
              key={z.side}
              style={{ color: z.side === "支撑" ? "#85bbff" : "#ffbb78" }}
            >
              {z.side}参考 {z.low.toFixed(d)} – {z.high.toFixed(d)} ·{" "}
              {z.labels.join(" / ")}
            </span>
          ))}
        </div>
      )}
    </>
  );
}

export function Intraday({
  bars,
  symbol,
  name,
}: {
  bars: Bar[];
  symbol: string;
  name: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const points = useMemo(() => intraday(bars), [bars]);
  const d = decimals(symbol);
  const latest = points.filter((p) => p.bar).at(-1);
  const priceColor = "#82ceff",
    avgColor = "#ffc652";
  useEffect(() => {
    if (!ref.current) return;
    const chart = ec.init(ref.current);
    chart.setOption({
      animation: false,
      grid: [
        { left: 6, right: 20, top: 14, bottom: "29%", containLabel: true },
        { left: 6, right: 20, top: "74%", bottom: 10, containLabel: true },
      ],
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: "#141f2b",
        borderColor: "#435365",
        textStyle: { color: "#eef5ff" },
        axisPointer: { type: "cross" },
      },
      axisPointer: { link: [{ xAxisIndex: "all" }] },
      xAxis: [0, 1].map((gridIndex) => ({
        gridIndex,
        type: "category",
        data: points.map((x) => x.time),
        axisLabel: {
          show: !!gridIndex,
          color: "#b8c5d3",
          interval: 59,
          hideOverlap: true,
        },
        axisTick: { show: false },
        axisLine: { show: false },
      })),
      yAxis: [0, 1].map((gridIndex) => ({
        gridIndex,
        scale: !gridIndex,
        splitNumber: gridIndex ? 2 : 5,
        axisLabel: {
          width: 52,
          align: "right",
          color: "#b8c5d3",
          formatter: (v: number) =>
            gridIndex
              ? v >= 10000
                ? (v / 10000).toFixed(1) + "万"
                : String(v)
              : v.toFixed(d),
        },
        splitLine: { lineStyle: { color: "#202e3d" } },
      })),
      series: [
        {
          name: "分时价",
          type: "line",
          symbol: latest?.time === "09:30" ? "circle" : "none",
          color: priceColor,
          lineStyle: { width: 1.6 },
          areaStyle: { opacity: 0.06 },
          data: points.map((p) => p.bar?.[2].toFixed(d) ?? "-"),
        },
        {
          name: "估算均价",
          type: "line",
          symbol: "none",
          color: avgColor,
          lineStyle: { width: 1.4 },
          data: points.map((p) => p.average?.toFixed(d) ?? "-"),
        },
        {
          name: "成交量（手）",
          type: "bar",
          xAxisIndex: 1,
          yAxisIndex: 1,
          data: points.map(({ bar: b }) =>
            b
              ? {
                  value: b[5],
                  itemStyle: {
                    color:
                      b[2] > b[1]
                        ? "#ff545c"
                        : b[2] < b[1]
                          ? "#16cb91"
                          : "#8995a2",
                  },
                }
              : "-",
          ),
        },
      ],
    });
    const resize = new ResizeObserver(() => chart.resize());
    resize.observe(ref.current);
    return () => {
      resize.disconnect();
      chart.dispose();
    };
  }, [points, d, latest]);
  if (!latest) return <p>暂无交易时段内的分钟数据。</p>;
  return (
    <>
      <div className="legend">
        <span style={{ color: priceColor }}>
          分时价 {latest.bar?.[2].toFixed(d)}
        </span>
        <span style={{ color: avgColor }}>
          估算均价 {latest.average?.toFixed(d) ?? "—"}
        </span>
        <span>分钟成交量（手）</span>
      </div>
      <div
        ref={ref}
        className="chart"
        role="img"
        aria-label={name + "分时走势、估算均价和成交量"}
      />
      <div className="signals">
        按当日可用分钟线计算，均价以每分钟高低收均值按成交量加权。末分钟可能尚未结束。
      </div>
    </>
  );
}
