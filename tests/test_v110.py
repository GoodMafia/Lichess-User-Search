"""Unit tests for the 1.1.0 analytics on small, controlled, synthetic games."""

import json
import random
import unittest

from dist.engine import insights, sync
from dist.engine.analytics import analyze
from dist.engine.browser import call_engine
from dist.engine.ingest import parse_export
from dist.engine.schema import select_games

START = 1_760_000_000_000
MINUTE = 60_000


def game(index, result="win", opening="Italian Game", color="white", speed="blitz", gap=10, **extra):
    """One finished rated game; ``gap`` is minutes since the previous start."""
    other = "black" if color == "white" else "white"
    raw = {
        "id": f"g{index:07d}", "rated": True, "variant": "standard", "speed": speed, "perf": speed,
        "createdAt": START + index * gap * MINUTE, "lastMoveAt": START + index * gap * MINUTE + 5 * MINUTE,
        "status": "draw" if result == "draw" else "resign",
        "players": {color: {"user": {"name": "Hero", "id": "hero"}, "rating": 1500},
                    other: {"user": {"name": "foe", "id": "foe"}, "rating": 1500}},
        "opening": {"name": opening, "eco": "C50"},
    }
    if result != "draw":
        raw["winner"] = color if result == "win" else other
    raw.update(extra)
    return raw


def coin(index, rate, rng):
    return "win" if rng.random() < rate else "loss"


class OpeningTests(unittest.TestCase):
    def rows(self, games):
        return {(r["name"], r["color"]): r for r in analyze(games, "Hero")["openings"]}

    def test_two_losses_in_three_games_is_not_a_weakness(self):
        games = [game(i, r, "Sicilian Defense") for i, r in enumerate(("loss", "loss", "win"))]
        games += [game(i, "win" if i % 2 else "loss") for i in range(3, 80)]
        row = self.rows(games)["Sicilian Defense", "white"]
        self.assertEqual((row["verdict"], row["gap"]), ("insufficient", None))

    def test_large_clear_gap_is_reported_and_small_sample_stays_preliminary(self):
        rng = random.Random(1)
        games = [game(i, coin(i, 0.15, rng), "Sicilian Defense") for i in range(60)]
        games += [game(i, coin(i, 0.60, rng)) for i in range(60, 260)]
        rows = self.rows(games)
        self.assertEqual(rows["Sicilian Defense", "white"]["verdict"], "weak")
        self.assertEqual(rows["Italian Game", "white"]["verdict"], "strong")
        short = [game(i, "loss", "Sicilian Defense") for i in range(15)] + [game(i, coin(i, 0.6, rng)) for i in range(15, 90)]
        self.assertEqual(self.rows(short)["Sicilian Defense", "white"]["verdict"], "maybeWeak")

    def test_equal_play_gives_almost_no_firm_verdicts(self):
        firm = total = 0
        names = ("Italian Game", "French Defense", "Sicilian Defense", "London System", "Caro-Kann Defense")
        for seed in range(40):
            rng = random.Random(seed)
            games = [game(i, coin(i, 0.5, rng), rng.choice(names)) for i in range(400)]
            verdicts = [r["verdict"] for r in self.rows(games).values()]
            firm += sum(v in ("weak", "strong") for v in verdicts)
            total += 1
        self.assertLessEqual(firm / total, 0.1)  # per report, not per opening

    def test_shares_add_up_and_colors_are_separate(self):
        rng = random.Random(3)
        names = [f"Opening {k}" for k in range(9)]
        games = [game(i, "win", rng.choice(names), "white" if i % 3 else "black") for i in range(307)]
        report = analyze(games, "Hero")
        for color in ("white", "black"):
            data = report["openingShares"][color]
            self.assertEqual(len(data["rows"]), insights.TOP_OPENINGS + 1)
            self.assertIsNone(data["rows"][-1]["name"])
            self.assertEqual(round(sum(r["share"] for r in data["rows"]) * 1000), 1000)
            self.assertEqual(sum(r["n"] for r in data["rows"]), data["n"])
        self.assertEqual(report["openingShares"]["white"]["n"] + report["openingShares"]["black"]["n"], 307)


