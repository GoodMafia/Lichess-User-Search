"""Chess.com: conversion into the common game model, the month planner, the server and comparisons.

The stand-in in fake_chesscom.py follows the public API's field names; no test touches the network.
"""

import json
import os
import unittest
from unittest import mock

from fastapi.testclient import TestClient
import httpx

from dist.engine import chesscom, sync
from dist.engine.browser import call_engine
from dist.engine.compare import compare
from dist.engine.ingest import parse_export
from dist.engine.reports import build_report
from dist.engine.schema import AppError, select_games
from server.app import app
from tests.fake_chesscom import ChessCom, convert
from tests.fake_lichess import FakeLichess
from tests.synthetic import make_games


def archive(name="Gamma", count=80, seed=3):
    games = make_games(name, count, seed=seed)
    return games, [convert(g, 100_000 + i, {}) for i, g in enumerate(games)]


def records(name="Gamma", count=80, seed=3):
    return chesscom.convert_month({"games": archive(name, count, seed)[1]})


class ConvertTests(unittest.TestCase):
    def test_openings_are_named_like_on_lichess(self):
        base = "https://www.chess.com/openings/"
        cases = {
            "Sicilian-Defense-Open-2...Nc6": "Sicilian Defense: Open",
            "Modern-Defense-Averbakh-Variation": "Modern Defense: Averbakh Variation",
            "Kings-Indian-Defense-Orthodox-Variation": "King's Indian Defense: Orthodox Variation",
            "Ruy-Lopez-Opening-Morphy-Defense": "Ruy Lopez: Morphy Defense",
            "Italian-Game-with-2...Nc6": "Italian Game",
            "Caro-Kann-Defense": "Caro-Kann Defense",
            "Undefined": None,
        }
        for slug, name in cases.items():
            self.assertEqual(chesscom.opening_name(base + slug), name, slug)
        self.assertIsNone(chesscom.opening_name(None))

    def test_one_game_becomes_the_common_record(self):
        original, entries = archive(count=1)
        record = chesscom.convert_game(entries[0])
        game = original[0]
        self.assertEqual((record["id"], record["source"], record["speed"]), ("ccl100000", "chesscom", game["speed"]))
        self.assertEqual(record["moves"], game["moves"])
        self.assertEqual({k: record["clock"][k] for k in ("initial", "increment")}, game["clock"])
        self.assertEqual(record.get("winner"), game.get("winner"))
        self.assertEqual(record["status"], game["status"])
        # Times come from the PGN tags and the end time, to the second.
        self.assertLess(abs(record["createdAt"] - game["createdAt"]), 1000)

    def test_unusable_games_are_left_out(self):
        _, entries = archive(count=1)
        good = entries[0]
        for change in ({"rules": "chess960"}, {"time_class": "other"}, {"url": "https://example.com/1"},
                       {"initial_setup": "bbqnnrkr/pppppppp/8/8/8/8/PPPPPPPP/BBQNNRKR w - - 0 1"}):
            self.assertIsNone(chesscom.convert_game({**good, **change}), change)
        self.assertRaises(AppError, chesscom.convert_month, {"nope": 1})

    def test_daily_games_are_correspondence_without_a_clock(self):
        _, entries = archive(count=1)
        record = chesscom.convert_game({**entries[0], "time_class": "daily", "time_control": "1/86400",
                                        "url": "https://www.chess.com/game/daily/424242"})
        self.assertEqual((record["speed"], record["id"]), ("correspondence", "ccd424242"))
        self.assertNotIn("clock", record)

    def test_rating_change_comes_from_the_previous_game(self):
        original, _ = archive()
        games = select_games(records(), "Gamma", speed="blitz", all_speeds=True)
        expected = [g for g in original if g["speed"] == "blitz"]
        self.assertEqual(len(games), len(expected))
        self.assertIsNone(games[0].rating_delta)
        for game, source in zip(games[1:], expected[1:]):
            own = next(p for p in source["players"].values() if p["user"]["id"] == "gamma")
            self.assertEqual((game.rating, game.rating_delta), (own["rating"], own["ratingDiff"]))

    def test_both_sites_give_the_same_analysis(self):
        original, _ = archive(count=120)
        for kind in ("dna", "tree", "coach"):
            lichess = build_report(kind, original, "Gamma", {"speed": "blitz"})
            chess = build_report(kind, records(count=120), "Gamma", {"speed": "blitz"})
            self.assertEqual(sorted(lichess), sorted(chess), kind)
            if kind == "dna":
                for one, other in zip(lichess["metrics"], chess["metrics"]):
                    # These two use ratings, which Chess.com only gives after each game.
                    if one["key"] in ("endgame", "progression"):
                        self.assertAlmostEqual(one["value"], other["value"], delta=3, msg=one["key"])
                    else:
                        self.assertEqual((one["key"], one["value"]), (other["key"], other["value"]))
                self.assertEqual(lichess.get("archetype"), chess.get("archetype"))

    def test_players_of_two_sites_are_shown_but_not_rated_against_each_other(self):
        report = compare(records(), "Gamma", make_games("Beta", 80, seed=9), "Beta", shared=True)
        self.assertTrue(report["cross"])
        speeds = report["matchup"]["speeds"].values()
        self.assertTrue(speeds)
        self.assertTrue(all(row["expected"] is None and row["results"] is None for row in speeds))
        self.assertEqual(report["headToHead"]["n"], 0)
        same = compare(records(), "Gamma", records("Delta", 80, 4), "Delta", shared=True)
        self.assertFalse(same["cross"])

    def test_pgn_file_from_chess_com(self):
        original, entries = archive(count=30)
        data = parse_export("\n\n".join(e["pgn"] for e in entries), "Gamma", keep_all=True)
        self.assertEqual(len(data["games"]), 30)
        first = min(data["games"], key=lambda g: g["createdAt"])
        self.assertEqual((first["source"], first["id"], first["ratingAfter"]), ("chesscom", "ccl100000", True))
        self.assertEqual(first["opening"]["name"], chesscom.opening_name(entries[0]["eco"]))


