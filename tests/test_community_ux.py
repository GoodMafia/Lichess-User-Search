"""Simple/Advanced views in a real browser against the server, with a mocked Lichess."""

import json
import unittest

import httpx

from server.app import app
from tests.page_bench import open_tab
from tests.synthetic import make_games
from tests import test_browser_e2e as e2e  # imported as a module, so its tests run only once

TABS = ("overview", "dna", "performance", "openings", "time", "compare", "wrapped")


@unittest.skipUnless(e2e.sync_playwright, "Playwright is not installed")
class CommunityUxTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        e2e.BrowserTests.setUpClass.__func__(cls)
        cls.calls = []

        def counted(request):
            cls.calls.append(request.url.path)
            return e2e.lichess(request)

        app.state.lichess = httpx.AsyncClient(base_url="https://lichess.org", transport=httpx.MockTransport(counted))

    def open(self, width=1280, games=True):
        page = self.browser.new_page(viewport={"width": width, "height": 850})
        self.addCleanup(page.close)
        self.errors = []
        page.on("pageerror", lambda error: self.errors.append(str(error)))
        page.goto(self.url)
        page.wait_for_selector(".app, .at-home .is-home")
        if games:
            page.fill("#username", "Modest")
            page.click("#search-button")
            page.wait_for_function("state.dataset && !document.querySelector('#search-button').disabled")
        return page

    def show(self, page, tab):
        open_tab(page, tab)
        page.wait_for_function("!document.querySelector('#tab-content .spinner')")

    def test_first_visit_is_simple_with_settings_folded(self):
        page = self.open(games=False)
        self.assertTrue(page.evaluate("isSimple()"))
        self.assertTrue(page.is_visible(".welcome"))
        self.assertTrue(page.is_visible("#search-button"))
        self.assertFalse(page.is_visible("#max-dd"))
        page.click(".options summary")
        self.assertTrue(page.is_visible("#max-dd"))
        page.click("#try-example")
        self.assertIn("Real games of DrNykterstein", page.inner_text("#content"))
        self.assertEqual(self.errors, [])

    def test_switching_views_by_keyboard_asks_lichess_nothing_and_is_remembered(self):
        page = self.open()
        self.assertFalse(page.is_visible(".welcome"))
        self.assertEqual(page.locator(".stat").count(), 3)
        before = len(self.calls)
        page.focus(".mode-switch [data-mode=advanced]")
        page.keyboard.press("Enter")
        page.wait_for_selector(".kpi")
        self.assertEqual(page.evaluate("document.activeElement.dataset.mode"), "advanced")
        self.assertEqual(len(self.calls), before)
        page.reload()  # the address keeps the player, so the same report opens again
        page.wait_for_selector(".app")
        self.assertEqual(page.get_attribute(".mode-switch [data-mode=advanced]", "aria-pressed"), "true")

    def test_every_tab_in_both_views_and_languages_at_four_widths(self):
        for width in (320, 390, 768, 1366):
            page = self.open(width)
            for language in ("en", "ru"):
                page.click(f"[data-lang={language}]")
                for mode in ("simple", "advanced"):
                    page.click(f".mode-switch [data-mode={mode}]")
                    for tab in TABS:
                        self.show(page, tab)
                        where = (width, language, mode, tab)
                        self.assertNotRegex(page.inner_text("#content"), r"undefined|NaN|\[object|\{\w+\}", where)
                        self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth - innerWidth"), 1, where)
                page.click(".mode-switch [data-mode=simple]")
            self.assertEqual(self.errors, [], width)

    def test_small_sample_names_no_strong_or_weak_opening(self):
        page = self.open()
        page.evaluate("state.report = { ...state.report, openings: state.report.openings.map("
                      "(x) => ({ ...x, n: 3, verdict: 'insufficient', gap: null })) }; render()")
        self.show(page, "openings")
        self.assertEqual(page.locator(".tag-sure, .tag-maybe").count(), 0)
        self.assertIn("Too few games", page.inner_text(".picks"))

    def test_links_to_the_detailed_view_and_png_export(self):
        page = self.open()
        self.show(page, "openings")
        page.click("[data-go='openings:advanced']")
        page.wait_for_selector("#opening-table table")
        page.click(".mode-switch [data-mode=simple]")
        for tab in ("dna", "wrapped"):
            self.show(page, tab)
            with page.expect_download() as download:
                page.click("[data-share=download]")
            self.assertGreater(download.value.path().stat().st_size, 20_000, tab)
        self.assertEqual(self.errors, [])


if __name__ == "__main__":
    unittest.main()
