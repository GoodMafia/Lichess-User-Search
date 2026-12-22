"""Stored, resumable loading of up to 5000 games against a fake Lichess."""

import os
from pathlib import Path
import tempfile
import time
import unittest
from unittest import mock

from fastapi.testclient import TestClient
import httpx

from dist.engine import sync
from server.app import app
from server.store import GameStore
from tests.fake_lichess import FakeLichess


class LoadingCase(unittest.TestCase):
    count = 600

    def setUp(self):
        self.lichess = FakeLichess(self.count)
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        env = mock.patch.dict(os.environ, {"LDA_CACHE": str(Path(folder.name) / "games.sqlite")})
        env.start()
        self.addCleanup(env.stop)
        self.client = None
        self.start()
        self.addCleanup(self.stop)

    def start(self):
        self.client = TestClient(app)
        self.client.__enter__()
        app.state.lichess = httpx.AsyncClient(base_url="https://lichess.org",
                                              transport=httpx.MockTransport(self.lichess))

    def stop(self):
        self.client.__exit__(None, None, None)

    def step(self, limit, speed="all", name="Alpha", view="summary"):
        return self.client.get(f"/api/player/{name}", params={"speed": speed, "max": str(limit), "view": view})

    def load(self, limit, speed="all", name="Alpha"):
        counts = []
        while True:
            response = self.step(limit, speed, name)
            self.assertEqual(response.status_code, 200, response.text)
            data = response.json()
            counts.append(data["count"])
            self.assertLess(len(counts), 60, counts)
            if data["done"]:
                return data, counts

    def expected(self, limit, speed=None):
        games = [g for g in self.lichess.history("alpha") if speed in (None, g["speed"])]
        return [g["id"] for g in games[-limit:]]

    def assert_exact(self, data, limit, speed=None):
        """The newest ``limit`` games, oldest first, no gaps and no repeats."""
        ids = [g["id"] for g in data["games"]]
        self.assertEqual(ids, self.expected(limit, speed))
        self.assertEqual(data["count"], len(ids))


class SizeTests(LoadingCase):
    count = 5600

    def test_sizes_from_50_to_5000(self):
        for limit in (50, 100, 500, 1000, 5000):
            with self.subTest(limit=limit):
                started = time.perf_counter()
                data, counts = self.load(limit)
                self.assert_exact(data, limit)
                self.assertEqual(counts, sorted(counts))
                print(f"\n    {limit}: {len(counts)} step(s), {time.perf_counter() - started:.1f} s", end="")
        report = self.client.post("/api/report", json={"kind": "dna", "username": "Alpha",
                                                       "source": {"key": data["key"]}, "options": {"window": 500}})
        self.assertEqual(report.status_code, 200, report.text)
        full = self.client.post("/api/report", json={"kind": "analyze", "username": "Alpha",
                                                     "source": {"key": data["key"]}, "options": {}})
        self.assertEqual(full.json()["total"], sum(g["speed"] == full.json().get("speed", "blitz") for g in data["games"]))


