"""API endpoints against a mocked Lichess (no network)."""

import json
import os
import unittest
from unittest import mock

from fastapi.testclient import TestClient
import httpx

from server import app as server_app
from server.app import app
from tests.synthetic import make_games


class ServerTests(unittest.TestCase):
    def setUp(self):
        self.calls = []
        self.status = 200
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
        self.calls.append((path, dict(request.url.params)))
        if self.status != 200:
            return httpx.Response(self.status)
        if path.startswith("/api/user/"):
            name = path.rsplit("/", 1)[1]
            return httpx.Response(200, json={"id": name.lower(), "username": name, "perfs": {}})
        if path.startswith("/api/games/user/"):
            games = make_games(path.rsplit("/", 1)[1], 60)
            return httpx.Response(200, text="\n".join(map(json.dumps, reversed(games))))
        return httpx.Response(200, json={"users": {"alpha": 1, "beta": 2}, "nbGames": 3})

    def load(self, name="Alpha", **params):
        return self.client.get(f"/api/player/{name}", params={"speed": "all", "max": "100", **params})

    def report(self, **body):
        return self.client.post("/api/report", json=body)

    def test_public_hardening(self):
        for path in ("/docs", "/redoc", "/openapi.json"):
            self.assertEqual(self.client.get(path).status_code, 404, path)
        self.assertEqual(self.client.get("/api/health").headers["x-content-type-options"], "nosniff")

    def test_heavy_requests_are_limited(self):
        app.state.heavy = server_app.MAX_HEAVY
        refused = self.report(kind="dna", username="Alpha")
        self.assertEqual((refused.status_code, refused.json()["code"]), (503, "busy"))
        self.assertEqual(self.client.get("/api/health").status_code, 200)
        app.state.heavy = 0
        self.assertNotEqual(self.report(kind="dna", username="Alpha").status_code, 503)
        self.assertEqual(app.state.heavy, 0)

    def test_download_is_cached_and_reports_reuse_it(self):
        first = self.load(view="summary").json()
        second = self.load(view="summary").json()
        self.assertEqual((first["cached"], second["cached"]), (False, True))
        self.assertEqual(len(self.calls), 2)  # profile + one batch
        self.assertEqual(set(first["games"][0]), {"id", "speed"})
        self.assertIn("rapid", self.calls[1][1]["perfType"])
        for kind in ("analyze", "dna", "wrapped"):
            response = self.report(kind=kind, username="Alpha", source={"key": first["key"]})
            self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(len(self.calls), 2)

    def test_compare_and_crosstable(self):
        a, b = self.load().json()["key"], self.load("Beta").json()["key"]
        response = self.report(kind="compare", username="Alpha", source={"key": a},
                               otherUsername="Beta", other={"key": b}, options={"window": 100})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["a"]["n"], response.json()["b"]["n"])
        self.assertEqual(self.client.get("/api/crosstable/Alpha/Beta").json()["nbGames"], 3)
        before = len(self.calls)
        games = self.client.get("/api/meetings/Alpha/Beta").json()["games"]
        self.assertEqual(self.client.get("/api/meetings/Alpha/Beta").json()["games"], games)  # from the cache
        self.assertEqual(len(self.calls), before + 1)
        response = self.report(kind="meetings", username="Alpha", source={"key": a},
                               otherUsername="Beta", other={"key": b}, options={"games": games})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(self.client.get("/api/meetings/Alpha/a").status_code, 400)

    def test_inline_games_and_errors(self):
        games = make_games("Alpha", 20)
        ok = self.report(kind="dna", username="Alpha", source={"games": games})
        self.assertEqual(ok.json()["n"], 20)
        self.assertEqual(self.report(kind="dna", username="Alpha", source={"key": "x"}).status_code, 410)
        self.assertEqual(self.report(kind="zzz", username="Alpha", source={"games": []}).status_code, 400)
        self.assertEqual(self.report(kind="dna", username="Alpha").status_code, 400)
        self.assertEqual(self.load(speed="chess960").status_code, 400)
        self.assertEqual(self.load(max="999999").status_code, 400)

    def test_rate_limit_and_missing_player(self):
        self.status = 404
        self.assertEqual(self.load("Nobody").status_code, 404)
        self.status = 429
        self.assertEqual(self.load("Busy").status_code, 429)
        count = len(self.calls)
        self.assertEqual(self.load("Other").status_code, 429)
        self.assertEqual(len(self.calls), count)  # no request while backing off


if __name__ == "__main__":
    unittest.main()
