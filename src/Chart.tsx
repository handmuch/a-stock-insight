import { useEffect, useRef, useState } from "react";
import * as ec from "echarts/core";
import { CandlestickChart, LineChart, BarChart } from "echarts/charts";
import {
  TooltipComponent,
  GridComponent,
  DataZoomComponent,
  MarkLineComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { indicators, decimals, type Quote } from "./market";
ec.use([
  CandlestickChart,
  LineChart,
  BarChart,
  TooltipComponent,
  GridComponent,
  DataZoomComponent,
  MarkLineComponent,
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
export default function Chart({ q, cost }: { q: Quote; cost?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [keys, set] = useState<Key[]>(["MA5", "MA10", "MA20"]);
  const [days, range] = useState(90);
  const last = indicators(q.bars),
    d = decimals(q.symbol);
  useEffect(() => {
    const chart = ec.init(ref.current!),
      b = q.bars,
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
        scale: !gridIndex,
        splitNumber: gridIndex ? 2 : 5,
        axisLabel: {
          width: 64,
          align: "right",
          color: "#b8c5d3",
          formatter: (v: number) =>
            gridIndex ? (v / 10000).toFixed(1) + "万" : v.toFixed(d),
        },
        splitLine: { lineStyle: { color: "#202e3d" } },
      })),
      series: [
        {
          name: "日K",
          type: "candlestick",
          data: b.map((x) => x.slice(1, 5)),
          itemStyle: {
            color: red,
            color0: green,
            borderColor: red,
            borderColor0: green,
          },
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
      ],
    });
    const resize = new ResizeObserver(() => chart.resize());
    resize.observe(ref.current!);
    return () => {
      resize.disconnect();
      chart.dispose();
    };
  }, [q, cost, keys, days]);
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
              日K · {n}日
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
      </div>
      <div className="legend">
        {keys.map((k) => (
          <span key={k} style={{ color: palette[k] }}>
            {k} {last[k]?.toFixed(d) ?? "—"}
          </span>
        ))}
        <span>成交量（手）</span>
      </div>
      <div
        ref={ref}
        className="chart"
        role="img"
        aria-label={q.name + "日K线及成交量，滚轮缩放"}
      />
    </>
  );
}