class ResumeTests(LoadingCase):
    def test_batches_are_small_and_sequential(self):
        data, counts = self.load(600)
        self.assertEqual(counts[:2], [100, 349])
        self.assertTrue(all(int(call["max"]) <= sync.BATCH for call in self.lichess.calls))
        self.assert_exact(data, 600)

    def test_timeout_in_the_middle_keeps_what_arrived(self):
        self.step(600)
        self.lichess.failures = [(120, httpx.ReadTimeout)]
        failed = self.step(600)
        self.assertEqual((failed.status_code, failed.json()["code"]), (504, "timeout"))
        saved = failed.json()["saved"]
        self.assertGreater(saved["count"], 200)
        self.assertFalse(saved["done"])
        before = len(self.lichess.calls)
        data, _ = self.load(600)
        self.assert_exact(data, 600)
        # It continued below the oldest saved game instead of starting over.
        self.assertIn("until", self.lichess.calls[before])
        oldest_saved = min(g["createdAt"] for g in self.lichess.history("alpha")
                           if g["id"] in {s["id"] for s in saved["games"]})
        self.assertEqual(int(self.lichess.calls[before]["until"]), oldest_saved + 1)

    def test_dropped_connection_on_the_first_batch(self):
        self.lichess.failures = [(40, httpx.RemoteProtocolError)]
        failed = self.step(300).json()
        self.assertEqual((failed["code"], failed["saved"]["count"]), ("network", 40))
        data, _ = self.load(300)
        self.assert_exact(data, 300)

    def test_server_errors_and_unavailable(self):
        self.step(400)
        for status in (500, 503):
            self.lichess.failures = [status]
            failed = self.step(400)
            self.assertEqual((failed.status_code, failed.json()["code"]), (502, "unavailable"))
            self.assertEqual(failed.json()["saved"]["count"], 100)
        self.assert_exact(self.load(400)[0], 400)

    def test_rate_limit_keeps_games_and_blocks_new_requests(self):
        self.step(400)
        self.lichess.failures = [429]
        failed = self.step(400)
        self.assertEqual((failed.status_code, failed.json()["params"]["seconds"] >= 60), (429, True))
        self.assertEqual(failed.json()["saved"]["count"], 100)
        calls = len(self.lichess.calls)
        self.assertEqual(self.step(400).status_code, 429)
        self.assertEqual(len(self.lichess.calls), calls)
        app.state.retry_at = 0
        self.assert_exact(self.load(400)[0], 400)

    def test_games_survive_a_restart_and_an_outage(self):
        data, _ = self.load(500)
        self.stop()
        self.start()
        calls = len(self.lichess.calls)
        again = self.step(500).json()
        self.assertEqual((again["done"], again["count"], len(self.lichess.calls)), (True, 500, calls))
        app.state.cache.ttl = -1          # profile no longer cached and Lichess is down
        self.lichess.status = 503
        failed = self.step(500).json()
        self.assertEqual((failed["code"], failed["saved"]["count"]), ("unavailable", 500))

    def test_larger_request_and_time_control_reuse_saved_games(self):
        self.load(200)
        calls = len(self.lichess.calls)
        data, _ = self.load(600)
        self.assert_exact(data, 600)
        self.assertTrue(all("until" in call for call in self.lichess.calls[calls:]))
        calls = len(self.lichess.calls)
        blitz, _ = self.load(150, "blitz")          # already covered by the all-speeds games
        self.assert_exact(blitz, 150, "blitz")
        self.assertEqual(len(self.lichess.calls), calls)
        rapid, _ = self.load(5000, "rapid")
        self.assert_exact(rapid, 5000, "rapid")

    def test_new_games_are_added_without_reloading(self):
        self.load(600)
        calls = len(self.lichess.calls)
        self.lichess.add_games("alpha", 7)
        with mock.patch.object(sync, "FRESH", -1):
            response = self.step(600).json()
        self.assertEqual(response["added"], 7)
        self.assertEqual(len(self.lichess.calls), calls + 1)
        self.assertIn("since", self.lichess.calls[-1])
        self.assert_exact(response, 600)

    def test_many_new_games_leave_no_gap(self):
        self.load(600)
        self.lichess.add_games("alpha", 730)
        with mock.patch.object(sync, "FRESH", 0):
            self.step(600)
        data, _ = self.load(600)
        self.assert_exact(data, 600)
        data, _ = self.load(1330)
        self.assert_exact(data, 1330)

    def test_short_history_finishes(self):
        data, counts = self.load(5000)
        self.assert_exact(data, 600)
        self.assertFalse(data["truncated"])
        calls = len(self.lichess.calls)
        self.assertTrue(self.step(5000).json()["done"])
        self.assertEqual(len(self.lichess.calls), calls)

    def test_report_revision_changes_with_new_batches(self):
        first = self.step(600).json()
        body = {"kind": "dna", "username": "Alpha", "source": {"key": first["key"]}, "options": {"window": 500}}
        self.assertEqual(self.client.post("/api/report", json=body).json()["n"], 100)
        second = self.step(600).json()
        self.assertNotEqual(first["rev"], second["rev"])
        self.assertEqual(self.client.post("/api/report", json=body).json()["n"], second["count"])


class StoreTests(unittest.TestCase):
    def test_damaged_file_and_expiry(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "library.sqlite"
            path.write_bytes(b"not a database" * 100)
            GameStore(str(path)).close()
        store = GameStore(":memory:", max_age=-1)
        store.expire("a")
        store.save("a", "all", [("g1", 1, "blitz", {"id": "g1"})], [])
        store.expire("a")
        self.assertEqual(store.count("a", None, 0), 0)
        store.close()


if __name__ == "__main__":
    unittest.main()
