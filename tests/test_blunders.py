"""Positions of "Fix your blunder": the player's own mistakes, ready to be solved."""

import unittest

import chess

from dist.engine import lab
from tests.synthetic import make_games


class Blunders(unittest.TestCase):
    def test_every_puzzle_can_be_replayed_and_solved(self):
        games = make_games("tester", 60, seed=3)
        puzzles = lab.run("blunders", [{"id": "p", "name": "tester", "rev": 1, "games": games}], {"player": "p"})["puzzles"]
        self.assertTrue(puzzles)
        self.assertLessEqual(len(puzzles), lab.MAX_PUZZLES)
        for p in puzzles:
            board = chess.Board()
            for uci in p["history"]:
                board.push_uci(uci)
            self.assertEqual(board.fen(), p["fen"])
            self.assertEqual(board.turn, p["color"] == "white")
            self.assertIn(p["played"], p["legal"])
            self.assertEqual(set(p["legal"]), {m.uci() for m in board.legal_moves})
            self.assertIn(p["best"], [None, *p["legal"]])
        self.assertEqual(len({p["game"]["g"] for p in puzzles}), len(puzzles))


if __name__ == "__main__":
    unittest.main()
