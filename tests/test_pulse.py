import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from fastapi import HTTPException
import pulse


class MarketTests(unittest.TestCase):
    def test_sorted_ranks(self):
        values = [1] * 83 + [0] * 5 + [-1] * 83

        def page(i):
            return [{"changepercent": v} for v in values[(i - 1) * 80 : i * 80]]

        self.assertEqual(
            pulse.breadth_from_ranks(len(values), page),
            dict(up=83, flat=5, down=83, median=0),
        )
        self.assertEqual(
            pulse.breadth_from_ranks(
                2, lambda _: [{"changepercent": 2}, {"changepercent": 1}]
            )["median"],
            1.5,
        )
        with self.assertRaises(ValueError):
            pulse.breadth_from_ranks(3, lambda _: [])

    def test_no_gainers(self):
        self.assertEqual(
            pulse.breadth_from_ranks(80, lambda _: [{"changepercent": -1}] * 80)["up"],
            0,
        )

    def test_wrong_date_rejected(self):
        with patch(
            "pulse.read", return_value='{"data":{"qdate":20261020,"pool":[],"tc":0}}'
        ):
            with self.assertRaises(ValueError):
                pulse.limit_group("ZT", "2026-10-19")
            self.assertEqual(pulse.limit_group("ZT", "2026-10-20"), [])

    def test_sector_ranking(self):
        rows = [dict(code="a", pct=1), dict(code="b", pct=2)]
        past = [dict(time="2026-12-18 10:00:00", values={"a": [1, 1.5], "b": [2, 1.2]})]
        result = pulse.rotation(rows, past, "2026-12-18 10:05:02")
        self.assertEqual(result["rows"][0]["rank5"], 1)
        self.assertAlmostEqual(rows[1]["delta5"], 0.8)
        self.assertIsNone(rows[1]["rank30"])
        self.assertIsNone(
            pulse.rotation(rows, past, "2026-12-18 10:08:01")["rows"][0]["rank5"]
        )

    def test_rotation_skips_lunch_and_overnight(self):
        for stamp in ("2026-12-18 12:56:00", "2026-12-17 13:00:00"):
            past = pulse.rotation([dict(code="a", pct=1)], [], stamp)
            result = pulse.rotation(
                [dict(code="a", pct=2)], past["history"], "2026-12-18 13:01:00"
            )
            self.assertIsNone(result["rows"][0]["rank5"])
            self.assertEqual(len(result["history"]), 1)

    def test_volume_gap(self):
        bars = [
            ["2026-12-18 10:%02d" % i, 1, 1, 1, 1, 20 if i >= 5 else 10]
            for i in range(10)
        ]
        self.assertEqual(pulse.surge(bars)["ratio"], 2)
        self.assertIsNone(pulse.surge([]))
        self.assertIsNone(
            pulse.surge([[b[0].replace(" 10:", " 12:"), *b[1:]] for b in bars])
        )
        bars[-1][0] = "2026-12-18 13:01"
        self.assertIsNone(pulse.surge(bars))
        self.assertIsNone(pulse.surge(bars[:-2]))

    def test_share_change(self):
        self.assertEqual(pulse.share_change(5, 6, 4.0), (-1, -4))
        self.assertEqual(pulse.share_change(5, None, 4), (None, None))
        self.assertEqual(pulse.share_change(5, 6, None), (-1, None))
        self.assertEqual(pulse.share_change(5, 5, 4), (0, 0))

    def test_cache_failure_is_explicit(self):
        def fail(_):
            raise OSError()

        with tempfile.TemporaryDirectory() as tmp, patch("feeds.DB", Path(tmp) / "db"):
            with self.assertRaises(HTTPException):
                pulse.cached("moves", fail, 0)
            fresh = pulse.cached("moves", lambda _: dict(rows=[1]), 0)
            old = pulse.cached("moves", fail, 0)
            self.assertFalse(fresh["cached"])
            self.assertTrue(old["cached"])
            self.assertEqual(old["time"], fresh["time"])

    def test_disclosures(self):
        self.assertEqual(len(pulse.reports), 10)
        for records in pulse.reports.values():
            self.assertEqual(len(records), 3)
            for r in records:
                self.assertTrue(r["url"].startswith("https://pdf.dfcfw.com/pdf/"))
                self.assertGreater(r["published"], r["period"])
                if r["holders"]:
                    self.assertLessEqual(sum(h["pct"] for h in r["holders"]), 100)
        self.assertIsNone(pulse.reports["510300"][-1]["holders"])
        self.assertEqual(pulse.reports["588000"][0]["holders"], [])

    def test_market_mapping(self):
        self.assertEqual(pulse.stock("920001"), "bj920001")
        self.assertEqual(pulse.clock(92500), "09:25:00")
        with self.assertRaises(ValueError):
            pulse.stock("1234567")

    def test_etf_fields_and_zero_iopv(self):
        row = [""] * 82
        row[0] = 'v_sh510300="1'
        row[2], row[3], row[30] = "510300", "4.04", "20261218113000"
        row[72], row[78] = "222000000", "4.00"
        with patch("pulse.read", return_value="~".join(row)):
            r = pulse.etf_spot(None)["rows"]["510300"]
            self.assertAlmostEqual(r["shares"], 2.22)
            self.assertAlmostEqual(r["premium"], 1)
        row[78] = "0"
        with patch("pulse.read", return_value="~".join(row)):
            self.assertIsNone(pulse.etf_spot(None)["rows"]["510300"]["premium"])
