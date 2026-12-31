"""First visit, mobile navigation, filters and report shortcuts, without external calls."""
import unittest

from tests.page_bench import open_page, open_tab, serve, set_mode
from tests.synthetic import make_games

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None


@unittest.skipUnless(sync_playwright, "needs Playwright with Chromium")
class FirstVisitTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server, cls.url = serve()
        cls.addClassCleanup(server.server_close)
        cls.addClassCleanup(server.shutdown)
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.browser = pw.chromium.launch()
        cls.addClassCleanup(cls.browser.close)
        cls.players = {"alpha": make_games("Alpha", 240, seed=2)[::-1]}

    def visit(self, width=390, height=750):
        page, self.lichess = open_page(self.browser, self.players, width=width, height=height,
                                       language="ru", reduced_motion="reduce")
        self.addCleanup(page.context.close)
        self.addCleanup(lambda: self.assertEqual(page.errors, []))
        page.set_default_timeout(12000)
        page.goto(self.url)
        page.wait_for_selector(".at-home")
        return page

    def test_first_visit_and_short_screen(self):
        page = self.visit(320, 600)
        self.assertLessEqual(page.locator("#search-button").bounding_box()["y"] + 48, 540)
        page.locator("[data-goal=dna]").dispatch_event("click")
        self.assertTrue(page.is_visible("#goal-hint"))
        page.click("#goal-clear")
        self.assertEqual(page.evaluate("document.activeElement.id"), "username")
        page.locator("#example-shortcut").dispatch_event("click")
        open_tab(page, "coach")
        self.assertFalse(page.is_visible("#field"))
        page.click("#enter-name")
        self.assertEqual(page.evaluate("document.activeElement.id"), "username")
        page.set_viewport_size(dict(width=720, height=320))
        page.click("#nav-toggle")
        page.click("#tab-wrapped")
        self.assertTrue(page.is_visible("#enter-name"))
        self.assertFalse(self.lichess.calls)

    def test_filters_and_profile_paste(self):
        page = self.visit()
        page.evaluate("""() => {
            const data = new DataTransfer();
            data.setData("text/plain", "https://www.chess.com/member/Alpha");
            $('#username').dispatchEvent(new ClipboardEvent('paste', {clipboardData:data, bubbles:true}));
        }""")
        self.assertEqual(page.input_value("#username"), "Alpha")
        self.assertEqual(page.get_attribute("button[data-platform=chesscom]", "aria-pressed"), "true")
        page.click(".options summary")
        page.click("#filters-done")
        self.assertFalse(page.is_visible("#max-dd"))
        page.locator("[data-goal=compare]").dispatch_event("click")
        page.fill("#compare-me", "FirstUser")
        page.click("[data-lang=en]")
        self.assertEqual(page.input_value("#compare-me"), "FirstUser")
        self.assertFalse(page.locator("#compare-speed option[value=classical]").count())

    def test_direct_links_reset_and_sample(self):
        page = self.visit()
        page.fill("#username", "Alpha")
        page.click("#search-button")
        page.wait_for_function("state.dataset && !$('#search-button').disabled")
        open_tab(page, "openings")
        page.click("[data-go='openings:advanced']")
        page.wait_for_function("$('#opening-filter')?.getBoundingClientRect().top < innerHeight")
        page.fill("#opening-filter", "ZZZZZZ")
        self.assertFalse(page.locator(".opening-detail").count())
        page.click("#reset-openings")
        self.assertGreater(page.locator(".opening-detail").count(), 0)
        self.assertEqual(page.input_value("#opening-filter"), "")
        open_tab(page, "dna")
        page.wait_for_selector("#dna-window-dd")
        self.assertTrue(page.evaluate("""() => $('#dna-window').selectedOptions[0].textContent.includes(
            String(state.games.filter(g => g.speed === dnaSpeed()).length))"""))
        page.click("#report-index summary")
        page.locator("#report-index button").first.click()
        self.assertFalse(page.locator("#report-index details").evaluate("d => d.open"))
        open_tab(page, "time")
        page.click(".hour-list summary")
        self.assertEqual(page.locator(".hour-list li").count(), 24)
        open_tab(page, "performance")
        page.wait_for_selector(".rating-card")
        page.wait_for_selector(".section-title")
        for width in (320, 360, 390, 768):
            page.set_viewport_size(dict(width=width, height=720))
            self.assertTrue(page.evaluate("""() => $('#nav-toggle').getBoundingClientRect().right <=
                                              $('#mode-menu').getBoundingClientRect().left"""))
        set_mode(page, "simple")
        page.click("[data-go='performance:advanced']")
        page.wait_for_function("$('.section-title')?.getBoundingClientRect().top < innerHeight")

    def test_lab_entry_points(self):
        page = self.visit(320, 640)
        page.click("#lab-open")
        page.wait_for_selector("#lab-mine-title")
        self.assertEqual(page.locator("[data-door]").count(), 9)
        for game in ("who", "me", "multi", "crime", "chain", "fly", "stream", "survival"):
            page.click("#lab-menu")
            page.click(f"#lab-rank button[data-tool={game}]")
            self.assertEqual(page.get_attribute("#lab", "data-tool"), game)
            if game in ("me", "crime", "multi", "fly"):
                self.assertTrue(page.is_visible("#lab-add-name"))
            self.assertEqual(page.evaluate("document.documentElement.scrollWidth - innerWidth"), 0)
