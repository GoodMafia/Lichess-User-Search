"""Chess DNA: formulas by hand, groups, sample sizes, archetypes and insights."""

import json
from math import exp, log
import unittest

from dist.engine.dna import _archetype, _chi2, _diversity, _insights, chess_dna, scale
from dist.engine.schema import select_games
from dist.engine.version import engine_id
from tests.synthetic import make_games
from tests.test_v1_analytics import USER, game

STYLE = ["aggression", "tactical", "diversity", "longGames", "endgameReach"]
PERFORMANCE = ["winRate", "endgame", "progression", "consistency"]
QUIET = "e4 e5 Nf3 Nc6 Bc4 Bc5 d3 d6"


def by_key(report):
    return {m["key"]: m for m in report["metrics"]}


def walk(value):
    if isinstance(value, dict):
        value = list(value.values())
    if isinstance(value, list):
        for item in value:
            yield from walk(item)
    else:
        yield value


class FormulaTests(unittest.TestCase):
    def test_style_values_by_hand(self):
        # White's 4 moves: exd5 (capture), Bb5+ (check), 2 quiet. 2/4 captures or checks, 1/4 checks.
        report = chess_dna([game(i, moves="e4 d5 exd5 Nf6 Bb5+ c6 Nf3 g6") for i in range(40)], USER)
        metrics = by_key(report)
        self.assertEqual([p["raw"] for p in metrics["aggression"]["parts"]], [0.5, 0.25, 0.0])
        self.assertEqual(metrics["aggression"]["value"], round((100 + 100 + 0) / 3, 1))
        self.assertEqual(metrics["tactical"]["parts"][0]["raw"], 0.25)      # 2 of 8 plies
        self.assertEqual(metrics["tactical"]["value"], round(scale(0.25, 0.18, 0.34), 1))
        self.assertEqual((metrics["longGames"]["value"], metrics["endgameReach"]["value"]), (0.0, 0.0))
        half = [game(i, moves=" ".join(["Nf3 Nf6 Ng1 Ng8"] * (21 if i % 2 else 2))) for i in range(40)]
        self.assertEqual(by_key(chess_dna(half, USER))["longGames"]["value"], 50.0)

    def test_mates_and_short_games_do_not_change_sharpness(self):
        plain = chess_dna([game(i, moves=QUIET) for i in range(40)], USER)
        mates = chess_dna([game(i, moves=QUIET, status="mate") for i in range(40)], USER)
        self.assertEqual(by_key(plain)["tactical"]["value"], by_key(mates)["tactical"]["value"])

    def test_one_opening_against_many_replies_is_not_diverse(self):
        # The same White moves every time; the opponents make every game look different.
        replies = ["e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6", "e4 e6 Nf3 d5 d4 Nf6 Nxe5 a6",
                   "e4 c6 Nf3 d5 d4 dxe4 Nxe4 Nf6", "e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Bc5"]
        names = ["Sicilian Defense", "French Defense", "Caro-Kann Defense", "Scotch Game"]
        raw = [game(i, moves=replies[i % 4], opening={"name": names[i % 4]}) for i in range(40)]
        self.assertEqual(_diversity(select_games(raw, USER)), (1, 40))
        self.assertEqual(by_key(chess_dna(raw, USER))["diversity"]["value"], 0.0)

    def test_diversity_counts_own_choices_with_correction(self):
        raw = [game(i, moves="e4" if i % 2 else "d4") for i in range(20)]
        self.assertAlmostEqual(_diversity(select_games(raw, USER))[0], 2)    # capped at moves seen
        raw = [game(i, moves="e4" if i < 18 else "d4") for i in range(20)]
        entropy = -(0.9 * log(0.9) + 0.1 * log(0.1)) + 1 / 40
        self.assertAlmostEqual(_diversity(select_games(raw, USER))[0], exp(entropy))

    def test_diversity_needs_repeated_positions_and_moves(self):
        without = [game(i, moves="", opening={"name": "French Defense"}) for i in range(20)]
        self.assertEqual(_diversity(select_games(without, USER)), (None, 0))

    def test_win_rate_interval_and_rating_change(self):
        report = chess_dna([game(i, "win" if i % 2 else "loss") for i in range(100)], USER)
        metrics = by_key(report)
        self.assertEqual((metrics["winRate"]["value"], metrics["winRate"]["ci"]), (50.0, [40.4, 59.6]))
        self.assertEqual(metrics["progression"]["parts"][0]["raw"], 5)
        self.assertEqual(metrics["progression"]["value"], 51.2)

    def test_chi_square_quantiles(self):
        for df, expected in ((4, 9.49), (10, 18.31), (24, 36.42)):
            self.assertAlmostEqual(_chi2(df, 1.645), expected, delta=0.06)


