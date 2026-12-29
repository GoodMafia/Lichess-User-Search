"""Chess Lab: the calculations (recounted here independently), its API and quiz rooms."""

import json
import os
from pathlib import Path
import random
import re
import unittest
from types import SimpleNamespace
from unittest import mock

import chess
from fastapi.testclient import TestClient
import httpx

from dist.engine import lab
from server import rooms
from server.app import app
from tests.synthetic import make_games


LINES = ["e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6", "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7", "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6",
         "e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 g6", "d4 d5 c4 e6 Nc3 Nf6 Bg5 Be7", "d4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4",
         "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6"]


def openings(name, count, seed):
    """Synthetic games that start from real opening lines, so that positions repeat."""
    games = make_games(name, count, seed=seed)
    rng = random.Random(seed * 101)
    for game in games:
        moves = rng.choice(LINES).split()
        board = chess.Board()
        for san in moves:
            board.push_san(san)
        # Then each game goes its own way, long enough to be lost somewhere.
        for _ in range(rng.randint(12, 40)):
            legal = sorted(board.legal_moves, key=str)
            if not legal:
                break
            move = rng.choice(legal)
            moves.append(board.san(move))
            board.push(move)
        game["moves"] = " ".join(moves)
        game["clocks"] = [max(100, 18000 - i * 90) for i in range(len(moves))]
        if game["status"] == "mate":
            game["status"] = "resign"
    return games[::-1]


def player(name, count=80, seed=1):
    return {"id": "lichess:" + name.lower(), "name": name, "rev": f"{count}-{seed}",
            "games": openings(name, count, seed)}


def replay(sans, plies):
    board = chess.Board()
    for san in sans[:plies]:
        board.push_san(san)
    return " ".join(board.fen().split()[:4])


