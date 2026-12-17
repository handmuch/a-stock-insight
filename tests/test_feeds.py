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
        self.q = dict(symbol="sh600000", time="2026-12-17 15:00:01", matches=True,
                      price=10, prev=9, bars=[["2026-12-17", 9, 10, 8, 11, 50]], ohlc=[9, 10, 8, 11])

    def test_compare(self):
        for other in (dict(self.q, price=11), dict(self.q, prev=10),
                      dict(self.q, time="2026-12-16 15:00:00")):
            self.assertFalse(reconcile(self.q, other, self.now)["matches"])
        self.assertTrue(reconcile(self.q, self.q, self.now)["matches"])
        self.assertFalse(reconcile(dict(self.q, time="2026-12-17 14:59:59"), None, self.now)["matches"])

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
        self.assertTrue(reconcile(self.q, dict(self.q, price=10.004), self.now)["matches"])
        self.q["bars"][0][-1] = 0
        self.assertFalse(reconcile(self.q, None, self.now)["matches"])
