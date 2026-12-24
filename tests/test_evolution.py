"""Style in two periods: real samples, sizes, and no claim from noise."""

import unittest

from dist.engine import reports
from dist.engine.dna import dna_evolution
from tests.synthetic import make_games
from tests.test_tree import series

SHORT = "e4 e5 Nf3 Nc6 Bc4 Bc5"
LONG = "Nf3 Nf6 Ng1 Ng8 " * 30


def trait(part, key):
    return next(x for x in part["traits"] if x["key"] == key)


class EvolutionTest(unittest.TestCase):
    def test_periods_are_the_latest_games_and_the_halves(self):
        games = make_games("Alpha", 260, seed=5)
        result = dna_evolution(games, "Alpha")
        recent, halves = result["recent"], result["halves"]
        self.assertEqual((recent["older"]["n"], recent["newer"]["n"]), (100, 100))
        self.assertEqual(recent["newer"]["to"], games[-1]["createdAt"])
        self.assertEqual(recent["older"]["from"], games[-200]["createdAt"])
        self.assertEqual((halves["older"]["n"], halves["newer"]["n"]), (130, 130))
        self.assertEqual(len(recent["traits"]), 5)

    def test_a_real_change_is_named(self):
        games = series(0, 100, SHORT, ["win", "loss"]) + series(200, 100, LONG.strip(), ["win", "loss"])
        long_games = trait(dna_evolution(games, "Alpha")["recent"], "longGames")
        self.assertEqual((long_games["before"], long_games["after"], long_games["clear"]), (0, 100, True))

    def test_the_same_style_is_not_a_change(self):
        games = [g for i in range(100) for g in series(i * 2, 1, SHORT, ["win"]) + series(i * 2 + 1, 1, LONG.strip(), ["loss"])]
        part = dna_evolution(games, "Alpha")["recent"]
        self.assertFalse(any(x["clear"] for x in part["traits"]))

    def test_too_few_games(self):
        result = dna_evolution(series(0, 59, SHORT, ["win"]), "Alpha")
        self.assertEqual((result["recent"], result["halves"]), ({"need": 200}, {"need": 60}))
        self.assertEqual(dna_evolution([], "Alpha")["n"], 0)

    def test_report_kind(self):
        report = reports.build_report("evolution", series(0, 80, SHORT, ["win"]), "Alpha", {}, None)
        self.assertEqual(report["halves"]["older"]["n"], 40)


if __name__ == "__main__":
    unittest.main()
