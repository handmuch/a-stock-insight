"""Loopback-only market gateway. No positions or credentials reach this server."""
import asyncio
from contextlib import asynccontextmanager, suppress
import logging
import sqlite3
import json
import re
from datetime import datetime
from concurrent.futures import ThreadPoolExecutor

import journal
from feeds import (CN, FEED_ERRORS, minute_bars, persist, raw_days, read,
                   reconcile, same_volume, sina, validate)

from pulse import api as pulse_api
from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles

log = logging.getLogger(__name__)


async def run_close_batch(codes):
    # Retry only failures after all the other symbols have had a chance.
    pending = list(dict.fromkeys([journal.MARKET, *codes]))
    for run in range(2):
        failed = []
        for symbol in pending:
            try:
                result = await asyncio.to_thread(quote, symbol)
                if isinstance(result, dict) and (
                    result.get("cached") or not result.get("matches") or result.get("journalError")
                ):
                    failed.append(symbol)
                    log.warning("Close not validated for %s: %s", symbol, result.get("check"))
            except Exception:
                # Cancellation is a BaseException and must still stop the task.
                log.exception("Close attempt %s failed for %s", run + 1, symbol)
                failed.append(symbol)
        if not failed:
            return
        pending = failed
    log.error("Close unavailable after retry: %s", pending)


async def close_monitor():
    last = None
    while True:
        try:
            slot = journal.due(datetime.now(CN), last)
            if slot:
                codes = await asyncio.to_thread(journal.tracked)
                if codes:
                    await run_close_batch(codes)
                last = slot
        except Exception:
            log.exception("Close monitor failed, will retry on next tick")
        await asyncio.sleep(30)


@asynccontextmanager
async def lifespan(app):
    task = asyncio.create_task(close_monitor())
    try:
        yield
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task


app = FastAPI(title="A-Stock Insight", lifespan=lifespan)
app.include_router(pulse_api)
workers = ThreadPoolExecutor(max_workers=8)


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
    last = validate(bars)[-1]
    matches = (last[0] == date.date().isoformat()
               and all(abs(last[i] - float(q[j])) < 0.0001
                       for i, j in [(1, 5), (2, 3), (3, 34), (4, 33)])
               and same_volume(last[5], float(q[6])))
    return dict(symbol=symbol, name=q[1], price=price, prev=prev, volume=float(q[6]),
                time=date.isoformat(" "), bars=bars, matches=matches,
                amount=float(q[37] or 0) / 10000,
                adjusted="qfqday" in data, today=datetime.now(CN).date() == date.date())


def primary(symbol):
    mode = "" if symbol.startswith(("sh5", "sz15", "sz16")) else "qfq"
    for host in ("ifzq.gtimg.cn", "web.ifzq.gtimg.cn"):
        try:
            url = f"https://{host}/appstock/app/fqkline/get?param="
            payload = json.loads(read(f"{url}{symbol},day,,,360,{mode}"))
            return normalize(symbol, payload["data"][symbol])
        except FEED_ERRORS:
            if host == "web.ifzq.gtimg.cn":
                raise


def attempt(fetch, symbol):
    try:
        return fetch(symbol)
    except FEED_ERRORS:
        return None


def check_symbol(symbol):
    if not re.fullmatch(r"(sh|sz|bj)[0-9]{6}", symbol):
        raise HTTPException(400, "证券代码格式错误")


def cached_quote(previous, reason):
    q = dict(previous, cached=True, today=False, check=reason)
    q.pop("forecast", None)
    return q


@app.get("/api/quote/{symbol}")
def quote(symbol: str):
    check_symbol(symbol)
    other = workers.submit(attempt, sina, symbol)
    main = attempt(primary, symbol)
    try:
        alternate = other.result()
        result = reconcile(main, alternate, datetime.now(CN))
    except FEED_ERRORS as exc:
        previous = persist(symbol, "quote")
        if previous:
            return cached_quote(previous, "离线缓存 · 刷新失败")
        raise HTTPException(502, "未取得行情，请检查证券代码或网络") from exc
    previous = (persist(symbol, "quote", result) if result["matches"]
                else persist(symbol, "quote"))
    if previous and previous["time"] > result["time"]:
        return cached_quote(previous, "上游时间回退 · 使用较新缓存")
    try:
        if result["matches"]:
            result["forecast"] = journal.sync(result, datetime.now(CN))
        else:
            journal.remember_history(result, datetime.now(CN))
    except (sqlite3.Error, *FEED_ERRORS):
        log.exception("Forecast unavailable for %s", symbol)
        result["journalError"] = True
    return result


@app.get("/api/journal/{symbol}")
def journal_report(symbol: str):
    check_symbol(symbol)
    return journal.report(symbol, datetime.now(CN))


@app.put("/api/journal/{symbol}/tracking")
def journal_tracking(symbol: str, enabled: bool):
    check_symbol(symbol)
    journal.track(symbol, enabled)
    return dict(tracking=journal.tracked())


@app.get("/api/series/{symbol}/{period}")
def series(symbol: str, period: str):
    check_symbol(symbol)
    if period not in ("raw", "m1", "m5", "m15", "m30", "m60"):
        raise HTTPException(400, "不支持该周期")
    previous = persist(symbol, period)
    try:
        raw = period == "raw"
        bars = raw_days(symbol) if raw else minute_bars(symbol, period)
        if previous and previous["time"] > bars[-1][0]:
            raise ValueError("上游回退")
        if not raw and previous:
            # Only extend a continuous window. Never bridge a missing interval.
            old = previous["bars"]
            if any(row[0] == bars[0][0] for row in old):
                bars = ([row for row in old if row[0] < bars[0][0]] + bars)[-10000:]
        result = dict(symbol=symbol, period=period, time=bars[-1][0], bars=bars,
                      source="新浪" if raw else "腾讯", cached=False)
        persist(symbol, period, result)
        return result
    except FEED_ERRORS as exc:
        if previous:
            return dict(previous, cached=True)
        raise HTTPException(502, "此周期行情不可用，请稍后重试") from exc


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
