"""Failures of Lichess, the queue and the cache (no network)."""

import asyncio
import os
from pathlib import Path
import tempfile
import time
from types import SimpleNamespace
import unittest

import httpx

from server.app import RequestError, _lichess_turn, app
from server.cache import Cache
from tests.test_v1_server import ServerTests


class FailureTests(ServerTests):
    """Reuses the mocked server; inherited tests are switched off below."""

    def fail_with(self, handler):
        app.state.lichess = httpx.AsyncClient(base_url="https://lichess.org", transport=httpx.MockTransport(handler))

    def assert_code(self, response, status, code):
        self.assertEqual((response.status_code, response.json()["code"]), (status, code), response.text)

    def test_health_is_registered_once(self):
        self.assertEqual(sum(getattr(r, "path", "") == "/api/health" for r in app.routes), 1)

    def test_invalid_input(self):
        self.assert_code(self.load("bad name"), 400, "username")
        self.assert_code(self.load("a" * 31), 400, "username")
        self.assert_code(self.load(max="-1"), 400, "gameCount")
        self.assert_code(self.client.get("/api/progress/x?max=10"), 400, "username")
        self.assertEqual(self.calls, [])

    def test_unreachable_and_slow_lichess(self):
        def offline(request):
            raise httpx.ConnectError("offline", request=request)

        def slow(request):
            raise httpx.ReadTimeout("slow", request=request)

        self.fail_with(offline)
        self.assert_code(self.load(), 502, "network")
        self.fail_with(slow)
        self.assert_code(self.load(), 504, "timeout")
        self.fail_with(lambda request: httpx.Response(503))
        self.assert_code(self.load(), 502, "unavailable")
        self.assertEqual(app.state.waiting, 0)
        self.assertEqual(app.state.progress, {})
        self.assertFalse(app.state.lichess_lock.locked())

    def test_damaged_export(self):
        def handler(request):
            if request.url.path.startswith("/api/user/"):
                return httpx.Response(200, json={"id": "alpha", "username": "Alpha"})
            return httpx.Response(200, text='{"id": "cut off')

        self.fail_with(handler)
        response = self.load()
        self.assert_code(response, 502, "corrupted")
        self.assertEqual(response.json()["profile"]["username"], "Alpha")

    def test_rate_limit_says_how_long(self):
        self.fail_with(lambda request: httpx.Response(429, headers={"Retry-After": "90"}))
        response = self.load()
        self.assert_code(response, 429, "rateLimit")
        self.assertTrue(80 <= response.json()["params"]["seconds"] <= 91)

    def test_progress_is_idle_without_a_download(self):
        self.assertEqual(self.client.get("/api/progress/Alpha?speed=all&max=100").json(), {"stage": "idle"})


for name in [n for n in vars(ServerTests) if n.startswith("test_")]:
    setattr(FailureTests, name, None)
del ServerTests


class QueueTests(unittest.IsolatedAsyncioTestCase):
    async def test_disconnected_caller_leaves_the_queue(self):
        state = SimpleNamespace(waiting=0, lichess_lock=asyncio.Lock())

        async def gone():
            return True

        request = SimpleNamespace(app=SimpleNamespace(state=state), is_disconnected=gone)
        await state.lichess_lock.acquire()
        with self.assertRaises(RequestError) as caught:
            async with _lichess_turn(request):
                self.fail("must not get a turn")
        self.assertEqual((caught.exception.code, state.waiting), ("cancelled", 0))
        state.lichess_lock.release()
        await asyncio.sleep(0)
        self.assertFalse(state.lichess_lock.locked())


class CacheTests(unittest.TestCase):
    def test_expiry_and_size_limit(self):
        cache = Cache(":memory:", ttl=60, max_entries=2)
        for key in "abc":
            cache.put(key, {"k": key})
            time.sleep(0.02)
        self.assertIsNone(cache.get("a"))
        self.assertEqual(cache.get("c")[0], {"k": "c"})
        cache.ttl = -1
        self.assertIsNone(cache.get("c"))
        cache.close()

    def test_damaged_file_falls_back_to_memory(self):
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "games.sqlite")
            Path(path).write_bytes(b"not a database" * 100)
            with self.assertLogs("server.cache", "WARNING"):
                cache = Cache(path)
            cache.put("k", 1)
            self.assertEqual(cache.get("k")[0], 1)
            cache.close()


if __name__ == "__main__":
    unittest.main()
