"""Close-only forecast journal. Replay never inserts predictions."""

import json
import sqlite3
from contextlib import closing, contextmanager
from datetime import date, datetime
from statistics import mean

import feeds
from sessions import is_session, next_session

RULE = "MA-1"
MARKET = "sh000001"


@contextmanager
def database():
    with closing(sqlite3.connect(feeds.DB, timeout=5)) as db, db:
        db.execute(
            """CREATE TABLE IF NOT EXISTS forecasts (
            rule TEXT, symbol TEXT, day TEXT, plan TEXT NOT NULL, outcome TEXT,
            PRIMARY KEY(rule, symbol, day))"""
        )
        db.execute("""CREATE TABLE IF NOT EXISTS tracking (symbol TEXT PRIMARY KEY)""")
        db.execute(
            """CREATE TABLE IF NOT EXISTS session_closes (
            symbol TEXT NOT NULL, day TEXT NOT NULL, evidence TEXT NOT NULL,
            PRIMARY KEY(symbol,day))"""
        )
        yield db


def track(symbol, enabled):
    with database() as db:
        if enabled:
            db.execute("INSERT OR IGNORE INTO tracking VALUES(?)", (symbol,))
        else:
            db.execute("DELETE FROM tracking WHERE symbol=?", (symbol,))


def tracked():
    with database() as db:
        return [r[0] for r in db.execute("SELECT symbol FROM tracking ORDER BY symbol")]


def plan(window):
    """The input ends at the close of T. No access to T+1 here."""
    if len(window) < 21 or any(row[5] <= 0 for row in window[-21:]):
        return None
    ma5, ma10, ma20 = [mean(row[2] for row in window[-n:]) for n in (5, 10, 20)]
    direction = 1 if ma5 > ma10 > ma20 else -1 if ma5 < ma10 < ma20 else 0
    prior = window[-21:-1]
    return dict(
        day=window[-1][0],
        close=window[-1][2],
        direction=direction,
        ma=[ma5, ma10, ma20],
        high=max(x[4] for x in prior),
        low=min(x[3] for x in prior),
        volume=mean(x[5] for x in window[-5:]),
    )


def grade(p, bar):
    day, _, close, _, _, volume = bar
    delta = close - p["close"]
    ratio = volume / p["volume"]
    return dict(
        day=day,
        close=close,
        change=100 * delta / p["close"],
        ratio=ratio,
        hit=(delta * p["direction"] > 0) if p["direction"] else None,
        zone=1 if close > p["high"] else -1 if close < p["low"] else 0,
    )


def complete(q, now):
    """Drop intraday, future or disputed candles, including after a restart."""
    day = now.date().isoformat()
    stamp = q["time"]
    closed = (
        (q["matches"] or q.get("historyOnly"))
        and stamp[11:16] >= "15:00"
        and datetime.fromisoformat(stamp) <= now.replace(tzinfo=None)
    )
    return [
        b
        for b in q["bars"]
        if b[0] <= day
        and (b[0] < min(day, stamp[:10]) or (closed and b[0] == stamp[:10]))
    ]


def remember_history(q, now):
    # Disputed quotes can provide past candles for replay, never new forecasts.
    bars = complete(q, now)
    if bars:
        feeds.persist(
            q["symbol"],
            "history",
            dict(
                time=bars[-1][0], bars=bars, source=q["source"], adjusted=q["adjusted"]
            ),
        )


def history(symbol, now):
    q = feeds.persist(symbol, "quote")
    bars = complete(q, now) if q else []
    previous = feeds.persist(symbol, "history")
    if previous and (not bars or previous["time"] > bars[-1][0]):
        return previous
    if bars:
        return dict(
            time=bars[-1][0], bars=bars, source=q["source"], adjusted=q["adjusted"]
        )
    return None