class SampleTests(unittest.TestCase):
    def test_groups_and_minimum_samples(self):
        small = chess_dna([game(i) for i in range(29)], USER)
        self.assertEqual([m["key"] for m in small["metrics"]], STYLE + PERFORMANCE)
        # Opening Diversity alone needs only 15 games of one color.
        self.assertEqual({m["value"] for m in small["metrics"] if m["key"] != "diversity"}, {None})
        self.assertIsNone(small["archetype"])
        for metric in small["metrics"]:
            self.assertEqual(metric["group"], "style" if metric["key"] in STYLE else "performance")

    def test_empty_and_missing_fields(self):
        self.assertEqual(chess_dna([], USER), {"n": 0, "enough": False, "minGames": 30})
        bare = [{"id": f"b{i:07d}", "createdAt": 1_700_000_000_000 + i, "status": "resign", "winner": "white",
                 "players": {"white": {"user": {"name": USER}}, "black": {}}} for i in range(120)]
        report = chess_dna(bare, USER)
        self.assertEqual((report["n"], report["archetype"], report["testable"], report["strengths"]),
                         (120, None, 0, []))
        self.assertIsNone(by_key(report)["endgame"]["value"])
        self.assertNotIn("NaN", json.dumps(report))

    def test_values_are_bounded_and_repeatable(self):
        for seed in range(5):
            raw = make_games(USER, 400, seed=seed)
            report = chess_dna(raw, USER)
            self.assertEqual(report, chess_dna(raw[::-1], USER))
            for metric in report["metrics"]:
                if metric["value"] is not None:
                    self.assertTrue(0 <= metric["value"] <= 100, metric)
                for part in metric["parts"]:
                    self.assertTrue(0 <= part["score"] <= 100, part)
            numbers = [v for v in walk(report) if isinstance(v, float)]
            self.assertTrue(all(v == v and abs(v) < 1e9 for v in numbers))


class ArchetypeTests(unittest.TestCase):
    base = {"aggression": 50, "tactical": 50, "longGames": 50, "endgameReach": 50, "diversity": 50}

    def pick(self, **changes):
        return _archetype({**self.base, **changes})

    def test_rules(self):
        self.assertEqual(self.pick(aggression=90, tactical=80)["key"], "tactician")
        self.assertEqual(self.pick(aggression=5, tactical=5, longGames=60)["key"], "strategist")
        self.assertEqual(self.pick(longGames=90, endgameReach=90)["key"], "marathon")
        self.assertEqual(self.pick(diversity=95)["key"], "explorer")

    def test_no_dominant_style_and_close_call(self):
        flat = self.pick()
        self.assertEqual((flat["key"], flat["reasons"]), ("balanced", []))
        close = self.pick(aggression=80, tactical=80, diversity=78)
        self.assertEqual((close["key"], close["closeCall"], close["runnerUp"]), ("tactician", True, "explorer"))
        self.assertEqual(close["reasons"][0], {"metric": "aggression", "value": 80, "inverted": False})

    def test_missing_moves_give_no_archetype(self):
        self.assertIsNone(self.pick(aggression=None, tactical=None))

    def test_results_never_change_the_archetype(self):
        raw = make_games(USER, 200, seed=2)
        flipped = json.loads(json.dumps(raw))
        for row in flipped:
            if "winner" in row:
                row["winner"] = "white" if row["winner"] == "black" else "black"
        a, b = chess_dna(raw, USER)["archetype"], chess_dna(flipped, USER)["archetype"]
        self.assertEqual(a["scores"], b["scores"])

    def test_stability_compares_two_halves(self):
        self.assertIsNone(chess_dna([game(i, moves=QUIET) for i in range(59)], USER)["archetype"]["stability"])
        stable = chess_dna([game(i, moves=QUIET) for i in range(60)], USER)["archetype"]
        self.assertTrue(stable["stability"]["same"])


