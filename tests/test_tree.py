"""Opening tree and leak detection: real move sequences, cautious flags."""

import unittest

from dist.engine import reports
from dist.engine.tree import DEPTH, MIN_LEAK, opening_tree

START = 1_735_689_600_000
SICILIAN = "e4 c5 Nf3 d6 d4 cxd4"
ITALIAN = "e4 e5 Nf3 Nc6 Bc4 Bc5"


def game(i, moves, result="win", color="white", speed="blitz", rating=1500, opponent=1500, name="Italian Game", **extra):
    other = "black" if color == "white" else "white"
    raw = {
        "id": f"g{i:07d}", "rated": True, "speed": speed, "createdAt": START + i * 60_000,
        "lastMoveAt": START + i * 60_000 + 30_000, "status": "draw" if result == "draw" else "resign",
        "moves": moves, "opening": {"name": name, "eco": "C50"},
        "players": {color: {"user": {"id": "alpha", "name": "Alpha"}, "rating": rating},
                    other: {"user": {"id": "rival", "name": "Rival"}, "rating": opponent}},
    }
    if result != "draw":
        raw["winner"] = color if result == "win" else other
    raw.update(extra)
    return raw


def series(start, count, moves, results, **kw):
    return [game(start + i, moves, results[i % len(results)], **kw) for i in range(count)]


def find(children, *path):
    node = None
    for move in path:
        node = next(x for x in children if x["m"] == move)
        children = node["c"]
    return node


class TreeTest(unittest.TestCase):
    def test_tree_follows_move_order_and_counts_results(self):
        games = series(0, 6, SICILIAN, ["win", "loss", "draw"]) + series(10, 4, ITALIAN, ["win"])
        white = opening_tree(games, "Alpha")["colors"]["white"]
        self.assertEqual(white["n"], 10)
        e4 = find(white["c"], "e4")
        self.assertEqual((e4["n"], e4["w"], e4["d"], e4["l"]), (10, 6, 2, 2))
        self.assertEqual([x["m"] for x in e4["c"]], ["c5", "e5"])
        self.assertEqual(find(white["c"], "e4", "c5")["n"], 6)
        self.assertEqual(e4["sq"], "e2e4")
        self.assertEqual(e4["fen"], "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR")
        self.assertEqual(e4["ids"][0], "g0000013")  # latest first

    def test_same_opening_name_is_not_merged(self):
        games = series(0, 3, "d4 d5 c4", ["win"], name="Same") + series(5, 3, "c4 d5 d4", ["loss"], name="Same")
        roots = opening_tree(games, "Alpha")["colors"]["white"]["c"]
        self.assertEqual(sorted((x["m"], x["n"]) for x in roots), [("c4", 3), ("d4", 3)])

    def test_colors_speeds_and_depth_are_separate(self):
        long = "Nf3 Nf6 Ng1 Ng8 " * 8
        games = series(0, 4, ITALIAN, ["win"]) + series(10, 3, SICILIAN, ["loss"], color="black") \
            + series(20, 3, long.strip(), ["draw"], speed="rapid")
        everything = opening_tree(games, "Alpha")
        self.assertEqual(everything["colors"]["black"]["n"], 3)
        self.assertEqual(everything["colors"]["white"]["n"], 7)
        rapid = opening_tree(games, "Alpha", "rapid")["colors"]["white"]
        self.assertEqual(rapid["n"], 3)
        node, depth = rapid["c"][0], 1
        while node["c"]:
            node, depth = node["c"][0], depth + 1
        self.assertEqual(depth, DEPTH)

    def test_rare_illegal_and_missing_moves(self):
        games = series(0, 2, SICILIAN, ["win"])
        self.assertEqual(opening_tree(games, "Alpha")["colors"]["white"]["c"], [])
        games = series(0, 3, "e4 e5 Ke3 Nc6", ["win"]) + series(5, 2, "", ["win"]) \
            + series(8, 3, "e4", ["win"], initialFen="4k3/8/8/8/8/8/4P3/4K3 w - - 0 1")
        white = opening_tree(games, "Alpha")["colors"]["white"]
        self.assertEqual((white["n"], white["noMoves"]), (3, 5))
        self.assertEqual(find(white["c"], "e4", "e5")["c"], [])  # the illegal king move ends it

    def test_empty_history(self):
        result = opening_tree([], "Alpha")
        self.assertEqual(result["leaks"], [])
        self.assertEqual(result["colors"]["white"], {"n": 0, "noMoves": 0, "rated": 0, "c": []})

    def test_a_clearly_weak_branch_is_flagged_once(self):
        games = series(0, 30, SICILIAN, ["loss", "loss", "loss", "loss", "win"]) \
            + series(100, 40, ITALIAN, ["win", "win", "win", "loss", "draw"])
        result = opening_tree(games, "Alpha")
        self.assertEqual(len(result["leaks"]), 1, result["leaks"])
        leak = result["leaks"][0]
        self.assertEqual(leak["level"], "clear")
        self.assertEqual(leak["moves"][:2], ["e4", "c5"])
        self.assertEqual(leak["n"], 30)
        self.assertLess(leak["low"], leak["drop"])
        self.assertLessEqual(leak["high"], 0)
        self.assertEqual(len(leak["lossIds"]), 3)
        self.assertNotIn("keys", leak)

    def test_a_few_losses_are_not_a_leak(self):
        games = series(0, MIN_LEAK - 1, SICILIAN, ["loss"]) + series(100, 40, ITALIAN, ["win", "loss"])
        self.assertEqual(opening_tree(games, "Alpha")["leaks"], [])

    def test_losses_to_much_stronger_opponents_are_not_a_leak(self):
        games = series(0, 30, SICILIAN, ["loss"] * 9 + ["win"], opponent=1900) \
            + series(100, 40, ITALIAN, ["win", "loss"])
        self.assertEqual(opening_tree(games, "Alpha")["leaks"], [])

    def test_unrated_opponents_give_statistics_but_no_flag(self):
        games = series(0, 30, SICILIAN, ["loss"], opponent=None) + series(100, 30, ITALIAN, ["win"], opponent=None)
        result = opening_tree(games, "Alpha")
        self.assertEqual(result["leaks"], [])
        self.assertIsNone(find(result["colors"]["white"]["c"], "e4")["exp"])

    def test_report_kind(self):
        report = reports.build_report("tree", series(0, 4, ITALIAN, ["win"]), "Alpha", {"speed": "blitz"}, None)
        self.assertEqual(report["colors"]["white"]["n"], 4)


if __name__ == "__main__":
    unittest.main()
