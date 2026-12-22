"""Formulas on small sets whose answers can be worked out by hand."""

import json
import unittest

from dist.engine.analytics import analyze
from dist.engine.compare import compare
from dist.engine.dna import _consistency, chess_dna
from dist.engine.ingest import parse_export
from dist.engine.schema import select_games
from dist.engine.wrapped import wrapped
from tests.test_v1_analytics import USER, game


def known():
    """6 wins (2 as black), 1 draw, 3 losses; ratings 1500 -> +5 per game."""
    results = ["win"] * 4 + ["draw"] + ["loss"] * 3 + ["win"] * 2
    return [game(i, r, color="black" if i >= 8 else "white", opening={"name": "French Defense: Advance", "eco": "C02"})
            for i, r in enumerate(results)]


class OverviewTests(unittest.TestCase):
    def test_counts_rates_and_colors(self):
        report = analyze(known(), USER)
        self.assertEqual((report["total"], report["wins"], report["draws"], report["losses"]), (10, 6, 1, 3))
        self.assertAlmostEqual(report["winRate"], 0.6)
        self.assertAlmostEqual(report["score"], 0.65)
        self.assertEqual([(c["n"], c["winRate"]) for c in report["colors"]], [(8, 0.5), (2, 1.0)])
        self.assertEqual((report["rating"], report["ratingChange"], report["peak"]), (1505, 5, 1505))
        self.assertEqual([o["n"] for o in report["opponents"]], [0, 10, 0])

    def test_openings_and_unknown_opening(self):
        raw = known() + [game(20), game(21, opening={"name": "?", "eco": "?"})]
        report = analyze(raw, USER)
        self.assertEqual(report["openingsUnknown"], 2)
        self.assertEqual({(o["name"], o["color"], o["n"]) for o in report["openings"]},
                         {("French Defense", "white", 8), ("French Defense", "black", 2)})

    def test_reports_hold_codes_not_sentences(self):
        report = analyze(known(), USER)
        self.assertEqual([s["key"] for s in report["streaks"]], ["l3", "l2", "l1", "none", "w1", "w2", "w3"])
        self.assertEqual(report["style"]["key"], "notEnough")
        self.assertNotIn("label", json.dumps(report))


class ConsistencyTests(unittest.TestCase):
    def test_newest_games_are_never_dropped(self):
        raw = [game(i, "win" if i % 2 else "loss") for i in range(110)]
        base = _consistency(select_games(raw, USER))
        self.assertEqual(base[1], 100)
        self.assertEqual(base[0]["blocks"], 5)
        older = [game(i, "win") if i < 10 else g for i, g in enumerate(raw)]
        self.assertEqual(_consistency(select_games(older, USER)), base)
        newer = [game(i, "win") if i >= 90 else g for i, g in enumerate(raw)]
        self.assertGreater(_consistency(select_games(newer, USER))[0]["ratio"], base[0]["ratio"])

    def test_win_rate_metric_and_diversity(self):
        raw = [game(i, "win" if i < 30 else "loss", opening={"name": "French Defense"}) for i in range(40)]
        values = {m["key"]: m["value"] for m in chess_dna(raw, USER)["metrics"]}
        self.assertEqual((values["winRate"], values["diversity"]), (75.0, 0.0))


class WrappedAndCompareTests(unittest.TestCase):
    def test_achievements(self):
        report = wrapped(known(), USER)
        values = {a["key"]: a["value"] for a in report["achievements"]}
        self.assertEqual((values["activeDays"], values["dailyStreak"], values["busiestDay"]), (1, 1, 10))
        self.assertEqual((values["topWin"], values["upset"]), (1600, 100))
        self.assertEqual(report["winStreak"]["length"], 4)

    def test_compare_known_rates(self):
        other = [dict(g, players={c: (dict(p, user={"name": "Other"}) if p["user"]["name"] == USER else p)
                                  for c, p in g["players"].items()}) for g in known()[:4]]
        result = compare(known(), USER, other, "Other")
        self.assertEqual(result["sampleSize"], 4)
        self.assertEqual((result["a"]["record"]["n"], result["b"]["record"]["winRate"]), (4, 1.0))
        self.assertIsNone(result["a"]["consistency"])

    def test_import_reports_skipped_records(self):
        raw = known() + [game(30, status="started")]
        data = parse_export("\n".join(map(json.dumps, raw)), USER, keep_all=True)
        self.assertEqual((len(data["games"]), data["skipped"]), (10, 1))


if __name__ == "__main__":
    unittest.main()
