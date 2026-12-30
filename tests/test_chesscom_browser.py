"""The built page with both sites faked: search, links, a comparison across sites and errors.

Needs Playwright with Chromium (skipped without).
"""

import unittest

from tests.fake_chesscom import ChessCom
from tests.page_bench import open_page, open_tab, serve
from tests.synthetic import make_games

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None

WAIT = 60_000


def players():
    return {"alpha": make_games("Alpha", 120, seed=2)[::-1], "gamma": make_games("Gamma", 70, seed=4)[::-1]}


@unittest.skipUnless(sync_playwright, "Playwright is not installed")
class ChessComPageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server, cls.url = serve()
        cls.playwright = sync_playwright().start()
        cls.browser = cls.playwright.chromium.launch()

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()
        cls.server.shutdown()

    def open(self, **options):
        self.chesscom = ChessCom(players=("Gamma",), count=150)
        page, self.lichess = open_page(self.browser, players(), chesscom=self.chesscom, **options)
        self.addCleanup(page.context.close)
        page.goto(self.url)
        return page

    def search(self, page, name, site="chesscom"):
        page.click(f"button[data-platform={site}]")
        page.fill("#username", name)
        page.click("#search-button")

    def test_search_shows_the_site_and_keeps_it_in_the_link(self):
        page = self.open()
        self.search(page, "gamma")
        page.wait_for_selector(".ready", timeout=WAIT)
        self.assertTrue(page.inner_text(".profile-name").startswith("Gamma"))
        self.assertIn("Chess.com", page.inner_text(".profile-card"))
        self.assertIn("platform=chesscom", page.url)
        self.assertFalse(self.lichess.calls)
        open_tab(page, "coach")
        page.wait_for_selector(":is(#lead,#tab-content) a[href*='chess.com/game/live/']", timeout=WAIT)
        self.assertFalse(page.query_selector(":is(#lead,#tab-content) a[href*='lichess.org']:not([href*='/training/'])"))
        page.goto(self.url + "?user=gamma&platform=chesscom&tab=coach")
        page.wait_for_selector(".ready", timeout=WAIT)
        self.assertIn("Chess.com", page.inner_text(".profile-card"))
        self.assertFalse(self.lichess.calls)
        self.assertEqual(page.errors, [])

    def test_a_link_restores_the_time_control_of_the_section(self):
        page = self.open()
        page.goto(self.url + "?user=alpha&tab=coach")
        page.wait_for_selector(".ready", timeout=WAIT)
        page.wait_for_selector("#mode", state="attached", timeout=WAIT)
        first, second = page.evaluate("datasetSpeeds().slice(0, 2)")
        self.assertNotIn("view=", page.url)
        page.evaluate("(speed) => switchMode(speed)", second)
        page.wait_for_function("(speed) => state.speed === speed", arg=second)
        page.wait_for_function("(speed) => location.search.includes('view=' + speed)", arg=second)
        page.reload()  # what opening the copied link does
        page.wait_for_selector(".ready", timeout=WAIT)
        page.wait_for_function("(speed) => state.speed === speed", arg=second)
        self.assertEqual(page.evaluate("[state.tab, location.search.includes('view=')]"), ["coach", True])
        page.evaluate("(speed) => switchMode(speed)", first)
        page.wait_for_function("!location.search.includes('view=')")
        self.assertEqual(page.errors, [])

    def test_an_old_link_still_means_lichess(self):
        page = self.open()
        page.goto(self.url + "?user=gamma")
        page.wait_for_selector(".ready", timeout=WAIT)
        self.assertIn("Lichess", page.inner_text(".profile-card"))
        self.assertNotIn("platform=", page.url)
        self.assertFalse(self.chesscom.calls)
        self.assertEqual(page.errors, [])

    def test_one_name_on_two_sites_can_be_compared(self):
        page = self.open()
        page.goto(self.url + "?compare=Gamma,gamma&platform=chesscom&vs=lichess")
        page.click("#invite button[type=submit]") if page.query_selector("#invite") else None
        page.wait_for_selector(".duel", timeout=WAIT)
        text = page.inner_text("#comparison")
        self.assertIn("Chess.com", text)
        self.assertIn("Lichess", text)
        self.assertIn("separate systems", text)
        self.assertIn("vs=lichess", page.url)
        self.assertEqual(page.errors, [])

    def test_unknown_player_and_rate_limit(self):
        page = self.open()
        self.search(page, "nobody")
        page.wait_for_selector("#content [role=alert], .error", timeout=WAIT)
        self.assertIn("Chess.com", page.inner_text("body"))
        self.chesscom.status = 429
        self.search(page, "gamma")
        page.wait_for_function("document.body.innerText.includes('Chess.com asked us to slow down')", timeout=WAIT)
        self.assertEqual(page.errors, [])

    def test_russian_phone_screen(self):
        page = self.open(width=390, height=800, language="ru")
        self.search(page, "gamma")
        page.wait_for_selector(".ready", timeout=WAIT)
        self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth"), 390)
        self.assertEqual(page.errors, [])


if __name__ == "__main__":
    unittest.main()