class TiltTests(unittest.TestCase):
    def test_small_sample_says_insufficient(self):
        report = analyze([game(i, "loss") for i in range(8)], "Hero")
        self.assertEqual(report["tilt"]["verdict"], "insufficient")
        self.assertTrue(all(r["gap"] is None for r in report["tilt"]["rows"]))

    def test_independent_results_rarely_look_like_tilt(self):
        claims = 0
        for seed in range(60):
            rng = random.Random(seed)
            report = analyze([game(i, coin(i, 0.5, rng)) for i in range(500)], "Hero")
            claims += report["tilt"]["verdict"] == "declined"
        self.assertLessEqual(claims, 6)

    def test_real_decline_after_losses_is_found(self):
        rng, games, previous = random.Random(5), [], "win"
        for i in range(800):
            previous = coin(i, 0.2 if previous == "loss" else 0.8, rng)
            games.append(game(i, previous))
        self.assertEqual(analyze(games, "Hero")["tilt"]["verdict"], "declined")

    def test_losses_before_a_break_do_not_count(self):
        games = [game(i, "loss", gap=60) for i in range(100)]  # every game is its own session
        report = analyze(games, "Hero")
        self.assertEqual(sum(r["n"] for r in report["tilt"]["rows"]), 0)
        self.assertEqual(report["sessionStats"]["n"], 100)

    def test_session_lengths_and_streaks(self):
        results = ["win", "win", "loss", "loss", "loss", "win"]
        stats = analyze([game(i, r) for i, r in enumerate(results)], "Hero")["sessionStats"]
        self.assertEqual((stats["n"], stats["longestGames"], stats["winStreak"], stats["lossStreak"]), (1, 6, 2, 3))


class ClockTests(unittest.TestCase):
    def test_no_clock_data_gives_no_numbers(self):
        clock = analyze([game(i) for i in range(20)], "Hero")["clock"]
        self.assertEqual((clock["n"], clock["avgSecondsLeft"], clock["controls"]), (0, None, []))
        self.assertTrue(all(s["secondsPerMove"] is None for s in clock["stages"]))

    def test_time_per_move_includes_the_increment(self):
        clocks = []
        for move in range(40):
            clocks += [(180 - move * 3) * 100, 18_000]  # White uses 5 s and gets 2 s back
        extra = {"clock": {"initial": 180, "increment": 2}, "clocks": clocks, "moves": " ".join(["e4"] * 80)}
        clock = analyze([game(i, **extra) for i in range(6)], "Hero")["clock"]
        self.assertEqual([s["secondsPerMove"] for s in clock["stages"]], [5.0, 5.0, 5.0])
        self.assertEqual([s["moves"] for s in clock["stages"]], [54, 120, 60])
        self.assertEqual(clock["avgSecondsLeft"], 63.0)
        self.assertEqual(clock["controls"][0]["key"], "3+2")

    def test_share_of_losses_on_time(self):
        games = [game(0, "loss", status="outoftime"), game(1, "loss"), game(2, "win")]
        self.assertEqual(analyze(games, "Hero")["clock"]["timeoutLossShare"], 0.5)


class ModeTests(unittest.TestCase):
    def test_ultrabullet_is_its_own_time_control(self):
        games = [game(i, speed="ultraBullet") for i in range(12)] + [game(i, "loss", speed="bullet") for i in range(12, 52)]
        report = analyze(games, "Hero", "ultraBullet")
        self.assertEqual((report["total"], report["wins"]), (12, 12))
        self.assertEqual({r["speed"]: r["n"] for r in report["speedSummary"]}, {"ultraBullet": 12, "bullet": 40})

    def test_pgn_time_control_boundaries(self):
        for control, speed in (("15+0", "ultraBullet"), ("29+0", "ultraBullet"), ("30+0", "bullet"),
                               ("60+0", "bullet"), ("180+0", "blitz"), ("480+0", "rapid"), ("1500+0", "classical")):
            pgn = f'[White "Hero"]\n[Black "foe"]\n[Result "1-0"]\n[UTCDate "2026.01.01"]\n[TimeControl "{control}"]\n\n1. e4 e5 1-0\n'
            self.assertEqual(parse_export(pgn, "Hero")["games"][0]["speed"], speed, control)


class SavedGamesTests(unittest.TestCase):
    def call(self, method, *args):
        result = json.loads(call_engine(method, json.dumps(args)))
        self.assertNotIn("error", result)
        return result["value"]

    def test_restored_games_are_not_downloaded_again_or_duplicated(self):
        self.call("forget")
        self.addCleanup(self.call, "forget")
        games = [game(i) for i in range(50)][::-1]
        text = "".join(json.dumps(g) + "\n" for g in games)
        plan = self.call("plan", "a", "hero", "blitz", 100)
        state = self.call("ingest", "a", "hero", "blitz", 100, plan["request"], text, True)
        segments = state["segments"]
        self.assertTrue(state["done"])

        self.call("forget")
        self.call("restore", "hero", games + games, {"blitz": segments})
        again = self.call("plan", "a", "hero", "blitz", 100)
        self.assertEqual((again["count"], again["request"]), (50, None))

    def test_stale_store_asks_only_for_newer_games(self):
        store = sync.MemoryStore()
        games = [game(i) for i in range(30)][::-1]
        sync.ingest(store, "hero", "blitz", {"max": 100}, games, True, 1000)
        request = sync.plan(store, "hero", "blitz", 100, 1000 + sync.FRESH + 1)
        self.assertEqual(request["since"], games[0]["createdAt"] - sync.OVERLAP)

    def test_duplicate_ids_count_once(self):
        games = [game(1), game(1), game(2)]
        self.assertEqual(len(select_games(games, "Hero")), 2)


if __name__ == "__main__":
    unittest.main()
