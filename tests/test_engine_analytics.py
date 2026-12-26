import json
import math
import unittest

from dist.engine.analytics import analyze, benchmark_split, predict
from dist.engine.forecast import model_features, score_probabilities

START = 1_735_689_600_000
MINUTE = 60_000


def make_game(index, *, color="white", result="win", start=None, end=None, mode="blitz", **extra):
    start = START + index * 6 * MINUTE if start is None else start
    opposite = "black" if color == "white" else "white"
    game = {
        "id": f"{index:08d}", "createdAt": start, "lastMoveAt": start + MINUTE if end is None else end,
        "speed": mode, "perf": mode, "rated": True, "variant": "standard",
        "status": "draw" if result == "draw" else "resign",
        "players": {
            color: {"user": {"id": "mafia", "name": "Mafia"}, "rating": 1500 + index, "ratingDiff": 3},
            opposite: {"user": {"id": "rival", "name": "Rival"}, "rating": 1500},
        },
    }
    if result != "draw":
        game["winner"] = color if result == "win" else opposite
    game.update(extra)
    return game


class AnalyzeTests(unittest.TestCase):
    def test_ratings_scores_openings_and_wilson_boundaries(self):
        first = make_game(1, result="loss", opening={"name": "French Defense: Exchange", "eco": "C01"})
        first["status"] = "outoftime"
        second = make_game(2, result="draw", opening={"name": "French Defense: Advance", "eco": "C02"})
        third = make_game(3, color="black", opening={"name": "French Defense: Advance", "eco": "C02"})
        report = analyze([third, first, third, second], "mAfIa")
        self.assertEqual((report["total"], report["wins"], report["draws"], report["losses"]), (3, 1, 1, 1))
        self.assertEqual(report["score"], 0.5)
        self.assertAlmostEqual(report["timeoutRate"], 1 / 3)
        self.assertEqual([point["rating"] for point in report["history"]], [1504, 1505, 1506])
        self.assertEqual(sorted(point["result"] for point in report["history"]), ["draw", "loss", "win"])
        self.assertEqual((report["rating"], report["ratingChange"], report["peak"]), (1506, 5, 1506))
        self.assertEqual([point["id"] for point in report["recent"]], ["00000003", "00000002", "00000001"])
        white, black = report["openings"]
        self.assertEqual((white["name"], white["color"], white["ecos"]), ("French Defense", "white", ["C01", "C02"]))
        self.assertEqual((white["low"], black["high"]), (0, 1))
        self.assertAlmostEqual(white["delta"], white["winRate"] - white["expected"])
        self.assertEqual(report["breaks"][1]["n"], 1)
        self.assertEqual(report["streaks"][2]["n"], 1)
        self.assertEqual(report["streaks"][3]["n"], 1)

    def test_separates_wrong_users_variants_speeds_and_malformed_types(self):
        correct = make_game(1)
        mixed = [
            correct,
            make_game(2, mode="rapid"),
            make_game(3, variant="chess960"),
            make_game(4, status="aborted"),
            make_game(5, status=["mate"]),
            make_game(6, players={"white": [], "black": 7}),
            make_game(7, players={"white": {"user": {"id": "another"}}, "black": {}}),
            make_game(8, createdAt="yesterday"),
            make_game(9, perf=["blitz"]),
            ["not a game"],
        ]
        report = analyze(mixed, "mafia")
        self.assertEqual(report["total"], 1)
        self.assertEqual(report["rating"], 1504)

    def test_utc_sessions_do_not_use_game_duration_as_rest(self):
        first = make_game(1, start=START + 23 * 60 * MINUTE, end=START + (23 * 60 + 50) * MINUTE)
        second = make_game(2, start=START + 24 * 60 * MINUTE)
        third = make_game(3, start=START + (24 * 60 + 32) * MINUTE)
        report = analyze([second, third, first], "Mafia")
        self.assertEqual((report["hours"][23]["n"], report["hours"][0]["n"]), (1, 2))
        self.assertEqual([row["n"] for row in report["sessions"]], [2, 1, 0, 0])

    def test_sparse_fields_are_json_safe(self):
        raw = make_game(0, opening={"name": "Italian Game"}, players={"white": {"user": {"id": "mafia"}}, "black": {}})
        report = analyze([raw], "mafia")
        self.assertIsNone(report["rating"])
        self.assertIsNone(report["openings"][0]["expected"])
        self.assertIsNone(report["openings"][0]["delta"])
        self.assertIsNone(report["timeManagement"]["medianSecondsLeft"])
        self.assertIsNone(report["comebacks"]["rate"])
        json.dumps(report, allow_nan=False)
        empty = analyze([], "mafia")
        self.assertEqual(empty["total"], 0)
        self.assertIsNone(empty["winRate"])
        self.assertFalse(empty["model"]["trained"])
        self.assertEqual(empty["recent"], [])

    def test_clock_centiseconds_and_white_eval_orientation(self):
        moves = " ".join(["Nf3", "Nf6"] * 12)
        analysis = [{}] * 7 + [{"eval": 200}] + [{}] * 16
        clocks = [18000, 18000] * 11 + [12000, 1100, 0]
        black = make_game(1, color="black", result="draw", moves=moves, clocks=clocks, analysis=analysis,
                          clock={"initial": 180})
        white = make_game(2, color="white", moves=moves, clocks=clocks, analysis=analysis, clock={"initial": 180})
        report = analyze([white, black], "mafia")
        self.assertEqual(report["timeManagement"]["pressureRate"], 0.5)
        self.assertEqual(report["timeManagement"]["medianSecondsLeft"], 65.5)
        self.assertEqual((report["comebacks"]["evaluated"], report["comebacks"]["n"]), (2, 1))
        self.assertEqual(report["comebacks"]["draws"], 1)
        self.assertEqual(report["comebacks"]["rate"], 1)