def sessions(now):
    market = history(MARKET, now)
    if not market:
        return {}
    dates = {
        b[0]
        for b in market["bars"]
        if b[5] > 0
        and b[0] <= now.date().isoformat()
        and is_session(date.fromisoformat(b[0]))
    }
    # Never turn two adjacent *rows* into adjacent sessions across a feed gap.
    following = {}
    for day in dates:
        target = next_session(day)
        if target in dates:
            following[day] = target
    return following


def close_evidence(q, bars):
    if not bars or bars[-1][0] != q["time"][:10]:
        return None
    target = bars[-1]
    return dict(
        day=target[0],
        bar=target,
        base=bars[-2] if len(bars) > 1 else None,
        prev=q["prev"],
        source=q["source"],
        adjusted=q["adjusted"],
        stamp=q["time"],
    )


def read_closes(db, symbol, start):
    return {
        day: json.loads(data)
        for day, data in db.execute(
            "SELECT day,evidence FROM session_closes WHERE symbol=? AND day>=?",
            (symbol, start),
        )
    }


def check_basis(p, symbol, base, bar, evidence):
    """Use the target day's own previous close even if verification runs later."""
    if not feeds.same_price(base[2], p["close"], symbol):
        return "除权或基准价变化"
    if evidence:
        if not feeds.same_price(evidence["prev"], p["close"], symbol):
            return "除权或昨收口径变化"
        if not feeds.same_price(evidence["bar"][2], bar[2], symbol):
            return "次日收盘价口径变化"
        if not feeds.same_volume(evidence["bar"][5], bar[5]):
            return "次日成交量口径变化"
    return None


def outcome(p, symbol, target, evidence, rows):
    if evidence:
        base = evidence["base"]
        if not base or base[0] != p["day"]:
            return dict(day=target, skipped="缺少相邻交易日的基准价")
        bar = evidence["bar"]
        reason = check_basis(p, symbol, base, bar, evidence)
        if reason:
            return dict(day=target, skipped=reason)
        return grade(p, bar)
    if not rows or target >= max(rows):
        return None
    if target not in rows or rows[target][5] <= 0:
        return dict(day=target, skipped="停牌或缺少次日成交")
    return dict(day=target, skipped="缺少次日独立收盘快照，无法核对昨收")


def settle(symbol, bars, evidence, now, index_arrived):
    # Whichever feed arrives second can finish the pair. Never use a later
    # quote's previous close or recompute a target bar from a revised series.
    with database() as db:
        pending = db.execute(
            """SELECT symbol,plan FROM forecasts WHERE rule=? AND outcome IS NULL
               AND day < ? AND (symbol=? OR ?)""",
            (RULE, bars[-1][0], symbol, index_arrived),
        ).fetchall()
        if not pending:
            return
        following = sessions(now)
        rows = {b[0]: b for b in bars}
        for code, raw in pending:
            p = json.loads(raw)
            target = following.get(p["day"])
            if not target:
                continue
            row = db.execute(
                "SELECT evidence FROM session_closes WHERE symbol=? AND day=?",
                (code, target),
            ).fetchone()
            proof = json.loads(row[0]) if row else None
            if not proof and symbol == code and evidence and evidence["day"] == target:
                proof = evidence
            result = outcome(p, code, target, proof, rows if symbol == code else None)
            if result:
                result.update(
                    verified=now.isoformat(" ", timespec="seconds"),
                    source=proof["source"] if proof else None,
                    checked=True,
                )
                db.execute(
                    """UPDATE forecasts SET outcome=? WHERE rule=? AND symbol=?
                              AND day=? AND outcome IS NULL""",
                    (json.dumps(result), RULE, code, p["day"]),
                )


