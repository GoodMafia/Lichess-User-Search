"""Matchup Predictor: formulas checked by hand, missing data, series odds."""

from itertools import product
import unittest

from dist.engine.compare import compare
from dist.engine.matchup import (COLOR_CHOICES, FORMATS, MATCH_SPEEDS, color_estimate, draw_estimate,
                                 elo_expected, forecast, game_odds, matchup, player_rating, series_odds)
from dist.engine.schema import select_games
from tests.test_v1_analytics import USER, game as base_game

NOW = 1_800_000_000_000


def game(index, result="win", color="white", speed="blitz", rating=1500, opp=1500, user=USER):
    raw = base_game(index, result, color=color, mode=speed)
    other = "black" if color == "white" else "white"
    raw["players"] = {color: {"user": {"name": user}, "rating": rating},
                      other: {"user": {"name": "Rival"}, "rating": opp}}
    return raw


def rows(results, speed="blitz", color="white", rating=1500, opponent=1500, start=0):
    raw = [game(start + i, result, color, speed, rating, opponent) for i, result in enumerate(results)]
    return select_games(raw, USER, all_speeds=True)


def perfs(speed="blitz", rating=1500, games=100, **extra):
    return {speed: {"rating": rating, "games": games, **extra}}


class FormulaTests(unittest.TestCase):
    def test_elo_expected_score(self):
        self.assertEqual(elo_expected(1500, 1500), 0.5)
        self.assertAlmostEqual(elo_expected(1900, 1500), 10 / 11)
        self.assertAlmostEqual(elo_expected(1500, 1900), 1 / 11)
        self.assertAlmostEqual(elo_expected(1600, 1500), 0.6400649998, places=8)

    def test_one_game_odds(self):
        expected, odds = game_odds(0.5, 1, draw_rate=0.1)
        self.assertEqual(expected, 0.5)
        self.assertEqual([round(x, 4) for x in odds], [0.45, 0.1, 0.45])
        # E = 10/11, D = 0.1 * 4 * E * (1 - E)
        expected, (win, draw, loss) = game_odds(10 / 11, 1, draw_rate=0.1)
        self.assertAlmostEqual(draw, 0.4 * 10 / 121)
        self.assertAlmostEqual(win + draw / 2, expected)
        self.assertAlmostEqual(win + draw + loss, 1)
        self.assertEqual(game_odds(0.5, 1)[1], None)

    def test_probabilities_stay_valid_at_the_extremes(self):
        for gap, color, shift, rate in product((-2000, -400, 0, 400, 2000), (1, -1), (-0.1, 0, 0.1),
                                               (0, 0.3, 0.9)):
            expected, odds = game_odds(elo_expected(1500 + gap, 1500), color, shift, rate)
            self.assertTrue(0 < expected < 1)
            self.assertTrue(all(x >= 0 for x in odds), (gap, color, shift, rate, odds))
            self.assertAlmostEqual(sum(odds), 1)

    def test_three_game_match_by_hand(self):
        # No draws, p = 0.6: the match is won with 0.6^3 + 3 * 0.6^2 * 0.4 = 0.648.
        odds = series_odds([(0.6, 0.0, 0.4)] * 3)
        self.assertAlmostEqual(odds["win"], 0.648)
        self.assertEqual(odds["draw"], 0)
        self.assertAlmostEqual(odds["loss"], 0.352)
        self.assertNotAlmostEqual(odds["win"], 0.6 ** 3)

    def test_series_against_brute_force(self):
        games = [(0.5, 0.2, 0.3), (0.3, 0.1, 0.6), (0.45, 0.3, 0.25)]
        brute = {"win": 0.0, "draw": 0.0, "loss": 0.0}
        for outcome in product(range(3), repeat=3):
            chance, score = 1.0, 0.0
            for triple, index in zip(games, outcome):
                chance *= triple[index]
                score += (1, 0.5, 0)[index]
            brute["win" if score > 1.5 else "draw" if score == 1.5 else "loss"] += chance
        for key, value in series_odds(games).items():
            self.assertAlmostEqual(value, brute[key])

    def test_every_format_and_color_adds_up(self):
        for n, color, rate, shift in product(FORMATS, COLOR_CHOICES, (0.0, 0.08), (0.0, 0.03)):
            row = forecast(0.64, color, n, shift, rate)
            self.assertAlmostEqual(row["win"] + row["draw"] + row["loss"], 1)
            self.assertTrue(0 < row["expected"] < n)

    def test_longer_matches_favor_the_stronger_player(self):
        wins = [forecast(0.64, "random", n, 0, 0.05)["win"] for n in (1, 3, 5)]
        self.assertEqual(wins, sorted(wins))
        even = forecast(0.5, "random", 10, 0, 0.05)
        self.assertAlmostEqual(even["win"], even["loss"])
        self.assertGreater(even["draw"], 0.1)     # a level score is likely with an even number

    def test_color_shift_and_random_color(self):
        white, black, random = (forecast(0.5, c, 1, 0.03, 0.1) for c in COLOR_CHOICES)
        self.assertAlmostEqual(white["expected"], 0.53)
        self.assertAlmostEqual(black["expected"], 0.47)
        self.assertAlmostEqual(random["expected"], 0.5)
        self.assertAlmostEqual(random["win"], (white["win"] + black["win"]) / 2)
        # Colors alternate, so an even match length cancels the shift.
        self.assertAlmostEqual(forecast(0.5, "white", 10, 0.03, 0.1)["expected"], 5.0)


