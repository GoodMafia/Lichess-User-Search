"""Opponent mistakes: what counts as one, and when a cause may be named."""
import unittest

from dist.engine.mistakes import mistakes
from dist.engine.reports import build_report

# 1.e4 e5 2.Nf3 Nc6 3.Ng5 Qxg5: White moves a knight onto an attacked square and loses it.
HUNG = "e4 e5 Nf3 Nc6 Ng5 Qxg5 d3 Qf6"
# 1.e4 d5 2.exd5 Qxd5: a pawn each way, nothing is lost.
TRADE = "e4 d5 exd5 Qxd5 Nc3 Qa5"


def game(i, moves, winner="black", **extra):
    return {"id": f"game{i:04d}", "createdAt": 1_700_000_000_000 + i * 60_000, "speed": "blitz", "status": "resign",
            "winner": winner, "moves": moves,
            "players": {"white": {"user": {"name": "Me"}, "rating": 1500}, "black": {"user": {"name": "Them"}, "rating": 1500}},
            **extra}


def clocked(moves, seconds):
    return {"clock": {"initial": 180, "increment": 0}, "clocks": [s * 100 for s in seconds][:len(moves.split())]}


class MistakesTest(unittest.TestCase):
    def test_a_hung_piece_is_counted_once_and_named(self):
        result = mistakes([game(i, HUNG) for i in range(12)], "me")
        self.assertEqual((result["source"], result["errors"], result["games"]), ("material", 12, 12))
        self.assertEqual(result["moves"], 48)
        self.assertEqual([(t["key"], t["n"]) for t in result["types"]], [("moved", 12)])
        self.assertEqual(result["pieces"][0]["key"], "knight")
        # The link opens the position right after the mistake: ply 5 is 3.Ng5.
        self.assertEqual(result["types"][0]["ids"][0], {"id": "game0011", "ply": 5, "color": "white"})

    def test_an_even_trade_is_not_a_mistake(self):
        result = mistakes([game(i, TRADE) for i in range(20)], "me")
        self.assertEqual((result["source"], result["errors"]), (None, 0))

    def test_too_few_mistakes_say_nothing(self):
        result = mistakes([game(i, HUNG) for i in range(5)], "me")
        self.assertEqual((result["source"], result["errors"], result["types"], result["causes"]), (None, 5, [], []))

    def test_a_game_ending_before_the_recapture_is_left_out_unless_lost(self):
        moves = "e4 e5 Nf3 Nc6 Ng5 Qxg5"
        self.assertEqual(mistakes([game(i, moves, winner="white") for i in range(12)], "me")["errors"], 0)
        self.assertEqual(mistakes([game(i, moves) for i in range(12)], "me")["errors"], 12)

    def test_engine_marks_are_used_when_enough_games_are_analysed(self):
        marks = [{}, {}, {}, {}, {"judgment": {"name": "Blunder", "comment": "Blunder. d4 was best."}}, {}, {}, {}]
        result = mistakes([game(i, HUNG, analysis=marks) for i in range(12)], "me")
        self.assertEqual((result["source"], result["errors"], result["analysed"]), ("engine", 12, 12))
        self.assertEqual(result["types"][0]["key"], "moved")

    def test_haste_is_named_only_when_quick_moves_go_wrong_far_more_often(self):
        quiet = "Nf3 Nf6 Ng1 Ng8 " * 6                       # 24 plies of nothing
        bad = quiet + "e4 e5 Nf3 Nc6 Ng5 Qxg5 d3 Qf6"        # the hung knight is ply 28
        calm = quiet + "Nf3 Nf6 Ng1 Ng8 " * 2

        # One second a move from ply 20 on in the games where the knight is lost, four otherwise.
        def clock(i, moves, hurried):
            left, out = [180, 180], []
            for ply in range(len(moves.split())):
                left[ply % 2] -= 1 if hurried and ply >= 20 else 4
                out.append(left[ply % 2])
            return game(i, moves, winner="black" if hurried else "white", **clocked(moves, out))

        games = [clock(i, bad, True) for i in range(30)] + [clock(i, calm, False) for i in range(30, 60)]
        result = mistakes(games, "me")
        self.assertEqual(result["errors"], 30)
        self.assertEqual(result["haste"]["in"]["errors"], 30)
        self.assertEqual(result["haste"]["out"]["errors"], 0)
        self.assertIn("haste", [cause["key"] for cause in result["causes"]])

    def test_the_report_is_served_by_the_shared_dispatcher(self):
        result = build_report("mistakes", [game(i, HUNG) for i in range(12)], "me")
        self.assertEqual(result["errors"], 12)


if __name__ == "__main__":
    unittest.main()
