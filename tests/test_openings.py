import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "dist"))

from engine.analytics import _common_line  # noqa: E402
from engine.features import family_of, opening_family  # noqa: E402


def game(moves, opening="Queen's Pawn Game"):
    return SimpleNamespace(opening=opening, raw={"moves": moves})


class OpeningNames(unittest.TestCase):
    def test_named_setups_are_not_hidden_behind_the_first_pawn(self):
        self.assertEqual(family_of("Queen's Pawn Game: London System"), "London System")
        self.assertEqual(family_of("Queen's Pawn Game: Accelerated London System, with e6"), "London System")
        self.assertEqual(family_of("Indian Defense: London System"), "London System")

    def test_other_names_keep_their_family(self):
        self.assertEqual(family_of("Sicilian Defense: Najdorf Variation"), "Sicilian Defense")
        self.assertEqual(family_of("Queen's Pawn Game: Zukertort Variation"), "Queen's Pawn Game")
        self.assertEqual(family_of("Queen's Pawn Game"), "Queen's Pawn Game")

    def test_a_london_that_lichess_did_not_name_is_read_from_the_moves(self):
        self.assertEqual(opening_family(game("d4 d6 c3 Nf6 Bf4 g6")), "London System")
        self.assertEqual(opening_family(game("d4 d5 c4 e6 Bf4")), "Queen's Pawn Game")
        self.assertEqual(opening_family(game("d4 d5 Nc3 Nf6 Bf4")), "Queen's Pawn Game")
        self.assertEqual(opening_family(game("d4 d5 Nf3 Bf5 e3")), "Queen's Pawn Game")
        self.assertEqual(opening_family(game("d4 d5 Bf4", "Sicilian Defense")), "Sicilian Defense")

    def test_line_follows_most_games_and_always_names_the_first_move(self):
        london = [["d4", "d5", "Bf4"], ["d4", "d5", "Bf4"], ["d4", "Nf6", "Bf4"]]
        self.assertEqual(_common_line(london), ["d4", "d5", "Bf4"])
        self.assertEqual(_common_line([["d4"], ["e4"], ["c4"]]), ["d4"])
        self.assertEqual(_common_line([[]]), [])


if __name__ == "__main__":
    unittest.main()
