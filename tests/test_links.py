"""Shareable links: URL parsing in the built page, and no downloads before a click. Lichess is blocked."""
from pathlib import Path
import unittest

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None

ROOT = Path(__file__).resolve().parents[1]
PAGE = (ROOT / "dist" / "index.html").as_uri()


@unittest.skipIf(sync_playwright is None, "Playwright is not installed")
class LinkTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        playwright = sync_playwright().start()
        cls.addClassCleanup(playwright.stop)
        try:
            cls.browser = playwright.chromium.launch()
        except Exception as error:
            raise unittest.SkipTest(f"Chromium unavailable: {error}")
        cls.addClassCleanup(cls.browser.close)

    def open(self, query):
        page = self.browser.new_page()
        self.addCleanup(page.close)
        self.requests = []
        page.route("http*://**", lambda route: route.abort())
        # Listen to requests themselves: routing does not see every fetch from a file page.
        page.on("request", lambda request: self.requests.append(request.url))
        page.goto(PAGE + query)
        return page

    def lichess(self):
        return [url for url in self.requests if "lichess.org/api" in url]

    def test_challenge_link_waits_for_the_visitor(self):
        """One name is an invitation: there is nothing to load until the visitor adds their own."""
        page = self.open("?compare=Danya-Chan_2009")
        page.wait_for_selector("#invite button")
        page.reload()
        page.wait_for_selector("#invite button")
        page.wait_for_timeout(300)
        self.assertEqual(self.lichess(), [])
        self.assertFalse(page.is_visible("#username"))  # one question at a time

    def test_player_link_starts_by_itself(self):
        page = self.open("?user=DrNykterstein&speed=blitz&games=500")
        page.wait_for_function("state.job")
        self.assertEqual(page.evaluate("[state.job.name, state.job.speed, state.job.max]"), ["DrNykterstein", "blitz", 500])
        self.assertEqual([page.input_value("#speed"), page.input_value("#max")], ["blitz", "500"])

    def test_two_player_link_starts_by_itself(self):
        page = self.open("?compare=Danya-Chan_2009,SergeyVoronChess&speed=blitz")
        page.wait_for_timeout(1500)  # requests are blocked here, so the load fails and offers a button
        self.assertTrue(any("Danya-Chan_2009" in url for url in self.lichess()), self.lichess())

    def test_bad_parameters_are_rejected(self):
        for query in ("?user=%3Cimg%20src=x%3E", "?user=", "?compare=a,b,c", "?compare=same,SAME", "?compare=%22,bob"):
            page = self.open(query)
            page.wait_for_selector(".app, .at-home .is-home")
            self.assertIn("not valid", page.inner_text(".feedback"), query)
            self.assertEqual(self.lichess(), [], query)

    def test_built_links_hold_only_public_choices(self):
        page = self.open("")
        link = page.evaluate("buildLink({user: 'a_b-1', speed: 'blitz', tab: 'dna'})")
        self.assertEqual(link, "https://goodmafia.github.io/Lichess-User-Search/dist/index.html?user=a_b-1&speed=blitz&tab=dna")
        self.assertTrue(page.evaluate("buildLink({compare: ['aa', 'bb']})").endswith("?compare=aa,bb"))

    def test_root_redirect_keeps_the_query(self):
        page = self.open("")
        page.goto((ROOT / "index.html").as_uri() + "?compare=DrNykterstein")
        page.wait_for_selector("#invite button")


if __name__ == "__main__":
    unittest.main()
