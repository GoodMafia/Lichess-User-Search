"""What the statistics send, checked on the built page under its published address.

The Umami script is replaced by a stand-in that records every call; the real service is never asked.
"""

import json
import mimetypes
import re
import unittest
from urllib.parse import urlsplit

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None

from dist.engine.browser import call_engine
from tests.page_bench import DIST, Lichess, WORKER, open_tab, set_mode
from tests.synthetic import make_games
from tools.build import build

SITE = "https://goodmafia.github.io/Lichess-User-Search/dist/"
SCRIPT = "https://cloud.umami.is/script.js"
TEST_ID = "00000000-test-only-0000-000000000000"
STUB = """window.sent = JSON.parse(sessionStorage.sent || '[]');
window.umami = { track: (make) => { window.sent.push(make({ website: 'w', hostname: location.hostname, language: 'en', screen: '1x1',
  url: location.href, title: document.title, referrer: document.referrer })); sessionStorage.sent = JSON.stringify(window.sent); return Promise.resolve(); } };"""
READY = "state.job?.stage === 'complete' && !document.querySelector('#tab-content .spinner')"


@unittest.skipIf(sync_playwright is None, "Playwright is not installed")
def set_theme(page, choice):
    page.click("#settings-open")
    page.click(f"#set-theme [value={choice}]")
    page.click("#settings-close")


class AnalyticsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        empty = "const UMAMI_WEBSITE_ID = '';"
        page = build()
        cls.plain = page
        # The ID in the sources may be empty or real; the test always uses its own.
        cls.page, found = re.subn(r"const UMAMI_WEBSITE_ID = '[^']*';", f"const UMAMI_WEBSITE_ID = '{TEST_ID}';", page)
        cls.off = re.sub(r"const UMAMI_WEBSITE_ID = '[^']*';", empty, page)
        assert found == 1
        playwright = sync_playwright().start()
        cls.addClassCleanup(playwright.stop)
        try:
            cls.browser = playwright.chromium.launch()
        except Exception as error:
            raise unittest.SkipTest(f"Chromium is not available: {error}")
        cls.addClassCleanup(cls.browser.close)
        cls.players = {name.lower(): make_games(name, 120, seed=seed)[::-1] for name, seed in (("Secret-Alice", 1), ("Secret-Bob", 2))}

    def open(self, query="", *, html=None, script="ok", human=True, url=SITE, referrer=None):
        context = self.browser.new_context(accept_downloads=True)
        self.addCleanup(context.close)
        self.requests, html = [], html or self.page

        def site(route):
            path = urlsplit(route.request.url).path
            if path.endswith("/__engine"):
                message = json.loads(route.request.post_data)
                answer = json.loads(call_engine(message["method"], json.dumps(message["args"])))
                return route.fulfill(json={"id": message["id"], **answer})
            if path.endswith(("/", "/index.html")):
                return route.fulfill(body=html, content_type="text/html")
            file = DIST / path.split("/dist/")[-1]
            if not file.is_file():
                return route.fulfill(status=404)
            route.fulfill(body=file.read_bytes(), content_type=mimetypes.guess_type(file.name)[0] or "application/octet-stream")

        def umami(route):
            self.requests.append(route.request.url)
            if script == "blocked":
                return route.abort()
            route.fulfill(body=STUB, content_type="application/javascript")

        context.route("**/*", lambda route: route.abort())
        context.route("https://lichess.org/**", Lichess(self.players))
        context.route(re.compile(r"^(https|http)://(goodmafia\.github\.io|example\.test)/"), site)
        context.route(SCRIPT, umami)
        context.add_init_script(WORKER + ("Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false });" if human else ""))
        page = context.new_page()
        page.errors = []
        page.on("pageerror", lambda error: page.errors.append(str(error)))
        page.goto(url + query, referer=referrer)
        return page

    def sent(self, page):
        return page.evaluate("window.sent || []")

    def events(self, page):
        return [(e.get("name", "pageview"), e.get("data", {})) for e in self.sent(page)]

    def analyze(self, page, name="Secret-Alice"):
        page.fill("#username", name)
        page.click("#search-button")
        page.wait_for_function(READY)

    def test_real_actions_send_each_event_once_without_names(self):
        page = self.open()
        page.wait_for_function("window.sent?.length === 1")
        self.analyze(page)
        for tab in ("dna", "performance", "openings", "overview", "dna"):
            open_tab(page, tab)
        page.wait_for_selector("[data-share=download]")
        with page.expect_download():
            page.click("[data-share=download]")
        page.wait_for_function("window.sent.length === 4")
        set_mode(page, "advanced")
        set_mode(page, "advanced")
        page.click("[data-lang=ru]")
        page.click("[data-lang=ru]")
        set_theme(page, "light")
        open_tab(page, "wrapped")
        page.wait_for_selector("[data-share=download]")
        with page.expect_download():
            page.click("[data-share=download]")
        open_tab(page, "compare")
        page.fill("#rival", "Secret-Bob")
        page.click("#compare-form [type=submit]")
        page.wait_for_selector(".duel")
        open_tab(page, "overview")
        open_tab(page, "compare")  # drawn again from memory: nothing new to report
        page.wait_for_selector(".duel")
        page.wait_for_timeout(300)
        self.assertEqual(self.events(page), [
            ("pageview", {}),
            ("analysis_started", {"type": "player"}),
            ("analysis_completed", {"type": "player"}),
            ("dna_exported", {}),
            ("mode_changed", {"mode": "advanced"}),
            ("language_changed", {"language": "ru"}),
            ("theme_changed", {"theme": "light"}),
            ("wrapped_exported", {}),
            ("comparison_completed", {}),
        ])
        self.assertIn("compare=", page.url)
        self.assertNotIn("secret", json.dumps(self.sent(page)).lower())
        self.assertEqual({e["url"] for e in self.sent(page)}, {"/Lichess-User-Search/dist/"})
        self.assertEqual(len(self.requests), 1)
        self.assertEqual(page.errors, [])

    def test_a_link_with_names_sends_no_names_and_failures_send_a_code(self):
        page = self.open("?user=secret-alice&tab=openings", referrer="https://example.org/private/page?q=secret")
        page.wait_for_function(READY)
        page.fill("#username", "Secret-Nobody")
        page.click("#search-button")
        page.wait_for_function("window.sent.some((e) => e.name === 'analysis_failed')")
        sent = self.sent(page)
        self.assertNotIn("secret", json.dumps(sent).lower())
        self.assertEqual(sent[0]["referrer"], "https://example.org/")
        self.assertEqual([e.get("name", "pageview") for e in sent],
                         ["pageview", "analysis_started", "analysis_completed", "analysis_started", "analysis_failed"])
        self.assertRegex(sent[-1]["data"]["reason"], r"^[A-Za-z_]{1,40}$")

    def test_scout_is_an_analysis_of_its_own_type(self):
        page = self.open("?scout=Secret-Bob")
        page.wait_for_function("window.sent?.some((e) => e.name === 'analysis_completed')")
        self.assertEqual(self.events(page)[1:], [("analysis_started", {"type": "scout"}), ("analysis_completed", {"type": "scout"})])
        self.assertNotIn("secret", json.dumps(self.sent(page)).lower())

    def test_the_site_works_when_the_service_is_unreachable(self):
        page = self.open(script="blocked")
        self.analyze(page)
        set_theme(page, "light")
        self.assertEqual(len(self.requests), 1)
        self.assertEqual(page.errors, [])

    def test_nothing_is_requested_without_an_id_or_off_the_published_site(self):
        for options in ({"html": self.off}, {"human": False}, {"url": "https://example.test/dist/"}):
            with self.subTest(options=list(options)):
                page = self.open(**options)
                self.analyze(page)
                set_theme(page, "light")
                self.assertEqual((self.requests, page.errors), ([], []))


if __name__ == "__main__":
    unittest.main()
