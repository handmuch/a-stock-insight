import asyncio
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

import journal
import feeds
import server


def at(day, clock="15:05:00"):
    return datetime.fromisoformat(day + " " + clock).replace(tzinfo=feeds.CN)


def bars(n):
    dates = []
    day = datetime(2026, 11, 20)
    while len(dates) < n:
        if day.weekday() < 5:
            dates.append(str(day.date()))
        day += timedelta(days=1)
    return [[day, i + 10, i + 10, i + 9, i + 11, 100] for i, day in enumerate(dates)]


def sample(n, symbol="sz000001", clock="15:01:00"):
    b = bars(n)
    return dict(
        symbol=symbol,
        name="样本",
        time=b[-1][0] + " " + clock,
        source="测试",
        adjusted=True,
        matches=True,
        cached=False,
        bars=b,
        prev=b[-2][2],
    )


class Journal(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        mock = patch("feeds.DB", Path(tmp.name) / "test.sqlite")
        mock.start()
        self.addCleanup(mock.stop)
        self.first = sample(21)
        self.symbol = self.first["symbol"]
        self.friday = at("2026-12-18")
        self.monday = at("2026-12-21")

    def records(self):
        return journal.report(self.symbol, self.monday)["records"]

    def market(self, n):
        feeds.persist(journal.MARKET, "quote", sample(n, journal.MARKET))

    def test_frozen_once_per_day_under_concurrency(self):
        with ThreadPoolExecutor(4) as pool:
            list(pool.map(lambda _: journal.sync(self.first, self.friday), range(8)))
        p = self.records()[0]
        self.assertEqual(
            (p["high"], p["low"], p["close"], p["direction"]), (30, 9, 30, 1)
        )
        self.first["bars"][-1][2] = 29
        journal.sync(self.first, self.friday + timedelta(minutes=1))
        self.assertEqual(self.records(), [p])

    def test_reject_unavailable_and_intraday(self):
        for q in (
            dict(self.first, matches=False),
            dict(self.first, cached=True),
            sample(21, clock="14:59:59"),
            sample(21, clock="15:30:00"),
            sample(20),
        ):
            journal.sync(q, self.friday)
        journal.sync(self.first, self.monday)
        self.assertEqual(self.records(), [])
        self.assertIsNone(journal.plan(bars(20)))
        bad = bars(21)
        bad[-4][5] = 0
        self.assertIsNone(journal.plan(bad))

    def test_next_market_close_only_and_idempotence(self):
        self.market(22)
        journal.sync(self.first, self.friday)
        journal.sync(sample(22, clock="14:58:00"), at("2026-12-21", "14:58:01"))
        self.assertIsNone(self.records()[0]["outcome"])
        q = sample(22)
        q["bars"][-1][5] = 120
        journal.sync(q, self.monday)
        newest, old = self.records()
        self.assertIsNone(newest["outcome"])
        r = old["outcome"]
        self.assertEqual(
            (r["day"], r["zone"], r["hit"], r["ratio"]), ("2026-12-21", 1, True, 1.2)
        )
        q["bars"][-1][2] = 30
        journal.sync(q, self.monday)
        self.assertEqual(self.records(), [newest, old])

    def test_late_market_refresh_and_no_backfill(self):
        journal.sync(self.first, self.friday)
        q = sample(22)
        journal.sync(q, self.monday, save=False)
        self.assertIsNone(self.records()[0]["outcome"])
        feeds.persist(self.symbol, "quote", q)
        self.market(22)
        self.assertTrue(self.records()[0]["outcome"]["hit"])
        self.assertEqual(len(self.records()), 1)

    def test_no_skipping_over_suspension(self):
        self.market(23)
        journal.sync(self.first, self.friday)
        q = sample(23)
        q["bars"].pop(-2)
        journal.sync(q, at("2026-12-22"))
        self.assertIn("skipped", self.records()[-1]["outcome"])

    def test_price_basis_change_is_not_a_miss(self):
        self.market(22)
        journal.sync(self.first, self.friday)
        journal.sync(dict(sample(22), prev=25), self.monday)
        self.assertIn("skipped", self.records()[-1]["outcome"])

    def test_replay_uses_only_prior_rows(self):
        data = bars(23)
        following = dict(zip([b[0] for b in data], [b[0] for b in data[1:]]))
        p = journal.replay(data, following)[-1]
        data[-2][2] = 1
        p2 = journal.replay(data, following)[-1]
        self.assertTrue(p.pop("outcome")["hit"])
        self.assertFalse(p2.pop("outcome")["hit"])
        self.assertEqual(p, p2)
        self.assertFalse(journal.replay(data, {}))
        self.assertEqual(self.records(), [])

    def test_disputed_quote_history_is_replay_only(self):
        self.market(22)
        q = dict(sample(22), matches=False)
        journal.remember_history(q, self.monday)
        report = journal.report(self.symbol, self.monday)
        self.assertEqual(report["through"], "2026-12-18")
        self.assertEqual(report["records"], [])
        self.assertFalse(report["replay"])

    def test_neutral_flat_and_exact_boundary(self):
        p = journal.plan(bars(21))
        r = journal.grade(p, ["2026-12-21", 30, 30, 30, 30, 120])
        self.assertFalse(r["hit"])
        self.assertEqual(r["zone"], 0)
        self.assertIsNone(journal.grade(dict(p, direction=0), bars(22)[-1])["hit"])
        self.assertEqual(journal.plan(bars(21)[::-1])["direction"], -1)

    def test_tracking_and_schedule(self):
        self.assertEqual(
            server.journal_tracking(self.symbol, True)["tracking"], [self.symbol]
        )
        server.journal_tracking(self.symbol, True)
        self.assertEqual(journal.tracked(), [self.symbol])
        self.assertFalse(server.journal_tracking(self.symbol, False)["tracking"])
        with self.assertRaises(HTTPException):
            server.journal_tracking("bad", True)
        self.assertIsNone(journal.due(self.friday - timedelta(minutes=1), None))
        slot = journal.due(self.friday, None)
        self.assertIsNotNone(slot)
        self.assertIsNone(journal.due(self.friday, slot))
        self.assertIsNotNone(journal.due(self.friday + timedelta(minutes=30), slot))
        self.assertIsNone(journal.due(self.friday + timedelta(days=1), None))

    def test_monitor_checks_index_before_tracked_symbols(self):
        journal.track(self.symbol, True)
        with patch("server.quote") as quote, patch(
            "server.journal.due", return_value=1
        ), patch("server.asyncio.sleep", side_effect=asyncio.CancelledError):
            with self.assertRaises(asyncio.CancelledError):
                asyncio.run(server.close_monitor())
            self.assertEqual(
                [c.args[0] for c in quote.call_args_list], [journal.MARKET, self.symbol]
            )
