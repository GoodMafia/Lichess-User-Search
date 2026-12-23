"""The GitHub Pages mode in a real browser: Pyodide, IndexedDB, 429 and phone widths.

Lichess is mocked. Skipped unless LDA_STATIC_TESTS=1, because Pyodide is large:
it comes from the CDN, or from LDA_PYODIDE_DIR (an unpacked Pyodide 0.28 with its
micropip, packaging and chess wheels) when that is set.
"""

import functools
import http.server
import json
import os
from pathlib import Path
import threading
import unittest
from urllib.parse import parse_qsl, urlsplit

from tests.page_bench import open_tab
from tests.synthetic import make_games

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None

DIST = Path(__file__).resolve().parents[1] / "dist"
CORS = {"Access-Control-Allow-Origin": "*"}
HISTORY = make_games("Pages", 400, seed=11, speeds=("blitz", "bullet"))


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


@unittest.skipUnless(sync_playwright and os.environ.get("LDA_STATIC_TESTS") == "1",
                     "set LDA_STATIC_TESTS=1 (needs Playwright and Pyodide)")
class StaticPagesTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(DIST)))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        cls.addClassCleanup(server.shutdown)
        cls.url = f"http://127.0.0.1:{server.server_address[1]}/"
        playwright = sync_playwright().start()
        cls.addClassCleanup(playwright.stop)
        cls.browser = playwright.chromium.launch()
        cls.addClassCleanup(cls.browser.close)

    def open(self, width=1280):
        context = self.browser.new_context(viewport={"width": width, "height": 800})
        self.addCleanup(context.close)
        self.exports, self.limit_next = [], 0
        context.route("https://lichess.org/api/**", self.lichess)
        local = os.environ.get("LDA_PYODIDE_DIR")
        if local:
            files = {p.name: p for p in Path(local).rglob("*") if p.is_file()}

            def serve(route):
                path = files.get(route.request.url.split("/")[-1])
                if not path:
                    return route.fulfill(status=404, headers=CORS)
                kind = "application/wasm" if path.suffix == ".wasm" else "text/javascript"
                route.fulfill(body=path.read_bytes(), content_type=kind, headers=CORS)

            context.route("https://cdn.jsdelivr.net/**", serve)
        context.add_init_script("localStorage.getItem('lda-mode') ?? localStorage.setItem('lda-mode', 'advanced')")
        page = context.new_page()
        self.errors = []
        page.on("pageerror", lambda error: self.errors.append(str(error)))
        page.goto(self.url)
        page.wait_for_selector(".app, .at-home .is-home")
        return page

    def lichess(self, route):
        url = urlsplit(route.request.url)
        name = url.path.rsplit("/", 1)[1]
        if url.path.startswith("/api/user/"):
            return route.fulfill(json={"id": name.lower(), "username": name, "perfs": {}, "count": {}}, headers=CORS)
        query = dict(parse_qsl(url.query))
        self.exports.append(query)
        if self.limit_next:
            self.limit_next -= 1
            return route.fulfill(status=429, headers=CORS)
        speeds = query["perfType"].split(",")
        games = [g for g in HISTORY if g["speed"] in speeds
                 and int(query.get("since", 0)) <= g["createdAt"] <= int(query.get("until", 10 ** 15))]
        body = "".join(json.dumps(g) + "\n" for g in games[::-1][:int(query["max"])])
        route.fulfill(body=body, content_type="application/x-ndjson", headers=CORS)

    def load(self, page, count=300):
        page.fill("#username", "Pages")
        page.evaluate(f"document.querySelector('#max').value = '{count}'")
        page.click("#search-button")
        page.wait_for_selector("text=Loading complete", timeout=240_000)

    def test_simple_view_and_switching_download_nothing(self):
        page = self.open()
        self.load(page)
        page.click(".mode-switch [data-mode=simple]")
        page.wait_for_selector("#teaser h2", timeout=60_000)
        self.exports.clear()
        for mode in ("advanced", "simple"):
            page.click(f".mode-switch [data-mode={mode}]")
            for tab in ("openings", "time", "overview"):
                open_tab(page, tab)
        self.assertEqual(self.exports, [])
        self.assertEqual(self.errors, [])

    def test_saved_games_are_reused_and_can_be_cleared(self):
        page = self.open()
        self.load(page)
        self.assertTrue(self.exports)
        self.exports.clear()
        page.reload()  # the address keeps the player, the browser keeps the games
        page.wait_for_selector("text=Loading complete", timeout=240_000)
        self.assertEqual(self.exports, [])
        page.click(".options summary")
        page.click("#clear-cache")
        page.wait_for_selector("text=Saved games were removed")
        page.reload()
        page.wait_for_selector("text=Loading complete", timeout=240_000)
        self.assertTrue(self.exports)
        self.assertEqual(self.errors, [])

    def test_rate_limit_waits_and_does_not_hammer(self):
        page = self.open()
        self.limit_next = 1
        page.fill("#username", "Pages")
        page.click("#search-button")
        page.wait_for_selector("text=Retrying in", timeout=240_000)
        page.wait_for_timeout(5000)
        self.assertEqual(len(self.exports), 1)
        page.click("#cancel")

    def test_phone_widths_do_not_scroll_sideways(self):
        page = self.open(390)
        self.load(page)
        for width in (320, 390, 768, 1366):
            page.set_viewport_size({"width": width, "height": 800})
            for language in ("en", "ru"):
                page.click(f"[data-lang={language}]")
                for tab in ("overview", "dna", "performance", "openings", "time", "compare", "wrapped"):
                    open_tab(page, tab)
                    page.wait_for_timeout(300)
                    over = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
                    self.assertLessEqual(over, 1, (width, language, tab))
        self.assertEqual(self.errors, [])


if __name__ == "__main__":
    unittest.main()
