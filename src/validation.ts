export type Outcome = {
  day: string;
  close: number;
  change: number;
  ratio: number;
  zone: number;
  hit: boolean | null;
  verified?: string;
  source?: string;
};
export type RecordRow = {
  day: string;
  close: number;
  direction: number;
  ma: number[];
  low: number;
  high: number;
  volume: number;
  source?: string;
  saved?: string;
  stamp?: string;
  adjusted?: boolean;
  outcome: Outcome | { day: string | null; skipped: string } | null;
};

export function settled(row: RecordRow) {
  return row.outcome && "hit" in row.outcome ? row.outcome : null;
}

export function summarize(rows: RecordRow[]) {
  const done = rows.filter(settled);
  const calls = done.filter((r) => r.direction !== 0);
  const hits = calls.filter((r) => settled(r)!.hit).length;
  const inside = done.filter((r) => settled(r)!.zone === 0).length;
  const breakouts = done.filter((r) => settled(r)!.zone > 0);
  const confirmed = breakouts.filter((r) => settled(r)!.ratio >= 1.2).length;
  const pending = rows.filter((r) => !r.outcome).length;
  return {
    done: done.length,
    calls: calls.length,
    hits,
    inside,
    breakouts: breakouts.length,
    confirmed,
    pending,
    skipped: rows.length - done.length - pending,
  };
}
export function percentage(a: number, b: number) {
  return b ? ((100 * a) / b).toFixed(1) + "%" : "—";
}

export const signal = (n: number) => (n > 0 ? "偏涨" : n < 0 ? "偏跌" : "观望");
