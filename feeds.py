"""Public market feeds. Keep adjusted, raw and intraday bars separate."""
import json
import math
import re
import sqlite3
from contextlib import closing
from datetime import datetime
from pathlib import Path
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

CN = ZoneInfo("Asia/Shanghai")
DB = Path(__file__).with_name("market.sqlite3")
SINA_K = "https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData"
FEED_ERRORS = (OSError, ValueError, KeyError, TypeError, IndexError, OverflowError)


def read(url, charset="utf-8"):
    headers = {"User-Agent": "Mozilla/5.0"}
    if "sina" in url:
        headers["Referer"] = "https://finance.sina.com.cn/"
    with urlopen(Request(url, headers=headers), timeout=4) as response:
        return response.read().decode(charset)


def validate(bars):
    previous = ""
    if not bars:
        raise ValueError("无数据")
    for day, o, c, low, high, vol in bars:
        if not (day > previous and 0 < low <= min(o, c) <= max(o, c) <= high
                and vol >= 0 and all(map(math.isfinite, (o, c, low, high, vol)))):
            raise ValueError("无效行情序列")
        previous = day
    return bars


def persist(symbol, key, payload=None):
    """Atomic per-series replacement avoids mixing different adjustment factors."""
    with closing(sqlite3.connect(DB, timeout=5)) as db, db:
        db.execute("""CREATE TABLE IF NOT EXISTS series (
            symbol TEXT, period TEXT, stamp TEXT, content TEXT,
            PRIMARY KEY(symbol, period))""")
        if payload is None:
            row = db.execute("SELECT content FROM series WHERE symbol=? AND period=?",
                             (symbol, key)).fetchone()
            return json.loads(row[0]) if row else None
        db.execute("""INSERT INTO series VALUES(?,?,?,?)
            ON CONFLICT(symbol,period) DO UPDATE SET stamp=excluded.stamp,
            content=excluded.content WHERE excluded.stamp>=series.stamp""",
                   (symbol, key, payload["time"], json.dumps(payload, allow_nan=False)))


def sina(symbol):
    line = read("https://hq.sinajs.cn/list=" + symbol, "gb18030")
    if not line.startswith(f'var hq_str_{symbol}="'):
        raise ValueError("代码不符")
    parts = line.split('"')[1].split(",")
    stamp = datetime.strptime(parts[30] + " " + parts[31], "%Y-%m-%d %H:%M:%S")
    opening, prev, price, high, low = map(float, parts[1:6])
    if not (0 < low <= price <= high and 0 < prev and low <= opening <= high):
        raise ValueError("无有效报价")
    return dict(symbol=symbol, name=parts[0], price=price, prev=prev,
                time=stamp.isoformat(" "), amount=float(parts[9])/1e8,
                adjusted=False, source="新浪", ohlc=[opening, price, low, high])


def raw_days(symbol, count=2500):
    items = json.loads(read(f"{SINA_K}?symbol={symbol}&scale=240&ma=no&datalen={count}"))
    return validate([[datetime.strptime(r["day"], "%Y-%m-%d").date().isoformat(),
                      float(r["open"]), float(r["close"]), float(r["low"]),
                      float(r["high"]), float(r["volume"])/100] for r in items])


def minute_bars(symbol, period):
    url = "https://ifzq.gtimg.cn/appstock/app/kline/mkline?param="
    data = json.loads(read(f"{url}{symbol},{period},,320"))["data"][symbol]
    bars = []
    for r in data[period]:
        stamp = datetime.strptime(r[0], "%Y%m%d%H%M").strftime("%Y-%m-%d %H:%M")
        bars.append([stamp, float(r[1]), float(r[2]), float(r[4]), float(r[3]), float(r[5])])
    return validate(bars)


def same_price(a, b, symbol):
    # Some index snapshots are rounded to two decimals.
    tick = 0.001 if symbol.startswith(("sh5", "sz15", "sz16")) else 0.01
    return abs(a - b) <= tick / 2 + 1e-8


def reconcile(primary, alternate, now):
    if primary is None:
        if alternate is None:
            raise ValueError("所有源均不可用")
        q = dict(alternate, adjusted=False)
        q["bars"] = raw_days(q["symbol"], 360)
        last = q["bars"][-1]
        q["matches"] = last[0] == q["time"][:10] and all(
            same_price(x, y, q["symbol"]) for x, y in zip(q["ohlc"], last[1:5]))
        q["check"] = "主源不可用 · 新浪原始日线"
    else:
        q = dict(primary, source="腾讯", check="新浪未返回 · 单源")
        if alternate:
            q["comparison"] = {"time": alternate["time"], "price": alternate["price"]}
            if q["time"][:10] != alternate["time"][:10]:
                q.update(matches=False, check="两源日期不同")
            elif not all(same_price(q[k], alternate[k], q["symbol"]) for k in ("price", "prev")):
                q.update(matches=False, check="两源价格不同")
            else:
                q["check"] = "腾讯与新浪价格一致"
    stamp = datetime.fromisoformat(q["time"])
    q["today"] = stamp.date() == now.date()
    q["cached"] = False
    if not q["matches"] and "不同" not in q["check"]:
        q["check"] = "日线与报价不一致"
    if q["bars"][-1][5] == 0:
        q.update(matches=False, check="暂无成交 · 请确认停牌状态")
    if q["today"]:
        clock = now.strftime("%H:%M")
        trading = "09:30" <= clock <= "11:30" or "13:00" <= clock < "15:00"
        age = (now.replace(tzinfo=None) - stamp).total_seconds()
        if (trading and age > 180) or (clock >= "15:00" and q["time"][11:16] < "15:00"):
            q.update(matches=False, check="报价延迟 · 等待更新")
    return q
