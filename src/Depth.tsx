import { useMemo } from "react";
import { BarChart3, Layers } from "lucide-react";
import { decimals, pct, type Quote } from "./market";
import { distribution, retests, volumeSignals } from "./levels";

export default function Depth({ q }: { q: Quote }) {
  const partial = q.time.slice(11, 16) < "15:00",
    d = decimals(q.symbol);
  const profile = useMemo(() => distribution(q.bars), [q]);
  const tags = volumeSignals(q.bars, q.prev, partial);
  const history = useMemo(
    () =>
      [5, 10, 20, 60].map((n) =>
        retests(partial ? q.bars.slice(0, -1) : q.bars, n),
      ),
    [q, partial],
  );
  const span = (a: number[]) => a.map((x) => x.toFixed(d)).join(" – ");
  return (
    <section className="reports">
      <article>
        <h2>
          <BarChart3 />
          日线成交分布
        </h2>
        {profile ? (
          <>
            <small>
              近 {profile.count} 日 · 按日内高低区间均摊成交量，非真实持仓
            </small>
            <div className="hist" aria-label="按价格从低到高的成交量分布">
              {profile.bins.map(({ weight, price }, i) => (
                <i
                  key={i}
                  title={
                    price.toFixed(d) +
                    " · " +
                    ((100 * weight) / profile.volume).toFixed(1) +
                    "%"
                  }
                  style={{
                    height: (weight / profile.peak.weight) * 100 + "%",
                    background:
                      price === profile.peak.price
                        ? "#ffd278"
                        : price < q.price
                          ? "#38bda9"
                          : "#708eba",
                  }}
                />
              ))}
            </div>
            <div className="ends">
              <span>{profile.bins[0].price.toFixed(d)}</span>
              <b>密集价 {profile.peak.price.toFixed(d)}</b>
              <span>{profile.bins.at(-1)!.price.toFixed(d)}</span>
            </div>
            <p>
              估算成交均价 {profile.avg.toFixed(d)}，低于现价的成交占比{" "}
              {(100 * profile.below).toFixed(1)}%。
            </p>
            <p>
              中间 70% 区间 {span(profile.range70)}
              <br />
              中间 90% 区间 {span(profile.range90)}
            </p>
          </>
        ) : (
          <p>暂无有效成交量。</p>
        )}
      </article>
      <article>
        <h2>
          <Layers />
          量价与均线回踩
        </h2>
        <p>
          {tags.length
            ? tags.join(" · ")
            : partial
              ? "盘中暂不判定全天量价形态。"
              : "量价样本不足。"}
        </p>
        <small>近 250 个交易日 · 昨收在线上、当日触线，间隔五日去重</small>
        <table>
          <thead>
            <tr>
              <th>均线</th>
              <th>样本</th>
              <th>5 日守住</th>
              <th>5 日均变动</th>
            </tr>
          </thead>
          <tbody>
            {history.map((row) => (
              <tr key={row.n}>
                <td>MA{row.n}</td>
                <td>{row.count}</td>
                <td>
                  {row.count
                    ? ((100 * row.held) / row.count).toFixed(0) + "%"
                    : "—"}
                </td>
                <td>{row.avg === null ? "—" : pct(row.avg)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <small>守住指第 5 日收盘不低于触线日均线值。仅描述历史样本。</small>
      </article>
    </section>
  );
}
