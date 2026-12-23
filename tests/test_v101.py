"""Regression tests for the 1.0.1 corrections."""

import unittest

from dist.engine import forecast
from dist.engine.dna import MIN_GAMES, _consistency, _progression
from dist.engine.schema import select_games
from tests.test_v1_analytics import USER, game


class ForecastChoiceTests(unittest.TestCase):
    def test_predict_follows_the_model_marked_as_used(self):
        basic = [[0.0] * 7 for _ in range(3)]
        full = [[0.0] * 7 for _ in range(3)]
        basic[0][0], full[2][0] = 2.0, 2.0
        model = {"trained": True, "coefficients": full, "baselineCoefficients": basic, "used": "baseline"}
        options = {"rating": 1500, "opponentRating": 1500, "color": "white"}
        self.assertGreater(forecast.predict(model, options)["win"], 0.5)
        model["used"] = "extended"
        self.assertGreater(forecast.predict(model, options)["loss"], 0.5)


class TrendTests(unittest.TestCase):
    def test_per_100_needs_enough_games(self):
        for count, shown in ((MIN_GAMES - 1, False), (MIN_GAMES, True)):
            games = select_games([game(i, "win") for i in range(count)], USER)
            self.assertEqual(_progression(games)[0]["per100"] is not None, shown)


class ConsistencyVerdictTests(unittest.TestCase):
    def test_verdict_matches_the_shown_interval(self):
        # Winning blocks of growing size sweep the ratio across the threshold.
        verdicts = set()
        for extra in range(11):
            raw = [game(i, "win" if i % 20 < 10 + (extra if (i // 20) % 2 else -extra) else "loss")
                   for i in range(100)]
            result = _consistency(select_games(raw, USER))[0]
            verdicts.add(result["verdict"])
            self.assertEqual(result["verdict"] == "more", result["low"] > 1, result)
        self.assertEqual(verdicts, {"more", "chance"})


if __name__ == "__main__":
    unittest.main()
