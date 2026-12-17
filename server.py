"""Loopback-only market gateway. No positions or credentials reach this server."""
import json
import re
from datetime import datetime
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles

app = FastAPI(title="A-Stock Insight")
CN = ZoneInfo("Asia/Shanghai")


def read(url, charset="utf-8"):
    req = Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urlopen(req, timeout=8) as response:
        return response.read().decode(charset)


def normalize(symbol, data):
    q = data["qt"][symbol]
    if q[2] != symbol[2:]:
        raise ValueError("代码不一致")
    date = datetime.strptime(q[30], "%Y%m%d%H%M%S")
    bars = []
    for row in data.get("qfqday") or data["day"]:
        day = datetime.strptime(row[0], "%Y-%m-%d").date().isoformat()
        o, c, h, low, vol = map(float, row[1:6])
        if not (0 < low <= min(o, c) <= max(o, c) <= h and vol >= 0):
            raise ValueError("无效日线")
        if bars and day <= bars[-1][0]:
            raise ValueError("日期异常")
        bars.append([day, o, c, low, h, vol])
    price, prev = map(float, q[3:5])
    if not (price > 0 and prev > 0):
        raise ValueError("无交易价格")
    last = bars[-1]
    matches = (last[0] == date.date().isoformat()
               and all(abs(last[i] - float(q[j])) < 0.0001
                       for i, j in [(1, 5), (2, 3), (3, 34), (4, 33)])
               and abs(last[5] - float(q[6])) <= 1)
    return dict(symbol=symbol, name=q[1], price=price, prev=prev,
                time=date.isoformat(" "), bars=bars, matches=matches,
                amount=float(q[37] or 0) / 10000,
                adjusted="qfqday" in data, today=datetime.now(CN).date() == date.date())


@app.get("/api/quote/{symbol}")
def quote(symbol: str):
    if not re.fullmatch(r"(sh|sz|bj)[0-9]{6}", symbol):
        raise HTTPException(400, "证券代码格式错误")
    # ETF adjusted data can lose the third decimal place.
    mode = "" if symbol.startswith(("sh5", "sz15", "sz16")) else "qfq"
    url = "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param="
    try:
        payload = json.loads(read(f"{url}{symbol},day,,,360,{mode}"))
        if symbol not in (payload.get("data") or {}):
            raise HTTPException(404, "未找到该证券，请核对代码或交易所")
        return normalize(symbol, payload["data"][symbol])
    except HTTPException:
        raise
    except (OSError, ValueError, KeyError, TypeError, IndexError) as exc:
        raise HTTPException(502, "行情不可用或字段异常，请稍后刷新") from exc


@app.get("/api/radar/{kind}")
def radar(kind: str):
    if kind not in ("sector", "up", "down"):
        raise HTTPException(400, "未知榜单")
    base = "https://money.finance.sina.com.cn/"
    try:
        if kind == "sector":
            raw = read(base + "q/view/newSinaHy.php", "gb18030")
            sectors = json.loads(raw[raw.index("{"):raw.rindex("}")+1])
            rows = []
            for item in sectors.values():
                parts = item.split(",")
                rows.append(dict(name=parts[1], pct=float(parts[5]),
                                 amount=float(parts[7])/1e8, symbol=parts[8],
                                 leader=parts[-1]))
            rows.sort(key=lambda r: abs(r["pct"]), reverse=True)
        else:
            url = base + "quotes_service/api/json_v2.php/Market_Center.getHQNodeData"
            items = json.loads(read(url + "?page=1&num=20&sort=changepercent"
                                    f"&asc={int(kind=='down')}&node=hs_a&symbol=&_s_r_a=page", "gb18030"))
            rows = [dict(name=r["name"], symbol=r["symbol"], pct=float(r["changepercent"]),
                         amount=float(r["amount"])/1e8, leader=r["ticktime"]) for r in items]
        return dict(rows=rows, fetched=datetime.now(CN).strftime("%Y-%m-%d %H:%M:%S"))
    except (OSError, ValueError, KeyError, TypeError, IndexError) as exc:
        raise HTTPException(502, "异动榜暂不可用") from exc


app.mount("/", StaticFiles(directory="dist", html=True, check_dir=False), name="ui")
