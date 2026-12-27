import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "dist"))

from engine.analytics import _common_line  # noqa: E402
from engine.features import family_of  # noqa: E402


class OpeningNames(unittest.TestCase):
    def test_named_setups_are_not_hidden_behind_the_first_pawn(self):
        self.assertEqual(family_of("Queen's Pawn Game: London System"), "London System")
        self.assertEqual(family_of("Queen's Pawn Game: Accelerated London System, with e6"), "London System")
        self.assertEqual(family_of("Indian Defense: London System"), "London System")

    def test_other_names_keep_their_family(self):
        self.assertEqual(family_of("Sicilian Defense: Najdorf Variation"), "Sicilian Defense")
        self.assertEqual(family_of("Queen's Pawn Game: Zukertort Variation"), "Queen's Pawn Game")
        self.assertEqual(family_of("Queen's Pawn Game"), "Queen's Pawn Game")

    def test_line_follows_most_games_and_always_names_the_first_move(self):
        london = [["d4", "d5", "Bf4"], ["d4", "d5", "Bf4"], ["d4", "Nf6", "Bf4"]]
        self.assertEqual(_common_line(london), ["d4", "d5", "Bf4"])
        self.assertEqual(_common_line([["d4"], ["e4"], ["c4"]]), ["d4"])
        self.assertEqual(_common_line([[]]), [])


if __name__ == "__main__":
    unittest.main()