def sync(q, now, save=True):
    if not q or not q["matches"] or q["cached"]:
        return
    symbol = q["symbol"]
    bars = complete(q, now)
    today = now.date().isoformat()
    if not bars:
        return
    make = (
        save
        and bars[-1][0] == today == q["time"][:10]
        and is_session(now.date())
        and q["time"][11:16] >= "15:00"
    )
    evidence = close_evidence(q, bars)
    # Store even when the index has not arrived or the 21-bar window is short.
    # Keep the first validated close immutable, just like the plan.
    frozen = None
    if make:
        with database() as db:
            db.execute(
                "INSERT OR IGNORE INTO session_closes VALUES(?,?,?)",
                (symbol, evidence["day"], json.dumps(evidence)),
            )
            p = plan(bars)
            if p:
                p.update(
                    saved=now.isoformat(" ", timespec="seconds"),
                    stamp=q["time"],
                    name=q["name"],
                    source=q["source"],
                    adjusted=q["adjusted"],
                )
                db.execute(
                    "INSERT OR IGNORE INTO forecasts VALUES(?,?,?,?,NULL)",
                    (RULE, symbol, today, json.dumps(p)),
                )
            frozen = db.execute(
                "SELECT plan FROM forecasts WHERE rule=? AND symbol=? AND day=?",
                (RULE, symbol, today),
            ).fetchone()
    settle(symbol, bars, evidence, now, index_arrived=make and symbol == MARKET)
    return json.loads(frozen[0]) if frozen else None


def replay(bars, following, symbol="", closes=None, archived=None):
    result = []
    for i in range(len(bars) - 2, 19, -1):
        target = bars[i + 1]
        if following.get(bars[i][0]) != target[0] or target[5] <= 0:
            continue
        p = plan(bars[i - 20 : i + 1])
        if p:
            prior = (archived or {}).get(p["day"])
            basis = prior or p
            evidence = (closes or {}).get(target[0])
            reason = check_basis(basis, symbol, bars[i], target, evidence)
            if prior and prior.get("outcome") and prior["outcome"].get("skipped"):
                reason = prior["outcome"]["skipped"]
            result.append(
                dict(
                    **p,
                    outcome=(
                        dict(day=target[0], skipped=reason)
                        if reason
                        else grade(p, target)
                    )
                )
            )
        if len(result) >= 250:
            break
    return result


def report(symbol, now):
    q = feeds.persist(symbol, "quote")
    # A concurrent index refresh may have completed after the security.
    sync(q, now, save=False)
    snapshot = history(symbol, now)
    bars = snapshot["bars"] if snapshot else []
    with database() as db:
        records = db.execute(
            """SELECT plan, outcome FROM forecasts
            WHERE rule=? AND symbol=? ORDER BY day DESC""",
            (RULE, symbol),
        ).fetchall()
        closes = read_closes(db, symbol, bars[0][0] if bars else "")
        codes = [
            row[0]
            for row in db.execute(
                "SELECT DISTINCT symbol FROM forecasts WHERE rule=? ORDER BY symbol",
                (RULE,),
            )
        ]
    if q:
        evidence = close_evidence(q, complete(q, now))
        if evidence:
            closes.setdefault(evidence["day"], evidence)
    archived = {}
    for raw, raw_result in records:
        p = json.loads(raw)
        r = json.loads(raw_result) if raw_result else None
        # Preserve earlier DB contents but never count an unaudited legacy score.
        if r and not r.get("checked") and not r.get("skipped"):
            r = dict(day=r.get("day"), skipped="旧版结果缺少交易日及昨收核验，暂不计分")
        archived[p["day"]] = dict(**p, outcome=r)
    following = sessions(now)
    return dict(
        rule=RULE,
        symbol=symbol,
        codes=codes,
        tracking=tracked(),
        records=list(archived.values()),
        replay=replay(bars, following, symbol, closes, archived),
        calendar=bool(following),
        through=bars[-1][0] if bars else None,
        source=snapshot["source"] if snapshot else None,
        adjusted=snapshot["adjusted"] if snapshot else False,
    )


def due(now, last):
    """Once per close window, including a late process start on the same day."""
    if not is_session(now.date()) or now.strftime("%H:%M") < "15:05":
        return None
    slot = (now.date(), 1 if now.strftime("%H:%M") < "15:35" else 2)
    return slot if slot != last else None
