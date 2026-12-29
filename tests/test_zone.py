"""Days, months and streaks of the recap by the reader's clock."""

from datetime import datetime, timezone
import unittest

from dist.engine.reports import build_report
from dist.engine.wrapped import _clock, wrapped


def game(i, *when):
    start = int(datetime(*when, tzinfo=timezone.utc).timestamp() * 1000)
    return {"id": f"game{i:04d}", "rated": True, "variant": "standard", "speed": "blitz", "createdAt": start,
            "lastMoveAt": start + 60_000, "status": "resign", "winner": "white", "moves": "e4 e5",
            "players": {"white": {"user": {"id": "alpha", "name": "Alpha"}, "rating": 1500},
                        "black": {"user": {"id": "beta", "name": "Beta"}, "rating": 1500}}}


# 21:30 UTC on 31 October is already 1 November in Tashkent.
GAMES = [game(1, 2026, 10, 31, 21, 30), game(2, 2026, 11, 1, 10, 0)]
TASHKENT = [[0, 300]]


class ZoneTest(unittest.TestCase):
    def test_months_and_days_follow_the_clock(self):
        utc, local = wrapped(GAMES, "Alpha"), wrapped(GAMES, "Alpha", zone=TASHKENT)
        days = lambda report: next(a["value"] for a in report["achievements"] if a["key"] == "activeDays")
        self.assertEqual((utc["months"], days(utc)), (["2026-10", "2026-11"], 2))
        self.assertEqual((local["months"], days(local)), (["2026-11"], 1))
        self.assertEqual(wrapped(GAMES, "Alpha", "2026-11", zone=TASHKENT)["n"], 2)
        self.assertEqual(wrapped(GAMES, "Alpha", "2026-11")["n"], 1)

    def test_a_change_of_the_clock_and_bad_values(self):
        shift = _clock([[0, 60], [1000, 120]])
        self.assertEqual([shift(ms) for ms in (999, 1000)], [999 + 3_600_000, 1000 + 7_200_000])
        for bad in (None, [], "UTC", [[0, 9999]], [[0]], [["0", 60]], [[0, 60, 1]]):
            self.assertEqual(_clock(bad)(5), 5, bad)

    def test_the_dispatcher_passes_the_clock(self):
        report = build_report("wrapped", GAMES, "Alpha", {"period": "all", "zone": TASHKENT})
        self.assertEqual(report["months"], ["2026-11"])


if __name__ == "__main__":
    unittest.main()
