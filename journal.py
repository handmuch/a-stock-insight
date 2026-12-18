"""Close-only forecast journal. Replay never inserts predictions."""

import json
import sqlite3
from contextlib import closing, contextmanager
from datetime import datetime
from statistics import mean

import feeds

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
        q["matches"]
        and stamp[11:16] >= "15:00"
        and datetime.fromisoformat(stamp) <= now.replace(tzinfo=None)
    )
    return [
        b
        for b in q["bars"]
        if b[0] <= day and (b[0] < stamp[:10] or (closed and b[0] == stamp[:10]))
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
    dates = [b[0] for b in market["bars"] if b[5] > 0]
    return dict(zip(dates, dates[1:]))


def outcome(p, q, rows, following):
    day = p["day"]
    target = following.get(day)
    if following and day < min(following):
        return dict(day=None, skipped="超出指数日线窗口，无法确认次日")
    if not target or not rows or target > max(rows):
        return None
    if target not in rows or rows[target][5] <= 0:
        return dict(day=target, skipped="停牌或缺少次日成交")
    if day not in rows:
        return dict(day=target, skipped="原始日线已超出窗口")
    if not feeds.same_price(rows[day][2], p["close"], q["symbol"]) or (
        target == q["time"][:10]
        and not feeds.same_price(q["prev"], p["close"], q["symbol"])
    ):
        return dict(day=target, skipped="除权或价格口径变化")
    return grade(p, rows[target])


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
        and now.weekday() < 5
        and q["time"][11:16] >= "15:00"
    )
    with database() as db:
        pending = db.execute(
            """SELECT plan FROM forecasts WHERE rule=? AND symbol=?
            AND outcome IS NULL AND day < ?""",
            (RULE, symbol, bars[-1][0]),
        ).fetchall()
        if pending:
            following = sessions(now)
            rows = {b[0]: b for b in bars}
            for (raw,) in pending:
                p = json.loads(raw)
                result = outcome(p, q, rows, following)
                if result:
                    result.update(
                        verified=now.isoformat(" ", timespec="seconds"),
                        source=q["source"],
                    )
                    db.execute(
                        """UPDATE forecasts SET outcome=? WHERE rule=? AND symbol=?
                        AND day=? AND outcome IS NULL""",
                        (json.dumps(result), RULE, symbol, p["day"]),
                    )
        if make:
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
            if frozen:
                return json.loads(frozen[0])


def replay(bars, following):
    result = []
    for i in range(len(bars) - 2, 19, -1):
        target = bars[i + 1]
        if following.get(bars[i][0]) != target[0] or target[5] <= 0:
            continue
        p = plan(bars[i - 20 : i + 1])
        if p:
            result.append(dict(**p, outcome=grade(p, target)))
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
        codes = [
            row[0]
            for row in db.execute(
                "SELECT DISTINCT symbol FROM forecasts WHERE rule=? ORDER BY symbol",
                (RULE,),
            )
        ]
    following = sessions(now)
    return dict(
        rule=RULE,
        symbol=symbol,
        codes=codes,
        tracking=tracked(),
        records=[
            dict(**json.loads(p), outcome=json.loads(r) if r else None)
            for p, r in records
        ],
        replay=replay(bars, following),
        calendar=bool(following),
        through=bars[-1][0] if bars else None,
        source=snapshot["source"] if snapshot else None,
        adjusted=snapshot["adjusted"] if snapshot else False,
    )


def due(now, last):
    """Once per close window, including a late process start on the same day."""
    if now.weekday() >= 5 or now.strftime("%H:%M") < "15:05":
        return None
    slot = (now.date(), 1 if now.strftime("%H:%M") < "15:35" else 2)
    return slot if slot != last else None
