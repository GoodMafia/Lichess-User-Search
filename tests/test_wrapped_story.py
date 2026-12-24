"""Wrapped periods by number of games, and the records and style behind the story."""

import unittest

from dist.engine.wrapped import wrapped
from tests.synthetic import make_games
from tests.test_tree import ITALIAN, series


class WrappedStoryTest(unittest.TestCase):
    def test_latest_periods_state_what_they_cover(self):
        games = make_games("Alpha", 130, seed=4)
        report = wrapped(games, "Alpha", "last100", truncated=True)
        self.assertEqual((report["n"], report["coverage"]["latest"], report["coverage"]["complete"]), (100, 100, True))
        self.assertEqual(report["first"], games[-100]["createdAt"])
        short = wrapped(games, "Alpha", "last500", truncated=True)
        self.assertEqual((short["n"], short["coverage"]["complete"]), (130, False))
        self.assertIsNone(wrapped(games, "Alpha", "all")["coverage"]["latest"])

    def test_records_and_style(self):
        report = wrapped(make_games("Alpha", 120, seed=4), "Alpha")
        self.assertLessEqual(report["shortestGame"]["moves"], report["longestGame"]["moves"])
        self.assertEqual(report["rival"]["name"], "rival")
        self.assertEqual(report["style"]["n"], 120)
        self.assertEqual([m["key"] for m in report["style"]["metrics"]],
                         ["aggression", "tactical", "diversity", "longGames", "endgameReach"])

    def test_small_period_has_no_style_and_no_rival(self):
        report = wrapped(series(0, 2, ITALIAN, ["win"]), "Alpha")
        self.assertIsNone(report["style"])
        self.assertIsNone(report["rival"])
        self.assertEqual(wrapped([], "Alpha", "last100")["n"], 0)


if __name__ == "__main__":
    unittest.main()