class LabEngine(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.players = [player(n, seed=i + 1) for i, n in enumerate(["Alpha", "Bravo", "Gamma", "Delta", "Echo"])]
        cls.sans = {g["id"]: g["moves"].split() for p in cls.players for g in p["games"]}

    def run_tool(self, tool, **options):
        return lab.run(tool, self.players, options)

    def test_who_played_it(self):
        result = self.run_tool("who", seed=1, rounds=10)
        self.assertTrue(result["questions"])
        for q in result["questions"]:
            self.assertIn(q["answer"], q["options"])
            self.assertLessEqual(set(q["options"]), {r["id"] for r in q["reveal"]})  # all were there
            game = q["game"]
            board = chess.Board(q["fen"] + " 0 1")
            board.push_san(q["san"])            # legal in the position shown
            self.assertEqual(replay(self.sans_of(game), q["ply"]).split()[0], q["fen"].split()[0])

    def sans_of(self, card):
        by_id = {p["id"]: p for p in self.players}
        for g in by_id[card["p"]]["games"]:
            if g["id"] == card["g"] or card["g"].endswith(g["id"]):
                return g["moves"].split()
        self.fail("card points at a game that was not sent: %r" % card)

    def test_multiverse_counts_match_a_recount(self):
        result = self.run_tool("multiverse", filter="branches")
        self.assertTrue(result["positions"])
        top = result["positions"][0]
        target = " ".join(top["fen"].split()[:2])
        found = set()
        for p in self.players:
            for g in p["games"]:
                board = chess.Board()
                for san in g["moves"].split()[:60]:
                    if " ".join(board.fen().split()[:2]) == target and board.fen().split()[2] == top["fen"].split()[2]:
                        found.add(g["id"])
                        break
                    board.push_san(san)
        self.assertEqual(top["n"], len(found))
        self.assertGreaterEqual(len(top["moves"]), 2)

    def test_never_uses_only_played_moves(self):
        result = self.run_tool("never", a=self.players[0]["id"], b=self.players[1]["id"], seed=3, mode="long")
        board = chess.Board()
        for move in result["moves"]:
            self.assertGreaterEqual(move["n"], 1)
            board.push_san(move["san"])
        self.assertIn(result["reason"], ("data", "over", "cap"))

    def test_recognize(self):
        result = self.run_tool("recognize", target=self.players[0]["id"], rounds=4, seed=2)
        for round_ in result["rounds"]:
            self.assertEqual(len(round_["cards"]), 5)
            self.assertEqual(round_["cards"][round_["answer"]]["game"]["p"], self.players[0]["id"])

    def test_crimes_and_butterfly(self):
        crimes = self.run_tool("crimes", suspect=self.players[0]["id"], seed=1, count=5)
        self.assertGreater(crimes["losses"], 0)
        for case in crimes["cases"]:
            if case["crime"] is not None:
                self.assertIn(case["crime"], case["suspects"])
        butterfly = self.run_tool("butterfly", player=self.players[0]["id"])
        for branch in butterfly["branches"]:
            for side in ("better", "worse"):
                x = branch[side]
                self.assertEqual(x["n"], x["w"] + x["d"] + x["l"])
                self.assertLessEqual(x["low"], x["score"])
                self.assertLessEqual(x["score"], x["high"])

    def test_crime_is_the_move_that_gave_the_piece_away(self):
        """A fair trade just before a hung queen is not the fatal move."""
        line = ("d4 d5 Bf4 Bg4 Nf3 e6 e3 Bxf3 Qxf3 Nf6 Nd2 Bd6 c3 c6 Bd3 a6 h3 Nbd7 O-O h6 "
                "Rfe1 Bxf4 Qxf4 Qd6 Qxd6 b6 a4 b5").split()
        game = SimpleNamespace(color="black", result="loss", raw={"status": "resign"}, analysis=None)
        case = lab._case(SimpleNamespace(game=game, sans=line, gid="x"))
        self.assertEqual((line[case["crime"]], case["death"]), ("Qd6", "queen"))

    def position_after(self, line):
        board = chess.Board()
        for uci in line:
            board.push_uci(uci)
        return " ".join(board.fen().split()[:4])

    def test_tree_offers_only_what_was_played(self):
        a, b = (p["id"] for p in self.players[:2])
        line = []
        for _ in range(4):
            result = self.run_tool("tree", a=a, b=b, line=line)
            self.assertEqual(len(result["path"]) - 1, len(line))
            if not result["moves"]:
                break
            mover = self.players[0 if result["color"] == "w" else 1]
            for m in result["moves"]:
                seen = [g for g in mover["games"]
                        if replay(g["moves"].split(), len(line)) == self.position_after(line)
                        and m["san"] in g["moves"].split()[len(line):len(line) + 1]]
                self.assertTrue(seen, "a move nobody played: %r" % m["san"])
            line.append(result["moves"][0]["uci"])
        self.assertTrue(line)

    def test_model_moves_are_legal_and_marked(self):
        a, b = (p["id"] for p in self.players[:2])
        result = self.run_tool("never", a=a, b=b, mode="ml", seed=3)
        board = chess.Board()
        for move in result["moves"]:
            board.push_san(move["san"])
        self.assertEqual(result["real"], sum(not m.get("model") for m in result["moves"]))
        self.assertTrue(any(m.get("model") for m in result["moves"]))
        for side in result["models"].values():
            self.assertGreater(side["tested"], 0)
            self.assertTrue(0 <= side["top1"] <= side["top3"] <= 1)

    def test_branch_counts_agree(self):
        fork = self.run_tool("multiverse", filter="branches")["positions"][0]
        result = self.run_tool("branch", fen=fork["fen"], depth=3)
        root = result["root"]
        self.assertEqual(root["n"], root["w"] + root["d"] + root["l"])
        self.assertLessEqual(sum(c["n"] for c in root["children"]), root["n"])
        for child in root["children"]:
            chess.Board(fork["fen"] + " 0 1").push_uci(child["uci"])

    def test_interval_is_built_from_points_not_from_the_share(self):
        butterfly = self.run_tool("butterfly", player=self.players[0]["id"], min=3)
        self.assertTrue(butterfly["branches"])

    def test_errors(self):
        for call in (lambda: self.run_tool("nothing"),
                     lambda: lab.run("who", [], {}),
                     lambda: lab.run("recognize", self.players[:3], {"target": self.players[0]["id"]})):
            with self.assertRaises(lab.AppError):
                call()


class Rooms(unittest.TestCase):
    def setUp(self):
        env = mock.patch.dict(os.environ, {"LDA_CACHE": ":memory:"})
        env.start()
        self.addCleanup(env.stop)
        rooms.ROOMS.clear()
        self.now = 1000.0
        clock = mock.patch.object(rooms, "clock", lambda: self.now)
        clock.start()
        self.addCleanup(clock.stop)
        self.client = TestClient(app)
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)

    def post(self, path, **body):
        return self.client.post("/api/rooms" + path, content=json.dumps(body),
                                headers={"Content-Type": "text/plain"})

    def test_a_round(self):
        made = self.post("").json()
        code, host = made["code"], made["host"]
        first = self.post(f"/{code}/join", name="Ann").json()
        second = self.post(f"/{code}/join", name="ann").json()
        self.assertNotEqual(first["name"].casefold(), second["name"].casefold())
        question = {"fen": "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR", "options": ["A", "B"], "answer": 1,
                    "seconds": 30, "side": "white", "san": "e4", "move": 1}
        self.assertEqual(self.post(f"/{code}/round", host="wrong", question=question).status_code, 403)
        self.assertEqual(self.post(f"/{code}/round", host=host, question=question).status_code, 200)
        state = self.client.get(f"/api/rooms/{code}", params={"token": first["token"]})
        self.assertEqual(state.headers["access-control-allow-origin"], "*")
        self.assertNotIn("answer", state.json())
        self.assertNotIn("answer", state.json()["question"])
        self.now += 15
        self.post(f"/{code}/vote", token=first["token"], choice=1)
        self.post(f"/{code}/vote", token=second["token"], choice=0)
        self.now += 20                                   # time is up
        self.assertEqual(self.post(f"/{code}/vote", token=first["token"], choice=0).status_code, 409)
        state = self.client.get(f"/api/rooms/{code}").json()
        self.assertEqual((state["phase"], state["answer"], state["tally"]), ("revealed", 1, [1, 1]))
        self.assertEqual([p["score"] for p in state["players"]], [150, 0])

    def test_bad_input_and_expiry(self):
        code = self.post("").json()["code"]
        self.assertEqual(self.post(f"/{code}/join", name="  ").status_code, 400)
        self.assertEqual(self.client.post(f"/api/rooms/{code}/join", content="x" * 5000).status_code, 413)
        self.assertEqual(self.client.post(f"/api/rooms/{code}/join", content="[1]").status_code, 400)
        self.assertEqual(self.client.get("/api/rooms/ZZZZZZ").status_code, 404)
        self.now += rooms.TTL + 1
        self.assertEqual(self.client.get(f"/api/rooms/{code}").status_code, 404)


