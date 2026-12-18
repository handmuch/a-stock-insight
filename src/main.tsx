import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";
import {
  Activity,
  BriefcaseBusiness,
  Star,
  Plus,
  RefreshCw,
  Search,
  FileText,
  TrendingUp,
  X,
} from "lucide-react";
import {
  refreshWindow,
  sparkPoints,
  indices,
  funds,
  symbol,
  change,
  decimals,
  pct,
  tone,
  indicators,
  type Quote,
} from "./market";
import { Mood, LiveMoves, Rotation, Etf } from "./Pulse";
import { signal } from "./validation";
import Journal from "./Journal";
import Depth from "./Depth";
import Periods from "./Periods";
import "./style.css";

type Position = { cost: number; shares: number };
type Book = { positions: Record<string, Position>; watch: string[] };
type Rank = {
  name: string;
  pct: number;
  amount: number;
  symbol: string;
  leader: string;
};
type Quotes = Record<string, Quote | string>;
const storage = "asi-book-v1";
const tabs = ["我的持仓", "市场总览", "异动雷达", "宽基ETF", "策略验证"];
const ranks = ["盘中异动", "行业轮动", "涨幅榜", "跌幅榜"];
async function get(path: string) {
  const response = await fetch("/api/" + path, {
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.detail);
  return result;
}
function Spark({ q }: { q: Quote }) {
  const prices = q.bars.slice(-48).map((x) => x[2]);
  const points = sparkPoints(prices);
  return (
    <svg viewBox="0 0 150 54" className={tone(change(q))}>
      <defs>
        <linearGradient id={q.symbol} x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".27" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon
        points={"0,54 " + points + " 150,54"}
        fill={"url(#" + q.symbol + ")"}
      />
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      />
    </svg>
  );
}
function Review({ q, verify }: { q: Quote; verify: () => void }) {
  const [, o, c, l, h] = q.bars.at(-1)!,
    { MA20, ratio, 前高: high, 前低: low } = indicators(q.bars),
    d = decimals(q.symbol);
  const title = !q.today
    ? "历史复盘"
    : q.time.slice(11, 16) < "15:00"
      ? "盘中观察"
      : "当日复盘";
  const intraday = q.time.slice(11, 16) < "15:00";
  const direction = change(q) > 0 ? "上涨" : change(q) < 0 ? "下跌" : "平盘";
  return (
    <section className="reports">
      <article>
        <h2>
          <FileText />
          {title} · 日线
        </h2>
        <p>
          {o > q.prev ? "高开" : o < q.prev ? "低开" : "平开"}，{direction}{" "}
          {Math.abs(change(q)).toFixed(2)}%。
          {h > l
            ? "价格位于日内区间的 " +
              (((c - l) / (h - l)) * 100).toFixed(1) +
              "% 位置。"
            : "全天报价无振幅。"}
        </p>
        <p>
          {intraday ? (
            "盘中累计量与完整日成交量不可直接比较。"
          ) : ratio === null ? (
            "暂无有效五日均量。"
          ) : (
            <>
              成交量为此前五日均量的 {ratio.toFixed(2)} 倍，
              {ratio < 0.8 ? "缩量" : ratio >= 1.2 ? "放量" : "平量"}
              {direction}。
            </>
          )}
          {MA20 !== null && "较 MA20 偏离 " + pct((c / MA20 - 1) * 100) + "。"}
        </p>
      </article>
      <article>
        <h2>
          <TrendingUp />
          次日推演 · 日线
          <button className="end" onClick={verify}>
            查看验证
          </button>
        </h2>
        {q.forecast ? (
          <>
            <p>
              收盘已存档 · 次日方向{" "}
              <b className={tone(q.forecast.direction)}>
                {signal(q.forecast.direction)}
              </b>
              。MA5、MA10、MA20 分别为{" "}
              {q.forecast.ma.map((x) => x.toFixed(d + 1)).join("、")}。
            </p>
            <p>
              以下个交易日收盘核对。高于 {q.forecast.high.toFixed(d)}{" "}
              且成交量达到 {(q.forecast.volume * 1.2).toFixed(0)}{" "}
              手，记放量上破。低于 {q.forecast.low.toFixed(d)}，记向下破位。
            </p>
            <small>
              锁定于 {q.forecast.saved.slice(0, 19)} · 基准收盘{" "}
              {q.forecast.close.toFixed(d)}
            </small>
          </>
        ) : high !== null && low !== null ? (
          <>
            <p>
              {intraday ? "盘中预览，收盘后再存档。" : "仅展示观察条件。"}前 20
              日区间 {low.toFixed(d)} 至 {high.toFixed(d)}，
              {c > high
                ? "已越过上沿，关注回踩能否守住。"
                : c < low
                  ? "已跌破下沿，关注能否收复。"
                  : "当前仍在区间内。"}
            </p>
            <p>
              下个交易日若收在 {high.toFixed(d)}{" "}
              上方，观察成交量能否达到截至本日五日均量的 1.2 倍。若收在{" "}
              {low.toFixed(d)} 下方，记录为向下破位。
            </p>
          </>
        ) : (
          <p>未满 21 根日线，暂不推演。</p>
        )}
      </article>
    </section>
  );
}
function Radar({
  tracked,
  version,
  open,
}: {
  tracked: string[];
  version: number;
  open: (s: string) => void;
}) {
  const [kind, pick] = useState(0),
    [result, set] = useState<{ rows: Rank[]; fetched: string }>(),
    [error, fail] = useState("");
  useEffect(() => {
    let active = true;
    set(undefined);
    fail("");
    if (kind < 2) return;
    get("radar/" + ["", "", "up", "down"][kind])
      .then((r) => active && set(r))
      .catch(() => active && fail("榜单不可用，请刷新重试"));
    return () => {
      active = false;
    };
  }, [version, kind]);
  return (
    <article>
      <div className="tools">
        {ranks.map((t, i) => (
          <button
            key={i}
            className={i === kind ? "on" : ""}
            onClick={() => pick(i)}
          >
            {t}
          </button>
        ))}
      </div>
      {kind === 0 ? (
        <LiveMoves version={version} open={open} tracked={tracked} />
      ) : kind === 1 ? (
        <Rotation version={version} open={open} />
      ) : (
        <>
          <small>
            {error ||
              (!result
                ? "正在读取…"
                : "新浪财经 · 抓取于 " +
                  result.fetched +
                  "，源未提供交易日期。" +
                  "点击名称查看详情。")}
          </small>
          <div className="rank muted">
            <span>股票</span>
            <span>涨跌幅</span>
            <span>成交额</span>
            <span>报价时间</span>
          </div>
          {result?.rows.map((r) => (
            <button
              key={r.name}
              className="rank"
              onClick={() => open(r.symbol)}
            >
              <span>{r.name}</span>
              <span className={tone(r.pct)}>{pct(r.pct)}</span>
              <span>{r.amount.toFixed(2)} 亿</span>
              <span>{r.leader}</span>
            </button>
          ))}
        </>
      )}
    </article>
  );
}
function App() {
  const [book, save] = useState<Book>(
    () =>
      JSON.parse(localStorage.getItem(storage) || "null") ?? {
        positions: {},
        watch: [],
      },
  );
  const positions = Object.keys(book.positions),
    watch = book.watch;
  const [id, select] = useState(positions[0] || watch[0] || indices[0]),
    [tab, page] = useState(0),
    [version, reload] = useState(0);
  const [input, type] = useState(""),
    [edit, dialog] = useState<null | "position" | "watch">(null),
    [code, enter] = useState(""),
    [error, fail] = useState("");
  const [quotes, set] = useState<Quotes>({});
  const [auto, setAuto] = useState(
    () => localStorage.getItem("asi-refresh") !== "off",
  );
  const [windowOpen, session] = useState(() => refreshWindow(new Date()));
  useEffect(() => {
    function tick() {
      const allowed = refreshWindow(new Date());
      session(allowed);
      if (auto && allowed && !document.hidden) reload((v) => v + 1);
    }
    const timer = setInterval(tick, 60000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [auto]);
  const group = tab === 3 ? funds : indices;
  const ids = [
    ...new Set([
      id,
      ...indices.slice(0, 4),
      ...(tab === 1 || tab === 3 ? group : []),
      ...positions,
      ...watch,
    ]),
  ].join(",");
  useEffect(() => {
    let active = true;
    for (const s of ids.split(",")) {
      const update = (q: Quote | string) => {
        if (active) set((prev) => ({ ...prev, [s]: q }));
      };
      get("quote/" + s)
        .then(update)
        .catch((e) => update(e.message || "连接失败"));
    }
    return () => {
      active = false;
    };
  }, [ids, version]);
  function store(b: Book) {
    localStorage.setItem(storage, JSON.stringify(b));
    save(b);
  }
  function open(s: string) {
    if (s === id) reload((v) => v + 1);
    select(s);
    if (tab !== 4) page(0);
    fail("");
    window.scrollTo(0, 0);
  }
  function toggle(s: string) {
    store({
      ...book,
      watch: watch.includes(s) ? watch.filter((k) => k !== s) : [...watch, s],
    });
  }
  function form(mode: "position" | "watch", s = "") {
    enter(s);
    dialog(mode);
    fail("");
  }
  function list(items: string[], mode: "position" | "watch") {
    return (
      <>
        <h2>
          {mode === "watch" ? <Star /> : <BriefcaseBusiness />}
          {mode === "watch" ? "自选" : "我的持仓"}（{items.length}）
          <button
            className="end"
            aria-label={mode === "watch" ? "添加自选" : "添加持仓"}
            onClick={() => form(mode)}
          >
            <Plus />
          </button>
        </h2>
        {items.length === 0 ? (
          <button className="empty" onClick={() => form(mode)}>
            {mode === "watch" ? "＋ 添加自选" : "＋ 录入持仓成本和数量"}
          </button>
        ) : (
          <>
            <div className="row muted">
              <span>名称 / 代码</span>
              <span>最新价</span>
              <span>涨跌幅</span>
            </div>
            {items.map((s) => {
              const r = quotes[s];
              return (
                <button
                  className={"row " + (s === id && !tab ? "selected" : "")}
                  key={s}
                  onClick={() => open(s)}
                >
                  {typeof r === "object" ? (
                    <>
                      <span>
                        {r.name}
                        <small>
                          {s.slice(2)}
                          {r.cached
                            ? " · 缓存"
                            : !r.matches
                              ? " · 待核"
                              : !r.today
                                ? " · 历史"
                                : ""}
                        </small>
                      </span>
                      <span>{r.price.toFixed(decimals(s))}</span>
                      <span className={tone(change(r))}>{pct(change(r))}</span>
                    </>
                  ) : (
                    <>
                      <span>{s}</span>
                      <span>{r ? "不可用" : "…"}</span>
                    </>
                  )}
                </button>
              );
            })}
          </>
        )}
      </>
    );
  }
  const data = quotes[id],
    q = typeof data === "object" ? data : null,
    pos = book.positions[id],
    d = decimals(id);
  const editId = symbol(code),
    old = editId ? book.positions[editId] : null;
  const pending = ids.split(",").some((k) => !quotes[k]);
  return (
    <>
      <header>
        <strong>
          <TrendingUp />
          A-Stock Insight
        </strong>
        <nav>
          {tabs.map((t, i) => (
            <button
              key={t}
              className={tab === i ? "active" : ""}
              onClick={() => {
                page(i);
                fail("");
              }}
            >
              {t}
            </button>
          ))}
        </nav>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const s = symbol(input);
            if (!s) return fail("请输入六位证券代码，如 600000 或 sh000001");
            open(s);
            type("");
          }}
        >
          <Search />
          <input
            placeholder="输入证券代码，回车分析"
            value={input}
            onChange={(e) => type(e.target.value)}
          />
        </form>
        <button
          aria-pressed={auto}
          className="refresh-mode"
          title="北京时间交易时段每分钟刷新，15:05 和 15:35 补刷"
          onClick={() => {
            localStorage.setItem("asi-refresh", auto ? "off" : "on");
            setAuto(!auto);
          }}
        >
          {auto ? (windowOpen ? "自动 · 60秒" : "自动 · 休市") : "仅手动"}
        </button>
        <button
          onClick={() => {
            reload((v) => v + 1);
          }}
        >
          <RefreshCw className={pending ? "spin" : ""} />
          刷新
        </button>
      </header>
      <main>
        {error && !edit && <div role="alert">{error}</div>}
        <div className="strip">
          {indices.slice(0, 4).map((s) => {
            const r = quotes[s];
            return (
              <button key={s} onClick={() => open(s)}>
                {typeof r === "object" ? (
                  <>
                    <b>
                      {r.name} <em>{s.slice(2)}</em>
                    </b>
                    <strong className={tone(change(r))}>
                      {r.price.toFixed(2)}
                    </strong>
                    <span className={tone(change(r))}>
                      {pct(change(r))}{" "}
                      <em>
                        {r.time.slice(5, 16)}
                        {r.cached ? " 缓存" : !r.matches ? " 待核" : ""}
                      </em>
                    </span>
                    {r.matches && <Spark q={r} />}
                  </>
                ) : (
                  s + (r ? " 暂不可用" : " 加载中…")
                )}
              </button>
            );
          })}
        </div>
        <div className="layout">
          <aside>
            {list(positions, "position")}
            {list(watch, "watch")}
            <div className="shortcuts">
              <h2>
                <Activity />
                指数速览
              </h2>
              {indices.slice(4).map((s, i) => (
                <button key={s} onClick={() => open(s)}>
                  {["沪深300", "上证50", "中证500", "中证1000", "中证A500"][i]}
                  <em>{s.slice(2)} ›</em>
                </button>
              ))}
            </div>
          </aside>
          <div className="detail">
            {tab === 4 ? (
              <Journal
                key={id}
                symbol={id}
                quote={q}
                market={quotes[indices[0]]}
                version={version}
                select={open}
                back={() => page(0)}
              />
            ) : tab === 2 ? (
              <Radar
                version={version}
                open={open}
                tracked={[...positions, ...watch]}
              />
            ) : tab !== 0 ? (
              <>
                {tab === 1 ? (
                  <Mood version={version} open={open} />
                ) : (
                  <Etf version={version} open={open} />
                )}
                <article>
                  <h2>
                    <Activity />
                    {tabs[tab]}
                  </h2>
                  <small>腾讯 / 新浪 · 点击查看日线与核验状态</small>
                  <div className="rank muted">
                    <span>名称</span>
                    <span>涨跌幅</span>
                    <span>成交额</span>
                    <span>成交量 / 前5日均量</span>
                  </div>
                  {group.map((s) => {
                    const r = quotes[s];
                    return (
                      <button key={s} className="rank" onClick={() => open(s)}>
                        {typeof r === "object" ? (
                          <>
                            <span>
                              {r.name}
                              <small>
                                {s} · {r.time.slice(5, 16)}
                                {r.cached ? " 缓存" : !r.matches ? " 待核" : ""}
                              </small>
                            </span>
                            <span className={tone(change(r))}>
                              {pct(change(r))}
                            </span>
                            <span>{r.amount.toFixed(2)} 亿</span>
                            <span>
                              {r.matches && r.time.slice(11, 16) >= "15:00"
                                ? (indicators(r.bars).ratio?.toFixed(2) ?? "—")
                                : "—"}
                            </span>
                          </>
                        ) : (
                          s + (r ? " 暂不可用" : " …")
                        )}
                      </button>
                    );
                  })}
                </article>
              </>
            ) : (
              <>
                <article className="plot">
                  {!q ? (
                    <h2>
                      {id} · {typeof data === "string" ? data : "正在读取行情…"}
                    </h2>
                  ) : (
                    <>
                      <div className="summary">
                        <div>
                          <h1>
                            {q.name} <em>{id}</em>
                            <button
                              aria-label="切换自选"
                              onClick={() => toggle(id)}
                            >
                              <Star
                                color={
                                  watch.includes(id)
                                    ? "#ffc652"
                                    : "currentColor"
                                }
                                fill={watch.includes(id) ? "#ffc652" : "none"}
                              />
                            </button>
                          </h1>
                          <small>
                            {q.cached ? "缓存" : q.source + "行情"} · {q.time}{" "}
                            {!q.today
                              ? "历史快照"
                              : q.time.slice(11, 16) < "15:00"
                                ? "盘中快照"
                                : "收盘时段快照"}
                          </small>
                        </div>
                        <div className={tone(change(q))}>
                          <strong>{q.price.toFixed(d)}</strong> {pct(change(q))}
                          <small>
                            {q.adjusted ? "前复权" : "原始日线"} · 昨收{" "}
                            {q.prev.toFixed(d)}
                          </small>
                        </div>
                        {q.matches && (
                          <div className="stats">
                            {["今开", "最高", "最低", "成交额"].map((t, i) => (
                              <span key={t}>
                                {t}{" "}
                                <b>
                                  {i === 3
                                    ? q.amount.toFixed(2) + " 亿"
                                    : Number(
                                        q.bars.at(-1)![[1, 4, 3][i]],
                                      ).toFixed(d)}
                                </b>
                              </span>
                            ))}
                          </div>
                        )}
                        {!indices.includes(id) && (
                          <button
                            className="on"
                            onClick={() => form("position", id)}
                          >
                            {pos ? "编辑持仓" : "加入持仓"}
                          </button>
                        )}
                      </div>
                      <div
                        className={
                          "source " +
                          (!q.matches || !q.comparison || q.cached
                            ? "warn"
                            : "")
                        }
                      >
                        {q.check}
                        {!q.matches && (
                          <span>
                            {q.historyOnly
                              ? "仅展示历史日线。"
                              : "报价待核，暂停日线复盘与次日推演。"}
                            分时可独立查看。
                          </span>
                        )}
                        {q.comparison && !q.cached && (
                          <span>
                            新浪 {q.comparison.price.toFixed(d)} ·{" "}
                            {q.comparison.time}
                          </span>
                        )}
                        {q.cached && <span>仅供历史查看</span>}
                      </div>
                      {pos && (
                        <div className="legend">
                          持有 {pos.shares} 股 / 份　成本 {pos.cost}　
                          <span className={tone(q.price - pos.cost)}>
                            {q.cached || !q.today
                              ? "历史快照盈亏"
                              : q.matches
                                ? "浮动盈亏"
                                : "按待核报价估算盈亏"}{" "}
                            ¥{((q.price - pos.cost) * pos.shares).toFixed(2)}（
                            {pct(100 * (q.price / pos.cost - 1))}）
                          </span>
                        </div>
                      )}
                    </>
                  )}
                  <Periods
                    symbol={id}
                    q={q}
                    cost={pos?.cost}
                    version={version}
                  />
                </article>
                {q?.matches && q.today && !q.cached && (
                  <>
                    <Review
                      q={q}
                      verify={() => {
                        page(4);
                        window.scrollTo(0, 0);
                      }}
                    />
                    <Depth q={q} />
                  </>
                )}
              </>
            )}
          </div>
        </div>
        <footer>
          数据可能延迟 · 北京时间 · 条件推演仅供复盘，未计交易费用
        </footer>
      </main>
      {edit && (
        <div className="overlay">
          <form
            className="modal"
            onSubmit={async (e) => {
              e.preventDefault();
              const s = symbol(code),
                fd = new FormData(e.currentTarget);
              if (!s) return fail("请输入六位证券代码");
              if (edit === "position" && indices.includes(s))
                return fail("指数不能录入持仓");
              if (edit === "watch" && watch.includes(s))
                return fail("已在自选中");
              try {
                await get("quote/" + s);
              } catch {
                return fail("无法确认证券，请检查代码或网络");
              }
              if (edit === "watch") toggle(s);
              else
                store({
                  ...book,
                  positions: {
                    ...book.positions,
                    [s]: {
                      cost: Number(fd.get("cost")),
                      shares: Number(fd.get("shares")),
                    },
                  },
                });
              dialog(null);
              open(s);
            }}
          >
            <h2>
              {edit === "watch" ? "添加自选" : old ? "编辑持仓" : "添加持仓"}
              <button
                className="end"
                type="button"
                aria-label="关闭"
                onClick={() => {
                  dialog(null);
                  fail("");
                }}
              >
                <X />
              </button>
            </h2>
            <label>
              证券代码
              <input
                required
                value={code}
                onChange={(e) => enter(e.target.value)}
                placeholder="六位代码或带交易所前缀"
              />
            </label>
            {edit === "position" && (
              <div key={code}>
                <label>
                  每股 / 份成本（元）
                  <input
                    type="number"
                    required
                    name="cost"
                    min=".0001"
                    step=".0001"
                    defaultValue={old?.cost}
                  />
                </label>
                <label>
                  持有数量
                  <input
                    type="number"
                    required
                    name="shares"
                    min="1"
                    defaultValue={old?.shares}
                  />
                </label>
              </div>
            )}
            {error && <div role="alert">{error}</div>}
            <button className="on">保存</button>
            {old && edit === "position" && editId && (
              <button
                type="button"
                onClick={() => {
                  if (confirm("移除这条持仓记录？")) {
                    const b = { ...book.positions };
                    delete b[editId];
                    store({ ...book, positions: b });
                    dialog(null);
                  }
                }}
              >
                移除持仓
              </button>
            )}
          </form>
        </div>
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
