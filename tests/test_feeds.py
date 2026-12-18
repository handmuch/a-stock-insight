import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

from feeds import persist, reconcile, validate
from server import quote, series, HTTPException


class Feeds(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        db = patch("feeds.DB", Path(temp.name) / "test.sqlite")
        db.start()
        self.addCleanup(db.stop)
        self.now = datetime(2026, 12, 17, 15, 30)
        self.q = dict(
            symbol="sh600000",
            time="2026-12-17 15:00:01",
            matches=True,
            price=10,
            prev=9,
            bars=[["2026-12-17", 9, 10, 8, 11, 50]],
            ohlc=[9, 10, 8, 11],
            volume=50,
        )

    def test_compare(self):
        for other in (
            dict(self.q, price=11),
            dict(self.q, prev=10),
            dict(self.q, time="2026-12-16 15:00:00"),
        ):
            self.assertFalse(reconcile(self.q, other, self.now)["matches"])
        self.assertTrue(reconcile(self.q, self.q, self.now)["matches"])
        self.assertFalse(
            reconcile(dict(self.q, time="2026-12-17 14:59:59"), None, self.now)[
                "matches"
            ]
        )

    def test_offline(self):
        persist("sh600000", "quote", self.q)
        persist("sh600000", "quote", dict(self.q, time="2026-12-16 15:00:00", price=8))
        with patch("server.attempt", return_value=None):
            data = quote("sh600000")
            self.assertTrue(data["cached"])
            self.assertFalse(data["today"])
            self.assertEqual(data["price"], 10)
            with self.assertRaises(HTTPException):
                quote("sh600001")

    def test_secondary(self):
        with patch("feeds.raw_days", return_value=[["2026-12-17", 9, 10, 8, 11, 50]]):
            q = reconcile(None, self.q, self.now)
            self.assertTrue(q["matches"])
            self.assertFalse(q["adjusted"])

    def test_minute_merge(self):
        bars = [[str(i), 9, 10, 8, 11, 50] for i in range(3)]
        with patch("server.minute_bars", side_effect=[bars[:2], bars[1:], OSError()]):
            series("sh600000", "m5")
            self.assertEqual(series("sh600000", "m5")["bars"], bars)
            self.assertTrue(series("sh600000", "m5")["cached"])
        with self.assertRaises(ValueError):
            validate(bars[::-1])

    def test_precision_and_halt(self):
        etf = dict(self.q, symbol="sh510300")
        self.assertFalse(reconcile(etf, dict(etf, price=10.001), self.now)["matches"])
        self.assertTrue(
            reconcile(self.q, dict(self.q, price=10.004), self.now)["matches"]
        )
        self.q["bars"][0][-1] = 0
        self.assertFalse(reconcile(self.q, None, self.now)["matches"])

    def test_quote_never_rewinds_to_a_previous_day(self):
        current = dict(self.q, time="2026-12-17 10:11:45")
        persist("sh600000", "quote", current)
        old = dict(
            self.q,
            time="2026-12-16 15:01:00",
            price=8,
            bars=[["2026-12-16", 9, 8, 8, 11, 30]],
        )
        with patch("server.primary", return_value=old), patch(
            "server.sina", side_effect=OSError()
        ), patch("server.datetime") as dt:
            dt.now.return_value = datetime(2026, 12, 17, 10, 12)
            data = quote("sh600000")
            self.assertEqual(data["time"], current["time"])
            self.assertTrue(data["cached"])
            self.assertNotIn("forecast", data)

    def test_stale_and_future_snapshots_cannot_look_live(self):
        for stamp in (
            "2026-12-16 15:00:00",
            "2026-12-18 15:00:00",
            "2026-12-17 17:00:00",
        ):
            self.assertFalse(
                reconcile(dict(self.q, time=stamp), None, self.now)["matches"]
            )

    def test_sina_volume_is_verified_in_lots(self):
        import feeds

        fields = ["0"] * 32
        fields[:6] = ["样本", "9", "9", "10", "11", "8"]
        fields[8] = "5000"
        fields[30:32] = ["2026-12-17", "15:05:00"]
        line = 'var hq_str_sh600000="' + ",".join(fields) + '";'
        with patch("feeds.read", return_value=line):
            q = feeds.sina("sh600000")
        self.assertEqual(q["volume"], 50)
        with patch("feeds.raw_days", return_value=self.q["bars"]):
            self.assertTrue(reconcile(None, q, self.now)["matches"])
            self.assertFalse(reconcile(None, dict(q, volume=500), self.now)["matches"])

    def test_truncated_network_response_triggers_fallback(self):
        import server
        from http.client import IncompleteRead

        with patch("server.read", side_effect=IncompleteRead(b"partial")):
            self.assertIsNone(server.attempt(server.primary, "sh600000"))

    def test_sina_equity_etf_and_index_volume_units(self):
        import feeds

        for code, raw in (
            ("sh000001", "50"),
            ("sh000688", "50"),
            ("sz399006", "5000"),
            ("sz159915", "5000"),
            ("sh510300", "5000"),
            ("sh600000", "5000"),
        ):
            parts = ["0"] * 32
            parts[:6] = ["样本", "9", "9", "10", "11", "8"]
            parts[8] = raw
            parts[30:] = ["2026-12-17", "15:05:00"]
            with patch(
                "feeds.read",
                return_value="var hq_str_" + code + '="' + ",".join(parts) + '";',
            ):
                self.assertEqual(feeds.sina(code)["volume"], 50)

    def test_same_day_rollback_uses_newer_quote_and_never_archives_old_result(self):
        current = dict(self.q, time="2026-12-17 15:10:00")
        persist("sh600000", "quote", current)
        with patch("server.primary", return_value=self.q), patch(
            "server.sina", side_effect=OSError()
        ), patch("server.datetime") as dt, patch("server.journal.sync") as sync:
            dt.now.return_value = self.now
            q = quote("sh600000")
            self.assertTrue(q["cached"])
            self.assertEqual(q["time"], current["time"])
            sync.assert_not_called()

    def test_fresh_secondary_replaces_stale_primary(self):
        with patch("feeds.raw_days", return_value=self.q["bars"]):
            older = dict(self.q, time="2026-12-16 15:00:00")
            q = reconcile(older, dict(self.q, source="新浪"), self.now)
            self.assertEqual(q["time"], self.q["time"])
            self.assertTrue(q["matches"])

    def test_bad_sina_volume_cannot_create_forecast(self):
        with patch("server.primary", side_effect=OSError()), patch(
            "server.sina", return_value=dict(self.q, volume=500, source="新浪")
        ), patch("server.datetime") as dt, patch(
            "feeds.raw_days", return_value=self.q["bars"]
        ), patch(
            "server.journal.sync"
        ) as sync:
            dt.now.return_value = self.now
            q = quote("sh600000")
            self.assertFalse(q["matches"])
            self.assertIsNone(persist("sh600000", "quote"))
            sync.assert_not_called()