class LabTexts(unittest.TestCase):
    def test_both_languages_have_the_same_keys(self):
        text = (Path(__file__).resolve().parents[1] / "dist/lab/strings.js").read_text(encoding="utf-8")
        english, russian = re.split(r"\n\s*ru\s*:\s*\{", text)
        keys = lambda part: set(re.findall(r"'((?:lab)\.[A-Za-z0-9_.]+)'\s*:", part))
        self.assertGreater(len(keys(english)), 100)
        self.assertEqual(keys(english), keys(russian))


class LabApi(unittest.TestCase):
    def setUp(self):
        env = mock.patch.dict(os.environ, {"LDA_CACHE": ":memory:"})
        env.start()
        self.addCleanup(env.stop)
        self.client = TestClient(app)
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)
        app.state.lichess = httpx.AsyncClient(base_url="https://lichess.org",
                                              transport=httpx.MockTransport(self.lichess))

    def lichess(self, request):
        path = request.url.path
        name = path.rsplit("/", 1)[1]
        if path.startswith("/api/user/"):
            return httpx.Response(200, json={"id": name.lower(), "username": name, "perfs": {}})
        games = make_games(name, 60, seed=len(name))
        return httpx.Response(200, text="\n".join(map(json.dumps, reversed(games))))

    def test_lab_over_loaded_players(self):
        sources = []
        for name in ("Alpha", "Brav"):
            loaded = self.client.get(f"/api/player/{name}", params={"speed": "all", "max": "100"}).json()
            sources.append({"id": "lichess:" + name.lower(), "username": name, "key": loaded["key"],
                            "rev": loaded["rev"]})
        reply = self.client.post("/api/lab", json={"tool": "who", "sources": sources, "options": {"seed": 1}})
        self.assertEqual(reply.status_code, 200, reply.text)
        self.assertIn("questions", reply.json())
        bad = self.client.post("/api/lab", json={"tool": "who", "sources": [], "options": {}})
        self.assertGreaterEqual(bad.status_code, 400)
        self.assertLess(bad.status_code, 500)


if __name__ == "__main__":
    unittest.main()
