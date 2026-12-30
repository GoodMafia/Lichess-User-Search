"""Real browser against the server with a mocked Lichess. Needs Playwright with Chromium (skipped without)."""

import asyncio
import json
import os
import socket
import struct
import threading
import time
import unittest
from unittest import mock

import httpx
import uvicorn

from server.app import app
from tests.page_bench import open_tab
from tests.synthetic import make_games

# The tests below read the detailed view; test_community_ux.py covers the default Simple one.
DETAILED = "localStorage.getItem('lda-mode') ?? localStorage.setItem('lda-mode', 'advanced')"

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None


def lichess(request):
    path = request.url.path
    name = path.rsplit("/", 1)[1]
    if path.startswith("/api/user/"):
        return httpx.Response(200, json={"id": name.lower(), "username": name, "perfs": {}})
    if path.startswith("/api/games/user/"):
        return httpx.Response(200, text="\n".join(map(json.dumps, make_games(name, 120, seed=len(name)))))
    return httpx.Response(200, json={"users": {}, "nbGames": 0})


@unittest.skipUnless(sync_playwright, "Playwright is not installed")
class BrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        env = mock.patch.dict(os.environ, {"LDA_CACHE": ":memory:"})
        env.start()
        cls.addClassCleanup(env.stop)
        sock = socket.socket()
        sock.bind(("127.0.0.1", 0))
        cls.url = f"http://127.0.0.1:{sock.getsockname()[1]}/"
        server = uvicorn.Server(uvicorn.Config(app, log_level="error"))
        thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        thread.start()
        while not server.started:
            time.sleep(0.05)
        cls.addClassCleanup(thread.join, 10)
        cls.addClassCleanup(setattr, server, "should_exit", True)
        app.state.lichess = httpx.AsyncClient(base_url="https://lichess.org", transport=httpx.MockTransport(lichess))
        playwright = sync_playwright().start()
        cls.addClassCleanup(playwright.stop)
        try:
            cls.browser = playwright.chromium.launch()
        except Exception as error:  # the browser binary may be missing
            raise unittest.SkipTest(f"Chromium is not available: {error}")
        cls.addClassCleanup(cls.browser.close)

    def test_time_control_switch_while_games_are_still_loading(self):
        gate, exports = threading.Event(), []
        history = make_games("Slowpoke", 700, seed=5)

        async def slow(request):
            if not request.url.path.startswith("/api/games/user/"):
                return lichess(request)
            query = request.url.params
            exports.append(query)
            if len(exports) > 2:  # the download stays unfinished until the test says so
                while not gate.is_set():
                    await asyncio.sleep(0.05)
            games = [g for g in history
                     if int(query.get("since", 0)) <= g["createdAt"] <= int(query.get("until", 10 ** 15))]
            return httpx.Response(200, text="\n".join(map(json.dumps, games[::-1][:int(query["max"])])))

        self.addCleanup(setattr, app.state, "lichess", app.state.lichess)
        self.addCleanup(gate.set)
        app.state.lichess = httpx.AsyncClient(base_url="https://lichess.org", transport=httpx.MockTransport(slow))
        page = self.browser.new_page()
        page.add_init_script(DETAILED)
        self.addCleanup(page.close)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(self.url)
        page.wait_for_selector(".app, .at-home .is-home")
        page.click(".options summary")
        page.fill("#username", "Slowpoke")
        page.click("#max-dd")
        page.click("#dd-list .dd-option >> text=1,000")
        page.click("#search-button")
        page.wait_for_selector("#mode", state="attached")

        def choose(label):
            page.click("#mode-dd")
            page.click(f"#dd-list .dd-option >> text={label}")

        choose("Rapid")
        page.wait_for_function("state.speed === 'rapid'")
        self.assertEqual(page.locator("#cancel").count(), 1, "the loading panel stays")
        self.assertTrue(page.is_disabled("#search-button"))
        choose("Bullet")  # without waiting: the next list may open while this one is computed
        choose("Rapid")
        page.wait_for_function("state.speed === 'rapid' && state.wantedSpeed === 'rapid'")
        gate.set()
        page.wait_for_function("!document.querySelector('#search-button').disabled")
        games, rapid, total, chosen = page.evaluate(
            "[state.games.length, state.games.filter(g => g.speed === 'rapid').length, state.report.total,"
            " document.querySelector('#mode').value]")
        self.assertEqual((games, total, chosen), (700, rapid, "rapid"))
        self.assertIn(f"{rapid} of {games} loaded games", page.inner_text(".profile-card"))
        self.assertEqual(errors, [])

    def test_languages_and_png_export(self):
        page = self.browser.new_page(accept_downloads=True, viewport={"width": 375, "height": 800})
        page.add_init_script(DETAILED)
        self.addCleanup(page.close)
        errors, downloads_of_games = [], []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("request", lambda r: "/api/player/" in r.url and downloads_of_games.append(r.url))
        page.goto(self.url)
        page.wait_for_selector(".app, .at-home .is-home")
        self.assertEqual(page.get_attribute("html", "lang"), "en")
        page.fill("#username", "Alpha")
        page.click("#search-button")
        page.wait_for_selector("#mode")
        open_tab(page, "compare")
        page.fill("#rival", "Bravo")
        page.click("#compare-form button[type=submit]")
        page.wait_for_selector("#comparison .share-actions")
        loaded = len(downloads_of_games)
        for tab in ("compare", "dna", "wrapped"):
            open_tab(page, tab)
            for lang, label in (("en", "Download PNG"), ("ru", "Скачать PNG")):
                page.click(f"[data-lang={lang}]")
                page.wait_for_selector(f"text={label}")
                with page.expect_download() as download:
                    page.click("[data-share=download]")
                with open(download.value.path(), "rb") as stream:
                    header = stream.read(24)
                self.assertEqual(header[:8], b"\x89PNG\r\n\x1a\n")
                self.assertEqual(struct.unpack(">II", header[16:24]), (2160, 2700) if tab == "compare" else (1080, 1350))
                overflow = page.evaluate("document.documentElement.scrollWidth - innerWidth")
                self.assertLessEqual(overflow, 0, (tab, lang))
        self.assertEqual(len(downloads_of_games), loaded, "switching the language must not reload games")
        page.reload()
        page.wait_for_selector(".app, .at-home .is-home")
        self.assertEqual(page.get_attribute("html", "lang"), "ru")
        self.assertEqual(errors, [])

    def test_dna_bars_are_visible(self):
        """A bar that exists in the markup but has no size is not a bar."""
        for width in (1366, 320):
            page = self.browser.new_page(viewport={"width": width, "height": 800})
            page.add_init_script(DETAILED)
            self.addCleanup(page.close)
            self.load_dna(page)
            sizes = page.eval_on_selector_all(".dna-metric .meter", """bars => bars.map(b => [
                b.getBoundingClientRect().height, b.getBoundingClientRect().width,
                b.querySelector('i')?.getBoundingClientRect().width ?? 0,
                getComputedStyle(b.querySelector('i') ?? b).backgroundColor !== getComputedStyle(b).backgroundColor])""")
            self.assertEqual(len(sizes), 8)          # consistency is a verdict, not a number
            for height, length, filled, distinct in sizes:
                if height > 16:  # a style trait is a rank of ten square squares
                    self.assertAlmostEqual(height, length / 10, delta=1.5)
                else:
                    self.assertGreaterEqual(height, 12)
                self.assertGreater(filled, 0)
                self.assertTrue(distinct)  # the filled part is not the colour of the empty one
            self.assertIn("/100", page.inner_text("[data-metric=aggression]"))
            self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth - innerWidth"), 0)

    def load_dna(self, page):
        page.goto(self.url)
        page.wait_for_selector(".app, .at-home .is-home")
        page.fill("#username", "Alpha")
        page.click("#search-button")
        page.wait_for_selector("#mode")
        page.wait_for_function("!document.querySelector('#search-button').disabled")  # no batch still arriving
        open_tab(page, "dna")
        page.wait_for_selector(".dna-metric")

    def open_games(self, name, viewport):
        page = self.browser.new_page(viewport=viewport)
        page.add_init_script(DETAILED)
        self.addCleanup(page.close)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(self.url)
        page.wait_for_selector(".app, .at-home .is-home")
        page.fill("#username", name)
        page.click("#search-button")
        page.wait_for_selector("#mode")
        page.wait_for_selector("#search-button:not([disabled])", state="attached")
        page.wait_for_selector("#feedback .ready", state="attached")
        return page, errors

    def test_themed_dropdowns(self):
        page, errors = self.open_games("Delta", {"width": 1366, "height": 800})
        value = lambda: page.evaluate("document.querySelector('#max').value")
        self.assertEqual(page.get_attribute("#max-dd", "role"), "combobox")
        self.assertEqual(page.get_attribute("#max-dd", "aria-label"), "Number of games")
        page.click(".options summary")
        page.focus("#max-dd")
        page.keyboard.press("ArrowDown")
        self.assertEqual(page.locator(".dd-pop [role=option]").count(), 5)
        self.assertEqual(page.inner_text(".dd-option[aria-selected=true]"), "300 games")
        page.keyboard.press("ArrowDown")
        page.keyboard.press("Escape")
        self.assertEqual(value(), "300")                      # Escape keeps the old value
        page.keyboard.press("Enter")
        page.keyboard.press("ArrowDown")
        page.keyboard.press(" ")
        self.assertEqual(value(), "500")
        page.keyboard.press("Enter")
        page.keyboard.press("Home")
        page.keyboard.press("Tab")                            # chooses and moves on
        self.assertEqual(value(), "100")  # the settings sit after Analyze, so focus moves past them
        self.assertNotEqual(page.evaluate("document.activeElement.id"), "max-dd")
        page.click("#max-dd")
        page.mouse.click(5, 500)
        self.assertTrue(page.locator(".dd-pop").is_hidden())
        # A filter behind a dropdown still redraws its view, and focus stays on it.
        open_tab(page, "dna")
        page.wait_for_selector("#dna-speed-dd")
        page.click("#dna-speed-dd")
        page.click(".dd-option >> nth=1")
        page.wait_for_function("document.querySelector('#dna-speed')?.value")
        page.wait_for_selector("#dna-speed-dd")
        page.wait_for_function("document.activeElement.id === 'dna-speed-dd'")
        # Every select on the page has its themed control, at the bottom edge too.
        page.set_viewport_size({"width": 320, "height": 600})
        page.evaluate("document.querySelector('#dna-window-dd').scrollIntoView({block: 'end'})")
        page.click("#dna-window-dd")
        box = page.locator(".dd-pop").bounding_box()
        self.assertGreaterEqual(min(box["x"], box["y"]), 0)
        self.assertLessEqual(box["x"] + box["width"], 320)
        self.assertLessEqual(box["y"] + box["height"], 600)
        self.assertEqual(page.evaluate("[...document.querySelectorAll('select')]"
                                       ".filter(s => !s.nextElementSibling?.matches('.dd')).length"), 0)
        self.assertEqual(errors, [])

    def test_finding_cards_and_matchup(self):
        page, errors = self.open_games("Echo", {"width": 390, "height": 800})
        open_tab(page, "dna")
        page.wait_for_selector(".finding")
        self.assertEqual(page.locator(".insight-card h3").all_inner_texts(),
                         ["What stands out", "What to work on"])
        self.assertGreater(page.locator(".characteristics .level-descriptive").count(), 0)
        open_tab(page, "compare")
        page.fill("#rival", "Foxtrot")
        page.click("#compare-form button[type=submit]")
        page.wait_for_selector(".matchup")
        # This mock sends no profile ratings: they come from the loaded games.
        self.assertIn("after the latest loaded game", page.inner_text(".matchup"))

        def percents():
            return [int(x.strip("<>%")) for x in page.locator(".mu-col strong").all_inner_texts()]

        for length in ("1", "3", "5", "10"):
            for color in ("white", "black", "random"):
                page.select_option("#mu-format", length)
                page.select_option("#mu-color", color)
                if len(percents()) == 3:
                    self.assertEqual(sum(percents()), 100)
        page.select_option("#mu-speed", "classical")
        self.assertIn("No forecast", page.inner_text(".matchup"))
        page.click("[data-lang=ru]")
        page.wait_for_function("document.querySelector('.matchup h3')?.innerText === 'Прогноз матча'")
        text = page.inner_text("#tab-content")
        for bad in ("undefined", "NaN", "[object", "Matchup Predictor"):
            self.assertNotIn(bad, text)
        self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth"), 390)
        self.assertEqual(errors, [])

    def test_explanations_by_mouse_keyboard_and_touch(self):
        for width, touch in ((1280, False), (375, True)):
            context = self.browser.new_context(viewport={"width": width, "height": 800}, has_touch=touch)
            context.add_init_script(DETAILED)
            self.addCleanup(context.close)
            page = context.new_page()
            errors, api = [], []
            page.on("pageerror", lambda error: errors.append(str(error)))
            self.load_dna(page)
            page.on("request", lambda r: "/api/" in r.url and api.append(r.url))
            for lang, heading in (("en", "What it shows"), ("ru", "Что показывает")):
                page.click(f"[data-lang={lang}]")
                page.wait_for_selector(".dna-metric")
                buttons = page.locator("button.info")
                self.assertEqual(buttons.count(), 9)
                for index in range(9):
                    button = buttons.nth(index)
                    tip = page.locator("#" + button.get_attribute("aria-controls"))
                    button.tap() if touch else button.click()
                    self.assertTrue(tip.is_visible())
                    self.assertIn(heading, tip.inner_text())
                    tip.locator("summary").click()
                    box = tip.bounding_box()
                    self.assertGreaterEqual(box["x"], 0)
                    self.assertGreaterEqual(box["y"], -1)
                    self.assertLessEqual(box["x"] + box["width"], width + 1)
                    self.assertLessEqual(box["y"] + box["height"], 801)
                    page.keyboard.press("Escape")
                    self.assertFalse(tip.is_visible())
                text = page.inner_text("#tab-content")
                for broken in ("undefined", "NaN", "null", "[object", "dna.", "tip.", "part.", "metric.", "archetype."):
                    self.assertNotIn(broken, text + page.locator("#tab-content").text_content(), (lang, broken))
                self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth - innerWidth"), 0)
            first = page.locator("button.info").first
            tip = page.locator("#tip-aggression")
            first.focus()
            page.keyboard.press("Enter")
            self.assertTrue(tip.is_visible())
            page.mouse.click(2, 100)  # outside (above the mobile bottom sheet)
            self.assertFalse(tip.is_visible())
            if not touch:
                first.hover()
                self.assertTrue(tip.is_visible())
                page.mouse.move(2, 2)
                tip.wait_for(state="hidden")
            self.assertEqual((errors, api), ([], []), "explanations must not request anything")

    def test_old_server_is_reported_instead_of_broken_results(self):
        page = self.browser.new_page()
        page.add_init_script(DETAILED)
        self.addCleanup(page.close)
        page.route("**/api/health", lambda route: route.fulfill(json={"status": "ok"}))
        page.goto(self.url)
        page.wait_for_selector(".app, .at-home .is-home")
        page.fill("#username", "Alpha")
        page.click("#search-button")
        page.wait_for_selector("text=old version")
        self.assertNotIn("undefined", page.inner_text("body"))


if __name__ == "__main__":
    unittest.main()