class ForecastTests(unittest.TestCase):
    def test_fallback_respects_ratings_and_color(self):
        model = analyze([], "mafia")["model"]
        stronger = predict(model, {"rating": 1700, "opponentRating": 1500, "color": "black"})
        weaker = predict(model, {"rating": 1300, "opponentRating": 1500, "color": "black"})
        white = predict(model, {"rating": 1500, "opponentRating": 1500, "color": "white"})
        black = predict(model, {"rating": 1500, "opponentRating": 1500, "color": "black"})
        self.assertGreater(stronger["win"], weaker["win"])
        self.assertGreater(white["win"], black["win"])
        self.assertAlmostEqual(sum(white.values()), 1)

    def test_trains_three_outcome_model_on_past_only(self):
        games = [make_game(index, result=("win", "draw", "loss")[index % 3]) for index in range(100)]
        report = analyze(list(reversed(games)), "mafia")
        model = report["model"]
        self.assertTrue(model["trained"])
        self.assertEqual((model["trainN"], model["testN"]), (80, 20))
        for scores in (model["baseline"], model["extended"]):
            self.assertTrue(math.isfinite(scores["logLoss"]))
            self.assertGreaterEqual(scores["brier"], 0)
            self.assertLessEqual(scores["brier"], 2)
        transformed = analyze(games[:80] + [make_game(i, result="loss") for i in range(80, 100)], "mafia")
        self.assertEqual(model["coefficients"], transformed["model"]["coefficients"])
        self.assertNotEqual(model["extended"], transformed["model"]["extended"])
        self.assertAlmostEqual(sum(predict(model, {"streak": -2, "session": 3, "form": 0.2}).values()), 1)

    def test_excludes_outcomes_not_yet_available_at_split_or_prediction(self):
        games = [make_game(index, mode="correspondence", result="loss") for index in range(5)]
        games[0]["lastMoveAt"] = START + 100 * MINUTE
        split = benchmark_split(games, "Mafia")
        self.assertEqual((len(split.train), len(split.test), split.purged), (3, 1, 1))
        self.assertEqual(split.train[0][0]["streak"], 0)
        self.assertEqual(split.test[0][0]["streak"], -3)
        self.assertEqual(len(model_features(split.test[0][0])), 7)

    def test_log_loss_and_brier(self):
        scores = score_probabilities([0, 1], [[0.7, 0.2, 0.1], [0.25, 0.5, 0.25]])
        self.assertAlmostEqual(scores["logLoss"], -(math.log(0.7) + math.log(0.5)) / 2)
        self.assertAlmostEqual(scores["brier"], (0.14 + 0.375) / 2)


if __name__ == "__main__":
    unittest.main()
