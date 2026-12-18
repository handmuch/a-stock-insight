import { useEffect, useState } from "react";
import { Activity, BarChart3, Radio, Layers, Landmark } from "lucide-react";
import { pct, tone, funds } from "./market";
import records from "../data/disclosures.json";
import "./pulse.css";

type Meta = { time: string; cached: boolean };
type Props = { version: number; open: (s: string) => void };
type Item = { name: string; symbol: string };
type Row = Item & {
  sector: string;
  streak: number;
  breaks: number;
  pct: number;
};
type Limits = {
  day: string;
  ZT: Row[] | null;
  DT: Row[] | null;
  ZB: Row[] | null;
};
type Breadth = { up: number; down: number; flat: number; median: number };
type Moves = Item & { label: string; up: boolean; time: string };
type Industry = Item & {
  code: string;
  members: number;
  leader: string;
  leadPct: number;
  pct: number;
  amount: number;
  rank5: number | null;
  rank30: number | null;
  delta5: number | null;
  delta30: number | null;
};
type Equity = {
  shares: number;
  change: number | null;
  nav: number | null;
  flow: number | null;
};
type Reports = {
  period: string;
  published: string;
  url: string;
  holders: { name: string; shares: number; pct: number }[] | null;
}[];
function usePulse<T>(path: string, version: number) {
  const [value, set] = useState<T & Meta>(),
    [failed, fail] = useState(false);
  useEffect(() => {
    let active = true;
    fetch("/api/pulse/" + path, {
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const v = await r.json();
        if (active) {
          set(v);
          fail(false);
        }
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [path, version]);
  const status = value
    ? (failed || value.cached ? "更新失败 · 缓存 " : "抓取于 ") + value.time
    : failed
      ? "暂不可用，稍后刷新"
      : "正在获取…";
  return { value, status };
}
const fmt = (v?: number | null, places = 2) =>
  v == null ? "—" : v.toFixed(places);
const sign = (v?: number | null) =>
  v == null ? "—" : (v > 0 ? "+" : "") + fmt(v);
const heat = (n: number) =>
  n > 0.55 ? "上涨居多" : n < 0.45 ? "下跌居多" : "涨跌接近";
function Metric({
  title,
  value,
  dir = 0,
}: {
  title: string;
  value: string | number;
  dir?: number;
}) {
  return (
    <div>
      <small>{title}</small>
      <b className={tone(dir)}>{value}</b>
    </div>
  );
}
export function Mood({ version, open }: Props) {
  const { value: b, status: bs } = usePulse<Breadth>("breadth", version);
  const { value: l, status: ls } = usePulse<Limits>("limits", version);
  const [pool, select] = useState<"ZT" | "DT" | "ZB">("ZT");
  const n = b ? b.up + b.down + b.flat : 0;
  const top = l?.ZT?.length ? Math.max(...l.ZT.map((x) => x.streak)) : 0;
  const broken =
    l?.ZT && l.ZB && l.ZT.length + l.ZB.length
      ? (100 * l.ZB.length) / (l.ZT.length + l.ZB.length)
      : null;
  const ladder = new Map<number, number>();
  for (const r of l?.ZT ?? [])
    ladder.set(r.streak, (ladder.get(r.streak) ?? 0) + 1);
  const list = l?.[pool]
    ?.slice()
    .sort((a, b) => b.streak - a.streak || Math.abs(b.pct) - Math.abs(a.pct));
  return (
    <article className="pulse">
      <h2>
        <Activity />
        市场情绪{" "}
        {b && (
          <em>
            {heat(b.up / n)} · 上涨占比 {((100 * b.up) / n).toFixed(1)}%
          </em>
        )}
      </h2>
      <div className="metrics">
        <Metric title="上涨" value={b?.up ?? "—"} dir={1} />
        <Metric title="平盘" value={b?.flat ?? "—"} />
        <Metric title="下跌" value={b?.down ?? "—"} dir={-1} />
        <Metric
          title="涨跌幅中位数"
          value={b ? pct(b.median) : "—"}
          dir={b?.median}
        />
      </div>
      {b && (
        <div className="breadth">
          <i style={{ width: (b.up / n) * 100 + "%" }} />
          <i style={{ width: (b.flat / n) * 100 + "%" }} />
          <i style={{ width: (b.down / n) * 100 + "%" }} />
        </div>
      )}
      <small>
        新浪 A 股榜 · {bs} · {n || "—"}{" "}
        个标的按涨跌幅分页估算，可能包含停牌股。源未提供交易日期。
      </small>
      <div className="metrics">
        <Metric title="涨停池" value={l?.ZT?.length ?? "—"} dir={1} />
        <Metric title="跌停池" value={l?.DT?.length ?? "—"} dir={-1} />
        <Metric
          title="炸板率"
          value={broken == null ? "—" : fmt(broken, 1) + "%"}
        />
        <Metric title="最高连板" value={l?.ZT ? top + " 板" : "—"} />
      </div>
      <div className="pulse-tabs">
        {(["ZT", "DT", "ZB"] as const).map((key, i) => (
          <button
            className={pool === key ? "on" : ""}
            key={key}
            onClick={() => select(key)}
          >
            {["涨停梯队", "跌停", "炸板"][i]} {l?.[key]?.length ?? "—"}
          </button>
        ))}
      </div>
      <small>
        东方财富 · {l?.day} · {ls} · 炸板率按炸板池占涨停与炸板两池合计计算
      </small>
      {pool === "ZT" && ladder.size > 0 && (
        <div className="ladder">
          {Array.from(ladder)
            .sort(([a], [b]) => b - a)
            .map(([k, n]) => (
              <span key={k}>
                {k === 1 ? "首板" : k + " 连板"} <b>{n}</b> 只
              </span>
            ))}
        </div>
      )}
      <div className="scroll-list">
        {list?.map((r) => (
          <button
            className="rank"
            key={r.symbol}
            onClick={() => open(r.symbol)}
          >
            <span>
              {r.name}
              <small>{r.symbol.slice(2)}</small>
            </span>
            <span>{r.sector}</span>
            <span className={tone(r.pct)}>{pct(r.pct)}</span>
            <span>
              {pool === "ZT"
                ? r.streak + " 板"
                : pool === "ZB"
                  ? r.breaks + " 次开板"
                  : "跌停"}
            </span>
          </button>
        ))}
        {l && !list && <p>该榜单暂不可用。</p>}
        {list?.length === 0 && <p>本池暂无记录。</p>}
      </div>
    </article>
  );
}
export function LiveMoves({
  version,
  open,
  tracked,
}: Props & { tracked: string[] }) {
  const { value, status } = usePulse<{ rows: Moves[]; total: number }>(
    "moves",
    version,
  );
  const [filter, select] = useState("全部"),
    [mine, only] = useState(false);
  const items = value?.rows.filter(
    (r) =>
      (!mine || tracked.includes(r.symbol)) &&
      (filter === "全部" ||
        (filter === "向上" && r.up) ||
        (filter === "向下" && !r.up) ||
        filter === r.label),
  );
  return (
    <article className="pulse">
      <h2>
        <Radio />
        盘中异动 <em>最近 {value?.rows.length ?? "—"} 条</em>
      </h2>
      <div className="pulse-tabs">
        {["全部", "向上", "向下"].map((t) => (
          <button
            key={t}
            className={filter === t ? "on" : ""}
            onClick={() => select(t)}
          >
            {t}
          </button>
        ))}
        <select
          aria-label="异动类型"
          value={["全部", "向上", "向下"].includes(filter) ? "全部" : filter}
          onChange={(e) => select(e.target.value)}
        >
          <option value="全部">所有类型</option>
          {[
            "火箭发射",
            "快速反弹",
            "高台跳水",
            "加速下跌",
            "大笔买入",
            "大笔卖出",
            "封涨停板",
            "封跌停板",
            "打开涨停",
            "打开跌停",
            "60日新高",
            "60日新低",
          ].map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <button className={mine ? "on" : ""} onClick={() => only(!mine)}>
          仅持仓和自选
        </button>
      </div>
      <small>
        东方财富 · {status} · 事件源只提供时分秒，休市时可能为上一交易日
      </small>
      <div className="scroll-list tall">
        {items?.map((r, i) => (
          <button className="rank" key={i} onClick={() => open(r.symbol)}>
            <span>{r.time}</span>
            <span>
              {tracked.includes(r.symbol) ? "★ " : ""}
              {r.name}
            </span>
            <span>{r.symbol.slice(2)}</span>
            <span className={tone(r.up ? 1 : -1)}>{r.label}</span>
          </button>
        ))}
        {!items?.length && value && <p>最近的事件中没有符合条件的记录。</p>}
      </div>
    </article>
  );
}
export function Rotation({ version, open }: Props) {
  const { value, status } = usePulse<{ rows: Industry[] }>("sectors", version);
  const [sort, pick] = useState("涨幅"),
    [period, choose] = useState<5 | 30>(5);
  const delta = period === 5 ? "delta5" : "delta30",
    rank = period === 5 ? "rank5" : "rank30";
  const rows = value?.rows
    .slice()
    .sort((a, b) =>
      sort === "涨幅"
        ? b.pct - a.pct
        : sort === "跌幅"
          ? a.pct - b.pct
          : sort === "成交额"
            ? b.amount - a.amount
            : (b[rank] ?? -999) - (a[rank] ?? -999),
    );
  return (
    <article className="pulse">
      <h2>
        <Layers />
        行业轮动{" "}
        <em>
          上涨 {value?.rows.filter((x) => x.pct > 0).length ?? "—"} /{" "}
          {rows?.length ?? "—"}
        </em>
      </h2>
      <div className="pulse-tabs">
        {["涨幅", "跌幅", "成交额", "排名提升"].map((k) => (
          <button
            className={sort === k ? "on" : ""}
            key={k}
            onClick={() => pick(k)}
          >
            {k}
          </button>
        ))}
        <select
          aria-label="对比窗口"
          value={period}
          onChange={(e) => choose(+e.target.value as 5 | 30)}
        >
          <option value={5}>5 分钟</option>
          <option value={30}>30 分钟</option>
        </select>
      </div>
      <small>
        新浪行业 · {status} · 点击进入代表股，排名变化按两次采集对比
      </small>
      {rows && !rows.some((r) => r[rank] != null) && (
        <p>
          尚无可比快照。交易时段保持此页自动刷新 {period}{" "}
          分钟后可比较，不跨午休。
        </p>
      )}
      <div className="rot labels">
        <span>行业</span>
        <span>涨跌幅</span>
        <span>成交额 / 亿</span>
        <span>名次变化</span>
        <span>代表股</span>
      </div>
      {rows?.map((r) => (
        <button className="rot" key={r.code} onClick={() => open(r.symbol)}>
          <span>
            {r.name}
            <small>{r.members} 只</small>
          </span>
          <span className={tone(r.pct)}>{pct(r.pct)}</span>
          <span>{fmt(r.amount, 1)}</span>
          <span className={tone(r[rank] ?? 0)}>
            {r[rank] == null ? "—" : (r[rank] > 0 ? "↑ " : "") + r[rank]}
            <small>
              {r[delta] != null ? sign(r[delta]) + " 个百分点" : ""}
            </small>
          </span>
          <span>
            {r.leader}
            <small className={tone(r.leadPct)}>{pct(r.leadPct)}</small>
          </span>
        </button>
      ))}
    </article>
  );
}
function Disclosure() {
  const [period, choose] = useState("2025-12-31");
  return (
    <article className="pulse">
      <h2>
        <Landmark />
        中央汇金持仓披露
      </h2>
      <div className="pulse-tabs">
        {["2025-06-30", "2025-12-31", "2026-06-30"].map((p) => (
          <button
            className={period === p ? "on" : ""}
            key={p}
            onClick={() => choose(p)}
          >
            {p}
          </button>
        ))}
      </div>
      <small>
        按报告期查看两家机构直接署名的前十名持有人记录。未列示不代表清仓，历史份额不代表当前持仓。
      </small>
      <div className="wide">
        <table>
          <thead>
            <tr>
              <th>代码</th>
              <th>汇金投资 / 亿份</th>
              <th>汇金资管 / 亿份</th>
              <th>合计占比</th>
              <th>披露日期 · 原文</th>
            </tr>
          </thead>
          <tbody>
            {funds.map((s) => {
              const code = s.slice(2),
                r = (records[code as keyof typeof records] as Reports).find(
                  (v) => v.period === period,
                )!;
              const holders = r.holders;
              return (
                <tr key={s}>
                  <td>{code}</td>
                  {holders?.length ? (
                    <>
                      {["投资", "资产管理"].map((key) => {
                        const value = holders.find((h) => h.name.includes(key));
                        return (
                          <td key={key} title={value?.name}>
                            {value ? fmt(value.shares / 1e8) : "—"}
                          </td>
                        );
                      })}
                      <td>{fmt(holders.reduce((a, h) => a + h.pct, 0))}%</td>
                    </>
                  ) : (
                    <td colSpan={3}>
                      {holders ? "前十名未见直接署名" : "未取得同口径明细"}
                    </td>
                  )}
                  <td>
                    <a href={r.url} target="_blank" rel="noreferrer">
                      {r.published} ↗
                    </a>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </article>
  );
}
export function Etf({ version, open }: Props) {
  const { value: spot, status: spotStatus } = usePulse<{
    rows: Record<
      string,
      { time: string; shares: number | null; premium: number | null }
    >;
  }>("spot", version);
  const { value: e, status } = usePulse<{
    rows: Record<string, Equity>;
    day: string;
    before: string;
  }>("etf", version);
  const { value: v, status: volStatus } = usePulse<{
    rows: Record<string, { time: string; ratio: number } | null>;
  }>("volume/etf", version);
  const totals = Object.values(e?.rows ?? {}).filter((x) => x.flow != null);
  const total = totals.reduce((sum, x) => sum + x.flow!, 0);
  const coverage = Object.values(v?.rows ?? {}).filter(Boolean).length;
  const spikes = Object.values(v?.rows ?? {}).filter((x) => x && x.ratio >= 2);
  const simultaneous = Math.max(
    0,
    ...spikes.map((x) => spikes.filter((y) => y?.time === x?.time).length),
  );
  return (
    <>
      <article className="pulse">
        <h2>
          <BarChart3 />
          宽基 ETF 份额与成交
        </h2>
        <div className="metrics">
          <Metric
            title="估算净申购 / 亿元"
            value={totals.length ? sign(total) : "—"}
            dir={total}
          />
          <Metric
            title="可估算 / 监测数"
            value={e ? totals.length + " / 10" : "—"}
          />
          <Metric
            title="5 分钟量比 ≥ 2"
            value={coverage ? spikes.length : "—"}
          />
          <Metric title="同步放量最多" value={coverage ? simultaneous : "—"} />
        </div>
        <small>
          上交所份额 {e ? e.before + " → " + e.day : ""} · {status} · 份额变化 ×
          同日单位净值。深市仅展示行情份额，不计入估算。
        </small>
        <div className="wide">
          <table>
            <thead>
              <tr>
                <th>基金代码</th>
                <th>亿份</th>
                <th>变化 / 亿份</th>
                <th>估算 / 亿元</th>
                <th>折溢价</th>
                <th>5 分钟量倍数</th>
              </tr>
            </thead>
            <tbody>
              {funds.map((s) => {
                const code = s.slice(2),
                  row = e?.rows[code],
                  volume = v?.rows[code],
                  q = spot?.rows[code],
                  premium = q?.premium;
                return (
                  <tr key={s}>
                    <td>
                      <button onClick={() => open(s)}>{code}</button>
                      <small>{row ? e?.day : q?.time.slice(0, 10)}</small>
                    </td>
                    <td>{fmt(row?.shares ?? q?.shares)}</td>
                    <td className={tone(row?.change ?? 0)}>
                      {sign(row?.change)}
                    </td>
                    <td className={tone(row?.flow ?? 0)}>{sign(row?.flow)}</td>
                    <td>
                      {premium == null ? "—" : pct(premium)}
                      <small>{q?.time.slice(5, 16)}</small>
                    </td>
                    <td className={(volume?.ratio ?? 0) >= 2 ? "up" : ""}>
                      {fmt(volume?.ratio)}
                      <small>{volume?.time.slice(5)}</small>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <small>
          腾讯快照 · {spotStatus} · 折溢价与深市份额来自快照。
          <br />
          腾讯分钟线 · {volStatus} · 有效样本 {coverage} / 10 · 最近连续 5
          根分钟量 ÷ 前 5 根分钟量。折溢价按行情价与参考净值 IOPV
          估算。放量无法识别买方。
        </small>
      </article>
      <Disclosure />
    </>
  );
}
