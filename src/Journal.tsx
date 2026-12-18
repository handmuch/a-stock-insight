import { useEffect, useState } from "react";
import { BookOpenCheck, Clock3, ChevronDown } from "lucide-react";
import { decimals, pct, tone, type Quote } from "./market";
import {
  percentage,
  settled,
  summarize,
  signal,
  type RecordRow,
} from "./validation";
import "./journal.css";

type Report = {
  symbol: string;
  rule: string;
  records: RecordRow[];
  replay: RecordRow[];
  through: string | null;
  source: string | null;
  adjusted: boolean;
  tracking: string[];
  codes: string[];
  calendar: boolean;
};
type Props = {
  symbol: string;
  quote: Quote | null;
  market?: Quote | string;
  version: number;
  select: (symbol: string) => void;
  back: () => void;
};
const zone = (n: number) => (n > 0 ? "上破" : n < 0 ? "下破" : "区间内");
function verdict(row: RecordRow) {
  const r = settled(row);
  return !r
    ? row.outcome
      ? "跳过"
      : "待验证"
    : r.hit == null
      ? "观望"
      : r.hit
        ? "命中"
        : "未中";
}
function Detail({ row, d }: { row: RecordRow; d: number }) {
  const r = settled(row);
  return (
    <div className="j-detail">
      <span>
        观察区间 {row.low.toFixed(d)} – {row.high.toFixed(d)}{" "}
        {r && " · " + zone(r.zone)}
      </span>
      <span>
        MA5 / 10 / 20　{row.ma.map((n) => n.toFixed(d + 1)).join(" / ")}
      </span>
      <span>
        五日均量 {row.volume.toFixed(0)} 手 · 放量门槛{" "}
        {(row.volume * 1.2).toFixed(0)} 手
      </span>
      {row.saved && (
        <span>
          {row.source} · {row.adjusted ? "前复权" : "原始日线"} · 报价{" "}
          {row.stamp} · 保存 {row.saved.slice(0, 19)}
        </span>
      )}
      {r && (
        <span>
          次日收盘 {r.close.toFixed(d)} · 成交量为基准的 {r.ratio.toFixed(2)} 倍{" "}
          {r.verified &&
            " · " + r.source + " 核对时间 " + r.verified.slice(0, 19)}
        </span>
      )}
      {row.outcome && "skipped" in row.outcome && (
        <span>{row.outcome.skipped}</span>
      )}
    </div>
  );
}
export default function Journal({
  symbol,
  quote,
  market,
  version,
  select,
  back,
}: Props) {
  const [data, set] = useState<Report>();
  const [error, fail] = useState("");
  const [busy, save] = useState(false);
  const [mode, choose] = useState<"records" | "replay">();
  const [limit, range] = useState(60);
  const [filter, pick] = useState("全部");
  const [expanded, expand] = useState("");
  const [count, show] = useState(12);
  const path = "/api/journal/" + symbol;
  useEffect(() => {
    const controller = new AbortController();
    fetch(path, { signal: controller.signal, cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw Error();
        const x: Report = await res.json();
        if (!controller.signal.aborted && x.symbol === symbol) {
          set(x);
          fail("");
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) fail("验证记录读取失败，请刷新重试。");
      });
    return () => controller.abort();
  }, [path, symbol, quote, market, version]);
  if (!data)
    return (
      <article>
        <p>{error || "正在读取验证记录…"}</p>
      </article>
    );
  const tracking = data.tracking.includes(symbol);
  async function toggle() {
    save(true);
    try {
      const res = await fetch(path + "/tracking?enabled=" + !tracking, {
        method: "PUT",
      });
      if (!res.ok) throw Error();
      const x = await res.json();
      set((prev) => prev && { ...prev, tracking: x.tracking });
      fail("");
    } catch {
      fail("收盘跟踪设置失败，请重试。");
    } finally {
      save(false);
    }
  }
  const active = mode ?? (data.records.some(settled) ? "records" : "replay");
  const rows = data[active].slice(0, limit);
  const stats = summarize(rows);
  const filtered = rows.filter(
    (r) => filter === "全部" || verdict(r) === filter,
  );
  const latest = data.records[0],
    d = decimals(symbol);
  const options = [...new Set([symbol, ...data.tracking, ...data.codes])];
  function reset() {
    pick("全部");
    expand("");
    show(12);
  }
  return (
    <div className="journal">
      <article>
        <h2>
          <BookOpenCheck />
          策略验证 <em>{data.rule}</em>
          <button className="end" onClick={back}>
            返回图表
          </button>
        </h2>
        <div className="j-top">
          <strong>{quote?.name ?? symbol}</strong>
          <select
            aria-label="验证标的"
            value={symbol}
            onChange={(e) => select(e.target.value)}
          >
            {options.map((s) => (
              <option key={s} value={s}>
                {s}
                {data.tracking.includes(s) ? " · 跟踪中" : ""}
              </option>
            ))}
          </select>
          <button
            disabled={busy}
            className={tracking ? "on" : "end"}
            aria-pressed={tracking}
            onClick={toggle}
          >
            <Clock3 />
            {tracking ? "关闭收盘跟踪" : "开启收盘跟踪"}
          </button>
        </div>
        {error && <div role="alert">{error}</div>}
        {latest ? (
          <>
            <div className="j-plan">
              <div>
                最近存档 · {latest.day}
                <b className={tone(latest.direction)}>
                  {signal(latest.direction)} · {verdict(latest)}
                </b>
              </div>
              <div>
                基准收盘<b>{latest.close.toFixed(d)}</b>
              </div>
              <div>
                前 20 日区间
                <b>
                  {latest.low.toFixed(d)} – {latest.high.toFixed(d)}
                </b>
              </div>
              <div>
                放量门槛 / 手<b>{(latest.volume * 1.2).toFixed(0)}</b>
              </div>
            </div>
            <small>
              保存于 {latest.saved?.slice(0, 19)} · {latest.source} ·{" "}
              {latest.adjusted ? "前复权" : "原始日线"} · 当日首次存档后锁定
            </small>
          </>
        ) : (
          <p>
            暂无收盘存档。当天收盘报价通过校验且有 21 根有效日线时自动保存。
          </p>
        )}
        {quote?.journalError && (
          <div role="alert">本次记录写入失败，图表仍可查看。</div>
        )}
        <small>
          页面获取合格收盘行情时自动存档。开启跟踪后，本机服务在 15:05、15:35
          额外检查该代码，浏览器可关闭。
        </small>
        <details>
          <summary>规则与统计口径</summary>
          <p>
            MA5 ＞ MA10 ＞ MA20
            记偏涨，反向排列记偏跌，其他记观望。以次日收盘相对存档收盘的方向核对，平盘不算命中。观望不参与方向命中率。
          </p>
          <p>
            区间取存档日前 20
            根日线的高低点，触及边界算区间内。次日收盘高于上沿且成交量达到截至存档日五日均量的
            1.2
            倍，记放量上破。交易日待确认时不评分，停牌缺口、价格口径冲突和缺少核验依据的旧版结果标为跳过。
          </p>
        </details>
      </article>
      <article>
        <div className="j-tabs pulse-tabs">
          <button
            className={active === "records" ? "on" : ""}
            onClick={() => {
              choose("records");
              reset();
            }}
          >
            收盘存档 {data.records.length}
          </button>
          <button
            className={active === "replay" ? "on" : ""}
            onClick={() => {
              choose("replay");
              reset();
            }}
          >
            历史回放
          </button>
          <select
            aria-label="统计窗口"
            value={limit}
            onChange={(e) => {
              range(+e.target.value);
              reset();
            }}
          >
            {[20, 60, 250].map((n) => (
              <option key={n} value={n}>
                近 {n} 条
              </option>
            ))}
          </select>
        </div>
        <small>
          {active === "records"
            ? "仅统计事前保存的记录。待验证与跳过的记录不参与评分。"
            : "回放按现有日线重算，缺少独立昨收时无法排除历史除权影响。" +
              (data.through
                ? "截至 " +
                  data.through +
                  " · " +
                  data.source +
                  " · " +
                  (data.adjusted ? "前复权" : "原始日线")
                : "")}
        </small>
        {!data.calendar && <p>等待上证指数日线确认相邻交易日。</p>}
        <div className="j-plan">
          <div>
            方向命中率<b>{percentage(stats.hits, stats.calls)}</b>
            {stats.hits} / {stats.calls} 次判断
          </div>
          <div>
            方向覆盖率<b>{percentage(stats.calls, stats.done)}</b>已核对{" "}
            {stats.done} 条
          </div>
          <div>
            收在区间内<b>{percentage(stats.inside, stats.done)}</b>
            {stats.inside} / {stats.done} 次
          </div>
          <div>
            放量上破 / 上破
            <b>
              {stats.breakouts
                ? stats.confirmed + " / " + stats.breakouts
                : "—"}
            </b>
            待验 {stats.pending} · 跳过 {stats.skipped}
          </div>
        </div>
        {stats.done > 0 && (
          <>
            <div className="j-strip" aria-label="方向判断结果，左旧右新">
              {rows
                .slice()
                .reverse()
                .map((r) => (
                  <i
                    key={r.day}
                    title={r.day + " " + verdict(r)}
                    data-hit={verdict(r)}
                  />
                ))}
            </div>
            <small>
              左旧右新 · 青色命中，橙色未中，灰色未评分。
              {stats.calls < 30 ? "方向样本不足 30 条。" : ""}
              历史统计不能当作未来概率或交易收益。
            </small>
          </>
        )}
        <div className="j-top">
          <b>逐日核对</b>
          <small>点选行查看依据</small>
          <select
            aria-label="筛选验证结果"
            value={filter}
            onChange={(e) => {
              pick(e.target.value);
              show(12);
            }}
          >
            {["全部", "命中", "未中", "观望", "待验证", "跳过"].map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </div>
        <div className="j-row muted">
          <span>判断日 / 次日</span>
          <span>方向 / 收盘</span>
          <span>观察区间</span>
          <span>次日涨跌</span>
          <span>量价结果</span>
          <span>核对</span>
        </div>
        {filtered.slice(0, count).map((row) => {
          const r = settled(row),
            opened = expanded === row.day;
          return (
            <div key={row.day}>
              <button
                className="j-row"
                aria-expanded={opened}
                onClick={() => expand(opened ? "" : row.day)}
              >
                <span>
                  {row.day}
                  <small>
                    {row.outcome ? (row.outcome.day ?? "日期不明") : "等待收盘"}
                  </small>
                </span>
                <span className={tone(row.direction)}>
                  {signal(row.direction)}
                  <small>{row.close.toFixed(d)}</small>
                </span>
                <span>
                  {row.low.toFixed(d)} – {row.high.toFixed(d)}
                </span>
                <span className={tone(r?.change ?? 0)}>
                  {r ? pct(r.change) : "—"}
                </span>
                <span>
                  {r ? (r.ratio >= 1.2 ? "放量" : "") + zone(r.zone) : "—"}
                </span>
                <span data-hit={verdict(row)}>
                  {verdict(row)}
                  <ChevronDown />
                </span>
              </button>
              {opened && <Detail row={row} d={d} />}
            </div>
          );
        })}
        {!filtered.length && (
          <p>
            {rows.length
              ? "没有符合筛选条件的记录。"
              : active === "records"
                ? "暂无事前记录，可先查看历史回放。"
                : "暂无连续且完整的历史样本。"}
          </p>
        )}
        {filtered.length > count && (
          <button className="end" onClick={() => show(count + 20)}>
            查看更多（剩余 {filtered.length - count}）
          </button>
        )}
      </article>
    </div>
  );
}
