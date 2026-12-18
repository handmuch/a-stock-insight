import json
import unittest
from unittest.mock import patch
from server import normalize, primary, quote, HTTPException


class Gateway(unittest.TestCase):
    def setUp(self):
        fields = [""] * 38
        fields[1:7] = ["样本", "600000", "10", "9", "8", "200"]
        fields[30] = "20250304150000"
        fields[33:35] = ["11", "7"]
        fields[37] = "10000"
        self.row = ["2025-03-04", "8", "10", "11", "7", "200"]
        self.data = {"qt": {"sh600000": fields}, "day": [self.row]}

    def test_order_and_amount(self):
        q = normalize("sh600000", self.data)
        self.assertTrue(q["matches"])
        self.assertEqual(q["bars"][0][1:], [8, 10, 7, 11, 200])
        self.assertEqual(q["amount"], 1)

    def test_fallback_daily_host(self):
        reply = json.dumps({"data": {"sh600000": self.data}})
        with patch("server.read", side_effect=[OSError(), reply]) as read:
            self.assertTrue(primary("sh600000")["matches"])
            self.assertIn("web.ifzq.gtimg.cn", read.call_args.args[0])

    def test_mismatch(self):
        for i, bad in [(0, "2025-03-03"), (2, "9"), (5, "20")]:
            row = self.row.copy()
            row[i] = bad
            self.data["day"] = [row]
            self.assertFalse(normalize("sh600000", self.data)["matches"])

    def test_reject_bad_bar(self):
        self.row[4] = "12"
        with self.assertRaises(ValueError):
            normalize("sh600000", self.data)

    def test_reject_bad_code(self):
        with self.assertRaises(HTTPException):
            quote("sh123456?foo")
