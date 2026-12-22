"""Chess DNA, Wrapped and comparison on small hand-made and synthetic data."""

from datetime import datetime, timezone
import unittest

from dist.engine.compare import compare
from dist.engine.dna import chess_dna, scale
from dist.engine.features import _reached_endgame, move_features
from dist.engine.reports import build_report
from dist.engine.schema import select_games
from dist.engine.wrapped import wrapped
from tests.synthetic import make_games

USER = "Hero"


def ms(*args):
    return int(datetime(*args, tzinfo=timezone.utc).timestamp() * 1000)


def game(index, result="win", when=(2026, 1, 1), color="white", mode="blitz", moves="e4 e5", **extra):
    start = ms(*when) + index * 600_000
    other = "black" if color == "white" else "white"
    data = {
        "id": f"g{index:07d}", "createdAt": start, "lastMoveAt": start + 120_000, "speed": mode,
        "rated": True, "status": "draw" if result == "draw" else "resign", "moves": moves,
        "players": {color: {"user": {"name": USER}, "rating": 1500, "ratingDiff": 5},
                    other: {"user": {"name": "Rival"}, "rating": 1600}},
    }
    if result != "draw":
        data["winner"] = color if result == "win" else other
    data.update(extra)
    return data


class FeatureTests(unittest.TestCase):
    def test_move_features(self):
        raw = game(1, moves="e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 Bg4 Be2 Nc6 O-O O-O-O", status="mate")
        f = move_features(select_games([raw], USER)[0])
        self.assertEqual((f["plies"], f["fullMoves"], f["ownMoves"], f["ownForcing"]), (14, 7, 7, 1))
        self.assertEqual(f["allForcing"], 2)
        self.assertTrue(f["oppositeCastling"] and f["mate"])
        self.assertFalse(f["endgame"])

    def test_endgame_detection_uses_the_board(self):
        trades = ("e4 d5 exd5 Qxd5 Nc3 Qxd2+ Qxd2 Nc6 Qxd7+ Bxd7 Nf3 Nf6 Bc4 e6 Bxe6 Bxe6 "
                  "Nd4 Nxd4 Bg5 Nxc2+ Kd2 Nxa1 Rxa1 Be7 Bxf6 Bxf6 Nd5 Bxd5").split()
        self.assertTrue(_reached_endgame("t", trades))
        self.assertFalse(_reached_endgame("u", ["e4", "e5"]))

    def test_scale_is_clipped(self):
        self.assertEqual([scale(v, 0, 10) for v in (-1, 5, 11)], [0, 50, 100])


class DnaTests(unittest.TestCase):
    def test_small_sample_gets_no_archetype(self):
        report = chess_dna([game(i) for i in range(5)], USER)
        self.assertEqual((report["n"], report["enough"], report["archetype"]), (5, False, None))
        missing = {m["key"] for m in report["metrics"] if m["value"] is None}
        self.assertTrue({"aggression", "tactical", "endgame", "consistency", "diversity"} <= missing)

    def test_missing_moves_are_not_invented(self):
        raw = [game(i) for i in range(40)]
        for row in raw:
            del row["moves"]
        report = chess_dna(raw, USER)
        self.assertEqual(report["withMoves"], 0)
        self.assertIsNone(report["metrics"][0]["value"])

    def test_window_uses_latest_games_and_values_are_bounded(self):
        raw = make_games(USER, 320, seed=3)
        report = chess_dna(raw, USER, window=200)
        self.assertEqual(report["n"], 200)
        self.assertEqual(report["from"], sorted(g["createdAt"] for g in raw)[-200])
        for metric in report["metrics"]:
            if metric["key"] == "consistency":  # a verdict, not a score
                self.assertEqual((metric["value"], metric["verdict"] in ("chance", "more")), (None, True))
                continue
            self.assertIsNotNone(metric["value"], metric["key"])
            self.assertTrue(0 <= metric["value"] <= 100, metric)
        best = report["archetype"]["scores"][0]
        self.assertEqual(best["key"], report["archetype"]["key"])
        self.assertEqual(report, chess_dna(list(reversed(raw)), USER, window=200))

    def test_time_control_filter(self):
        report = chess_dna(make_games(USER, 200), USER, speed="rapid")
        self.assertEqual(set(report["speeds"]), {"rapid"})


class WrappedTests(unittest.TestCase):
    def test_periods_streaks_and_time(self):
        raw = [game(1, when=(2025, 12, 31)), game(2), game(3), game(4, "draw"),
               game(5, when=(2026, 2, 1)), game(6, "loss", when=(2026, 2, 2))]
        year = wrapped(raw, USER, "2026")
        self.assertEqual(year["n"], 5)
        self.assertEqual(year["winStreak"]["length"], 2)
        self.assertEqual(year["time"], {**year["time"], "seconds": 600, "measured": 5})
        self.assertEqual(wrapped(raw, USER, "2025-12")["n"], 1)
        self.assertEqual(wrapped(raw, USER, "2026-02")["record"]["losses"], 1)
        self.assertEqual(wrapped(raw, USER)["winStreak"]["length"], 3)
        self.assertEqual(wrapped(raw, USER, "2019")["n"], 0)

    def test_truncated_history_is_flagged(self):
        raw = [game(1), game(2, when=(2026, 3, 1))]
        self.assertFalse(wrapped(raw, USER, "all", requested=2, truncated=True)["coverage"]["complete"])
        self.assertFalse(wrapped(raw, USER, "2026-01", requested=2, truncated=True)["coverage"]["complete"])
        self.assertTrue(wrapped(raw, USER, "2026-03", requested=2, truncated=True)["coverage"]["complete"])
        self.assertTrue(wrapped(raw, USER, "all", requested=100)["coverage"]["complete"])

    def test_bad_period(self):
        with self.assertRaises(ValueError):
            wrapped([], USER, "soon")


class CompareTests(unittest.TestCase):
    def test_equal_samples_and_head_to_head(self):
        a = make_games("Alpha", 120, seed=1, rival="Beta")
        b = make_games("Beta", 60, seed=2)
        result = compare(a, "Alpha", b, "Beta")
        self.assertEqual((result["sampleSize"], result["a"]["n"], result["b"]["n"]), (60, 60, 60))
        meetings = result["headToHead"]
        self.assertEqual(meetings["n"], meetings["wins"] + meetings["draws"] + meetings["losses"])

    def test_no_common_mode(self):
        result = compare([game(1)], USER, [game(2, mode="rapid")], USER, speed="rapid")
        self.assertEqual(result["sampleSize"], 0)

    def test_dispatcher(self):
        with self.assertRaises(ValueError):
            build_report("compare", [], USER)
        with self.assertRaises(ValueError):
            build_report("nope", [], USER)


if __name__ == "__main__":
    unittest.main()
