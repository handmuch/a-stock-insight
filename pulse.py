"""Market observations. Only date-bearing feeds can be joined across trading days."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from functools import lru_cache
import json
import math
from pathlib import Path
import re
import threading
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from fastapi import APIRouter, HTTPException

from feeds import (
    sina as snapshot,
    CN,
    FEED_ERRORS,
    persist,
    raw_days,
    read,
    minute_bars,
)

api = APIRouter(prefix="/api/pulse")
pool = ThreadPoolExecutor(6)
locks = {
    k: threading.Lock()
    for k in ("breadth", "limits", "moves", "sectors", "etf", "spot", "volume")
}
base = "https://push2ex.eastmoney.com/"
token = "7eea3edcaed734bea9cbfc24409ed989"
sina = "https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center."
reports = json.loads(
    Path(__file__).with_name("data").joinpath("disclosures.json").read_text()
)
events = {
    8201: "火箭发射",
    8202: "快速反弹",
    8203: "高台跳水",
    8204: "加速下跌",
    8193: "大笔买入",
    8194: "大笔卖出",
    4: "封涨停板",
    8: "封跌停板",
    16: "打开涨停",
    32: "打开跌停",
    8213: "60日新高",
    8214: "60日新低",
}


def optional(fn, *args):
    try:
        return fn(*args)
    except FEED_ERRORS:
        return None


def number(v):
    x = float(v)
    if not math.isfinite(x):
        raise ValueError("数值异常")
    return x


def stock(code):
    if not re.fullmatch("[0-9]{6}", code):
        raise ValueError("代码异常")
    return (
        "bj"
        if code.startswith(("4", "8", "92"))
        else "sh" if code.startswith("6") else "sz"
    ) + code


def clock(value):
    return datetime.strptime(str(value).zfill(6), "%H%M%S").strftime("%H:%M:%S")


def timestamp():
    return datetime.now(CN).strftime("%Y-%m-%d %H:%M:%S")


def trading_days():
    return [row[0] for row in raw_days("sh000001", 10)]


def breadth_from_ranks(count, page):
    """Locate both zero crossings in a descending snapshot without downloading 70 pages."""

    @lru_cache(None)
    def rows(i):
        values = [number(x["changepercent"]) for x in page(i + 1)]
        if len(values) != min(80, count - i * 80) or values != sorted(
            values, reverse=True
        ):
            raise ValueError("榜单异常")
        return values

    def boundary(include_zero):
        left, right = 0, count
        while left < right:
            mid = (left + right) // 2
            value = rows(mid // 80)[mid % 80]
            if value > 0 or (include_zero and value == 0):
                left = mid + 1
            else:
                right = mid
        return left

    up, end = boundary(False), boundary(True)
    median = sum(rows(i // 80)[i % 80] for i in ((count - 1) // 2, count // 2)) / 2
    if not 0 <= up <= end <= count:
        raise ValueError("分页漂移")
    return dict(up=up, flat=end - up, down=count - end, median=median)


def breadth(_):
    count = int(json.loads(read(sina + "getHQNodeStockCount?node=hs_a")))
    if not 1000 < count < 15000:
        raise ValueError("数量异常")

    def page(i):
        return json.loads(
            read(
                sina
                + "getHQNodeData?page="
                + str(i)
                + "&num=80&sort=changepercent&asc=0&node=hs_a&symbol=&_s_r_a=page",
                "gb18030",
            )
        )

    return breadth_from_ranks(count, page)


def limit_group(kind, day):
    sort = "fund:asc" if kind == "DT" else "fbt:asc"
    url = (
        base + f"getTopic{kind}Pool?ut={token}&dpt=wz.ztzt&pageindex=0"
        f"&pagesize=1000&sort={sort}&date={day.replace('-', '')}"
    )
    data = json.loads(read(url))["data"]
    if str(data["qdate"]) != day.replace("-", "") or len(data["pool"]) != int(
        data["tc"]
    ):
        raise ValueError("交易日或样本量不符")
    return [
        dict(
            symbol=stock(x["c"]),
            name=x["n"],
            sector=x.get("hybk") or "未分类",
            pct=number(x["zdp"]),
            streak=int(x.get("lbc", 0)),
            breaks=int(x.get("zbc", 0)),
        )
        for x in data["pool"]
    ]


def limits(_):
    day = snapshot("sh000001")["time"][:10]
    jobs = {k: pool.submit(optional, limit_group, k, day) for k in ("ZT", "DT", "ZB")}
    groups = {k: f.result() for k, f in jobs.items()}
    if all(v is None for v in groups.values()):
        raise ValueError("涨停池不可用")
    return dict(day=day, **groups)


def moves(_):
    kinds = ",".join(map(str, events))
    url = (
        base
        + f"getAllStockChanges?type={kinds}&pageindex=0&pagesize=200&ut={token}&dpt=wzchanges"
    )
    data = json.loads(read(url))["data"]
    rows = []
    for x in data["allstock"]:
        kind = int(x["t"])
        if kind not in events:
            continue
        rows.append(
            dict(
                time=clock(x["tm"]),
                name=x["n"],
                symbol=stock(x["c"]),
                label=events[kind],
                up=kind in (8201, 8202, 8193, 4, 32, 8213),
            )
        )
    return dict(rows=rows, total=int(data["tc"]))


def session(stamp):
    minute = stamp[11:16]
    if "09:30" <= minute <= "11:30":
        return stamp[:10], "am"
    if "13:00" <= minute <= "15:00":
        return stamp[:10], "pm"
    return None


def rotation(rows, history, now):
    rows = sorted(rows, key=lambda r: -r["pct"])
    current = session(now)
    # One snapshot per visible refresh. Do not bridge lunch or overnight for intraday deltas.
    recent = [x for x in history if current and session(x["time"]) == current]
    for minutes in (5, 30):
        candidates = [
            x
            for x in recent
            if minutes * 60
            <= (
                datetime.fromisoformat(now) - datetime.fromisoformat(x["time"])
            ).total_seconds()
            <= (minutes + 2) * 60
        ]
        old = candidates[-1]["values"] if candidates else {}
        for i, row in enumerate(rows, 1):
            prev = old.get(row["code"])
            row["rank" + str(minutes)] = prev[0] - i if prev else None
            row["delta" + str(minutes)] = row["pct"] - prev[1] if prev else None
    snapshot = dict(
        time=now, values={r["code"]: [i, r["pct"]] for i, r in enumerate(rows, 1)}
    )
    if current:
        history = [x for x in recent if x["time"][:16] != now[:16]]
        history = history[-34:] + [snapshot]
    return dict(rows=rows, history=history)


def sectors(prev):
    data = read("https://money.finance.sina.com.cn/q/view/newSinaHy.php", "gb18030")
    items = json.loads(data[data.index("{") : data.rindex("}") + 1])
    rows = []
    for value in items.values():
        x = value.split(",")
        if not re.fullmatch("(sh|sz|bj)[0-9]{6}", x[8]):
            continue
        rows.append(
            dict(
                code=x[0],
                name=x[1],
                members=int(x[2]),
                pct=number(x[5]),
                amount=number(x[7]) / 1e8,
                symbol=x[8],
                leader=x[-1],
                leadPct=number(x[9]),
            )
        )
    if not rows:
        raise ValueError("无板块数据")
    return rotation(rows, (prev or {}).get("history", []), timestamp())


def sse(day):
    saved = persist("sse", day)
    if saved:
        return saved["shares"]
    params = {
        "isPagination": "true",
        "pageHelp.pageSize": 10000,
        "pageHelp.pageNo": 1,
        "pageHelp.beginPage": 1,
        "pageHelp.cacheSize": 1,
        "pageHelp.endPage": 1,
        "sqlId": "COMMON_SSE_ZQPZ_ETFZL_XXPL_ETFGM_SEARCH_L",
        "STAT_DATE": day,
    }
    req = Request(
        "https://query.sse.com.cn/commonQuery.do?" + urlencode(params),
        headers={"Referer": "https://www.sse.com.cn/", "User-Agent": "Mozilla/5.0"},
    )
    with urlopen(req, timeout=5) as response:
        rows = json.load(response)["result"]
    result = {
        r["SEC_CODE"]: number(r["TOT_VOL"]) / 10000
        for r in rows
        if r["STAT_DATE"] == day and r["SEC_CODE"] in reports
    }
    if len(result) == 8 and day < timestamp()[:10]:
        persist("sse", day, dict(time=day, shares=result))
    return result


def nav(code, day):
    url = (
        "https://api.fund.eastmoney.com/f10/lsjz?fundCode="
        + code
        + "&pageIndex=1&pageSize=10"
    )
    req = Request(
        url,
        headers={"Referer": "https://fund.eastmoney.com/", "User-Agent": "Mozilla/5.0"},
    )
    with urlopen(req, timeout=4) as response:
        rows = json.load(response)["Data"]["LSJZList"]
    return next((number(x["DWJZ"]) for x in rows if x["FSRQ"] == day), None)


def share_change(current, prior, unit):
    if current is None or prior is None:
        return None, None
    delta = round(current - prior, 8)
    return delta, delta * unit if unit and unit > 0 else None


def etf(_):
    days = trading_days()
    closed = [d for d in days if d < timestamp()[:10] or timestamp()[11:16] >= "16:00"]
    history = {day: pool.submit(optional, sse, day) for day in closed[-3:]}
    records = {d: f.result() for d, f in history.items()}
    day = next((d for d in reversed(records) if records[d]), None)
    if not day:
        raise ValueError("无已公布份额")
    if days.index(day) == 0:
        raise ValueError("缺少前一交易日")
    before = days[days.index(day) - 1]
    jobs = {code: pool.submit(optional, nav, code, day) for code in records[day]}
    rows = {}
    for code, task in jobs.items():
        unit = task.result()
        current = records[day][code]
        prior = (records.get(before) or {}).get(code)
        delta, flow = share_change(current, prior, unit)
        rows[code] = dict(shares=current, change=delta, nav=unit, flow=flow)
    return dict(day=day, before=before, rows=rows)


def surge(bars):
    # Compare two adjacent five-minute sums only in a continuous session.
    if not bars:
        return None
    by_time = {r[0]: r[5] for r in bars}
    last = bars[-1][0]
    current = session(last)
    if not current:
        return None
    times = sorted(t for t in by_time if session(t) == current)[-10:]
    if (
        len(times) < 10
        or (
            datetime.fromisoformat(last) - datetime.fromisoformat(times[0])
        ).total_seconds()
        != 540
    ):
        return None
    prior = sum(by_time[t] for t in times[:5])
    if not prior:
        return None
    return dict(time=last, ratio=sum(by_time[t] for t in times[5:]) / prior)


@api.get("/volume/etf")
def etf_volume():
    return cached("volume", lambda _: volume_data(), 55)


def etf_spot(_):
    symbols = [("sz" if c.startswith("15") else "sh") + c for c in reports]
    data = read("https://qt.gtimg.cn/q=" + ",".join(symbols), "gb18030")
    rows = {}
    for line in data.splitlines():
        fields = line.split("~")
        if (
            len(fields) < 79
            or fields[2] not in reports
            or not line.startswith(
                "v_" + ("sz" if fields[2].startswith("15") else "sh") + fields[2] + "="
            )
        ):
            continue
        try:
            price = number(fields[3])
            shares = optional(number, fields[72])
            iopv = optional(number, fields[78])
            stamp = datetime.strptime(fields[30], "%Y%m%d%H%M%S").isoformat(" ")
            if price > 0:
                rows[fields[2]] = dict(
                    time=stamp,
                    shares=shares / 1e8 if shares and shares > 0 else None,
                    premium=100 * (price / iopv - 1) if iopv and iopv > 0 else None,
                )
        except FEED_ERRORS:
            continue
    if not rows:
        raise ValueError("无 ETF 快照")
    return dict(rows=rows)


def volume_data():
    def one(code):
        return surge(
            minute_bars(("sz" if code.startswith("15") else "sh") + code, "m1")
        )

    tasks = {k: pool.submit(optional, one, k) for k in reports}
    rows = {k: t.result() for k, t in tasks.items()}

    return dict(rows=rows)


def cached(kind, fn, ttl):
    with locks[kind]:
        previous = persist("pulse", kind)
        now = timestamp()
        if (
            previous
            and 0
            <= (
                datetime.fromisoformat(now) - datetime.fromisoformat(previous["time"])
            ).total_seconds()
            < ttl
        ):
            result = previous
        else:
            try:
                result = dict(fn(previous), time=timestamp(), cached=False)
                persist("pulse", kind, result)
            except FEED_ERRORS as exc:
                if not previous:
                    raise HTTPException(503, "数据源暂不可用，请稍后刷新") from exc
                result = dict(previous, cached=True)
    return {k: v for k, v in result.items() if k != "history"}


@api.get("/{kind}")
def pulse(kind: str):
    endpoints = {
        "spot": (etf_spot, 25),
        "breadth": (breadth, 90),
        "limits": (limits, 45),
        "moves": (moves, 25),
        "sectors": (sectors, 50),
        "etf": (etf, 1800),
    }
    if kind not in endpoints:
        raise HTTPException(404, "无此数据集")
    return cached(kind, *endpoints[kind])