class DataTests(unittest.TestCase):
    def test_rating_is_never_invented(self):
        self.assertIsNone(player_rating({}, [], "blitz")["rating"])
        # Lichess reports a placeholder 1500 for a time control nobody played.
        self.assertIsNone(player_rating(perfs(games=0), [], "blitz")["rating"])
        self.assertIsNone(player_rating({"blitz": {"rating": "1500", "games": 3}}, [], "blitz")["rating"])
        found = player_rating(perfs(rating=1834, prov=True), [], "blitz")
        self.assertEqual((found["rating"], found["source"], found["provisional"]), (1834, "profile", True))

    def test_rating_falls_back_to_loaded_games(self):
        found = player_rating({}, rows(["win", "loss"], rating=1620), "blitz")
        self.assertEqual((found["rating"], found["source"], found["loaded"]), (1620, "games", 2))
        self.assertIsNone(player_rating({}, rows(["win"], speed="rapid"), "blitz")["rating"])

    def test_draw_rate_needs_enough_close_games(self):
        few = draw_estimate(rows(["draw"] * 49))
        self.assertEqual((few["rate"], few["n"]), (None, 49))
        found = draw_estimate(rows(["draw"] * 5 + ["win"] * 45))
        self.assertEqual(found["rate"], 0.1)
        self.assertTrue(found["low"] < 0.1 < found["high"])
        self.assertEqual(draw_estimate(rows(["draw"] * 80, opponent=1800))["n"], 0)

    def test_color_effect_is_applied_only_when_clear(self):
        short = color_estimate(rows(["win"] * 99) + rows(["loss"] * 200, color="black", start=200))
        self.assertEqual((short["applied"], short["shift"], short["estimate"]), (False, 0.0, None))
        clear = color_estimate(rows(["win", "win", "loss"] * 50)
                               + rows(["win", "loss", "loss"] * 50, color="black", start=200))
        self.assertTrue(clear["applied"])
        self.assertAlmostEqual(clear["shift"], 1 / 6)
        noise = color_estimate(rows(["win", "loss"] * 100)
                               + rows(["loss", "win"] * 100, color="black", start=300))
        self.assertEqual((noise["applied"], noise["shift"]), (False, 0.0))

    def test_without_a_draw_rate_only_expected_points(self):
        report = matchup([], USER, [], "bob", {"a": perfs(rating=1700), "b": perfs()}, NOW)
        blitz = report["speeds"]["blitz"]
        row = blitz["results"]["random"]["3"]
        self.assertEqual(set(row), {"expected"})
        self.assertAlmostEqual(row["expected"], 3 * elo_expected(1700, 1500))

    def test_time_controls_are_separate(self):
        report = matchup([], USER, [], "bob",
                         {"a": {**perfs(rating=1900), **perfs("rapid", 1500)},
                          "b": {**perfs(), **perfs("rapid", 1500)}}, NOW)
        self.assertEqual(set(report["speeds"]), set(MATCH_SPEEDS))
        self.assertGreater(report["speeds"]["blitz"]["expected"], 0.9)
        self.assertEqual(report["speeds"]["rapid"]["expected"], 0.5)
        self.assertIsNone(report["speeds"]["classical"]["results"])
        self.assertTrue(report["speeds"]["blitz"]["expected"] < 1)

    def test_inactive_and_shared_games(self):
        mine = rows(["draw"] * 60)
        report = matchup(mine, USER, mine, "bob", {}, NOW)["speeds"]["blitz"]
        self.assertEqual(report["draw"]["n"], 60)        # the same game ids count once
        self.assertTrue(report["players"][0]["inactive"])

    def test_part_of_the_comparison_report(self):
        raw = [game(i, "draw" if i % 10 == 0 else "win", speed="blitz") for i in range(120)]
        other = [game(500 + i, "loss", speed="blitz", user="bob") for i in range(30)]
        report = compare(raw, USER, other, "bob", window=100,
                         profiles={"a": perfs(rating=1650), "b": perfs(rating=1550)})
        blitz = report["matchup"]["speeds"]["blitz"]
        self.assertEqual(blitz["players"][0]["loaded"], 120)      # not limited to the window
        self.assertAlmostEqual(blitz["expected"], elo_expected(1650, 1550))
        self.assertIsNotNone(blitz["results"]["white"]["5"]["draw"])


if __name__ == "__main__":
    unittest.main()