class InsightTests(unittest.TestCase):
    def test_only_large_gaps_are_strengths(self):
        raw = [game(i, "win" if i % 10 < 8 else "loss", color="white") for i in range(100)]
        raw += [game(100 + i, "win" if i % 10 < 4 else "loss", color="black") for i in range(40)]
        report = chess_dna(raw, USER)
        self.assertEqual([x["subject"] for x in report["strengths"]], ["white"])
        item = report["strengths"][0]
        self.assertTrue(item["certain"] and 0 < item["low"] < item["delta"] < item["high"])
        self.assertEqual(item["n"], 100)
        self.assertEqual([x["subject"] for x in report["observations"]], ["black"])  # +4, but too uncertain
        self.assertEqual(report["testable"], 2)

    def test_uncertain_gap_is_only_an_observation(self):
        rows = select_games([game(i, "win" if i % 2 else "loss") for i in range(40)], USER)
        found = _insights({"white": rows, "black": []}, [], 0, 0)
        self.assertEqual((found["strengths"], [x["subject"] for x in found["observations"]]), ([], ["white"]))

    def test_every_conclusion_is_complete(self):
        for seed in range(6):
            report = chess_dna(make_games(USER, 300, seed=seed), USER)
            for item in report["strengths"] + report["weaknesses"] + report["observations"]:
                self.assertIn(item["subject"], ("white", "black", "endgame", "timeLosses"))
                self.assertNotIn(None, item.values())


class FindingLevelTests(unittest.TestCase):
    def test_levels_and_the_full_list_of_checks(self):
        raw = [game(i, "win" if i % 10 < 8 else "loss", color="white") for i in range(100)]
        raw += [game(100 + i, "win" if i % 10 < 4 else "loss", color="black") for i in range(40)]
        report = chess_dna(raw, USER)
        self.assertEqual([x["level"] for x in report["strengths"]], ["confirmed"])
        self.assertEqual([x["level"] for x in report["observations"]], ["preliminary"])
        self.assertEqual([x["subject"] for x in report["checks"]], ["white", "black"])
        self.assertEqual(report["weaknesses"], [])          # nothing is invented

    def test_a_small_gap_is_checked_but_not_reported(self):
        # 1500 vs 1600: results at the rating expectation give no finding at all.
        rows = select_games([game(i, "win" if i % 10 < 4 else "loss") for i in range(100)], USER)
        found = _insights({"white": rows, "black": []}, [], 0, 0)
        self.assertEqual((found["strengths"], found["weaknesses"], found["observations"]), ([], [], []))
        self.assertEqual((found["testable"], len(found["checks"])), (1, 1))
        self.assertFalse(found["checks"][0]["certain"])

    def test_time_losses_are_a_description(self):
        found = _insights({"white": [], "black": []}, [], 0.4, 50)
        self.assertEqual([(x["subject"], x["level"]) for x in found["observations"]],
                         [("timeLosses", "descriptive")])
        self.assertEqual(_insights({"white": [], "black": []}, [], 0.2, 50)["observations"], [])

    def test_traits_describe_style_with_samples(self):
        report = chess_dna(make_games(USER, 200, seed=1), USER)
        metrics = by_key(report)
        self.assertTrue(report["traits"])
        for trait in report["traits"]:
            self.assertEqual(trait["level"], "descriptive")
            self.assertEqual((trait["score"], trait["n"]),
                             (metrics[trait["key"]]["value"], metrics[trait["key"]]["n"]))
        self.assertEqual(chess_dna([game(i) for i in range(5)], USER)["traits"], [])


class VersionTests(unittest.TestCase):
    def test_engine_id_ignores_line_endings_but_not_code(self):
        import tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder, "a.py")
            path.write_bytes(b"x = 1\n")
            first = engine_id(Path(folder))
            path.write_bytes(b"x = 1\r\n")
            self.assertEqual(engine_id(Path(folder)), first)
            path.write_bytes(b"x = 2\n")
            self.assertNotEqual(engine_id(Path(folder)), first)


if __name__ == "__main__":
    unittest.main()