class PlannerTests(unittest.TestCase):
    def run_loads(self, store, fake, limit, now):
        player = fake.players["gamma"]
        months = sorted(player["months"])
        fetched = []
        for _ in range(100):
            request = chesscom.plan(store, "chesscom:gamma", "all", limit, now, months)
            if request is None:
                return fetched
            fetched.append(request["month"])
            data = chesscom.convert_month({"games": player["months"][request["month"]]})
            chesscom.ingest(store, "chesscom:gamma", "all", request, data, now, months)
        self.fail("the planner does not finish")

    def test_a_clock_that_is_behind_does_not_repeat_months(self):
        store, fake = sync.MemoryStore(), ChessCom(count=300)
        months = sorted(fake.players["gamma"]["months"])
        early = chesscom.month_start(months[0]) / 1000   # before most of the games were played
        fetched = self.run_loads(store, fake, 2000, early)
        self.assertEqual(sorted(fetched), months)

    def test_newest_months_first_and_nothing_twice(self):
        store, fake = sync.MemoryStore(), ChessCom(count=300)
        months = sorted(fake.players["gamma"]["months"])
        self.assertGreater(len(months), 2)
        now = fake.players["gamma"]["entries"][-1]["end_time"] + 60
        first = self.run_loads(store, fake, 50, now)
        self.assertEqual(first, months[::-1][:len(first)])
        self.assertEqual(self.run_loads(store, fake, 50, now), [])          # still fresh
        more = self.run_loads(store, fake, 2000, now)
        self.assertEqual(sorted(first + more), months)                       # each month once
        self.assertEqual(sync.held(store, "chesscom:gamma", "all", sync.coverage(store, "chesscom:gamma", "all")), 300)
        self.assertEqual(self.run_loads(store, fake, 2000, now + sync.FRESH + 1), months[-1:])

    def test_one_name_on_two_sites_stays_two_players(self):
        store, fake = sync.MemoryStore(), ChessCom(count=40)
        now = fake.players["gamma"]["entries"][-1]["end_time"] + 60
        self.run_loads(store, fake, 500, now)
        self.assertEqual(store.segments("gamma", "all"), [])
        self.assertTrue(store.segments("chesscom:gamma", "all"))

    def test_the_browser_engine_restores_saved_games(self):
        saved = records(count=25)
        call_engine("forget", "[]")
        call_engine("restore", json.dumps(["chesscom:gamma", saved, {"all": [
            {"oldest": 0, "newest": saved[-1]["archivedAt"], "checked": 0, "complete": 1}]}]))
        answer = json.loads(call_engine("plan", json.dumps(["k", "chesscom:gamma", "all", 100, []])))
        self.assertEqual(answer["value"]["count"], 25)


class ServerTests(unittest.TestCase):
    def setUp(self):
        self.fake, self.lichess = ChessCom(count=90), FakeLichess(count=40)
        env = mock.patch.dict(os.environ, {"LDA_CACHE": ":memory:"})
        env.start()
        self.addCleanup(env.stop)
        self.client = TestClient(app)
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)
        app.state.lichess = httpx.AsyncClient(base_url="https://lichess.org",
                                              transport=httpx.MockTransport(self.lichess))
        app.state.chesscom = httpx.AsyncClient(base_url="https://api.chess.com",
                                               transport=httpx.MockTransport(self.chesscom))

    def chesscom(self, request):
        status, body = self.fake.answer(request.url.path.split("/pub/player/", 1)[1])
        return httpx.Response(status, json=body)

    def load(self, name="Gamma", **params):
        params = {"speed": "all", "max": "500", "platform": "chesscom", **params}
        for _ in range(60):
            answer = self.client.get(f"/api/player/{name}", params=params)
            if answer.status_code != 200 or answer.json()["done"]:
                return answer
        self.fail("the load does not finish")

    def test_load_report_and_cache(self):
        data = self.load().json()
        self.assertEqual((data["count"], data["profile"]["platform"], data["profile"]["username"]),
                         (90, "chesscom", "Gamma"))
        calls = len(self.fake.calls)
        self.assertEqual(self.load().json()["count"], 90)
        self.assertEqual(len(self.fake.calls), calls)          # answered from the cache
        report = self.client.post("/api/report", json={"kind": "dna", "username": "Gamma",
                                                       "source": {"key": data["key"]}, "options": {}})
        self.assertEqual(report.status_code, 200)

    def test_the_same_name_on_lichess_has_its_own_cache(self):
        chess = self.load().json()
        lichess = self.load(platform="lichess").json()
        self.assertNotEqual(chess["key"], lichess["key"])
        self.assertEqual((chess["count"], lichess["count"]), (90, 40))
        self.assertFalse(any(g.get("source") == "chesscom" for g in lichess["games"]))

    def test_errors_name_the_site(self):
        missing = self.load("Nobody")
        self.assertEqual((missing.status_code, missing.json()["code"], missing.json()["params"]["site"]),
                         (404, "notFound", "Chess.com"))
        self.assertEqual(self.client.get("/api/player/Gamma", params={"platform": "icc"}).status_code, 400)
        self.fake.status = 429
        limited = self.load("Other")
        self.assertEqual((limited.status_code, limited.json()["code"]), (429, "rateLimit"))
        calls = len(self.fake.calls)
        self.assertEqual(self.load("Third").status_code, 429)
        self.assertEqual(len(self.fake.calls), calls)          # no request while limited


if __name__ == "__main__":
    unittest.main()
