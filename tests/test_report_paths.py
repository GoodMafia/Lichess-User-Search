"""Regression tests for a returning reader and the most useful first-report paths."""
import unittest

from tests.page_bench import open_page, open_tab, serve, set_mode
from tests.synthetic import make_games

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None


@unittest.skipUnless(sync_playwright, "requires Playwright and Chromium")
class ReportPaths(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server, cls.url = serve()
        cls.addClassCleanup(server.server_close)
        cls.addClassCleanup(server.shutdown)
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.browser = pw.chromium.launch()
        cls.addClassCleanup(cls.browser.close)
        cls.players = {name.lower(): make_games(name, 300, seed=i)[::-1]
                       for i, name in enumerate(("Daniil", "Rival"))}

    def visit(self, load=True):
        p, self.api = open_page(self.browser, self.players, width=375, height=800,
                                language="ru", reduced_motion="reduce")
        self.addCleanup(p.context.close)
        self.addCleanup(lambda: self.assertEqual(p.errors, []))
        p.set_default_timeout(20000)
        p.add_init_script("window.LDA_RETRY_SECONDS=[]")
        p.goto(self.url)
        p.wait_for_selector(".at-home")
        if load:
            p.fill("#username", "https://lichess.org/@/Daniil")
            p.click("#search-button")
            p.wait_for_selector(".color-breakdown")
        return p

    def test_speed_color_and_rating(self):
        p = self.visit()
        self.assertEqual(p.locator(".color-breakdown>div").count(), 2)
        open_tab(p, "performance")
        p.wait_for_selector(".score-insight")
        self.assertEqual(p.locator(".speed-row").count(), 3)
        self.assertTrue(p.evaluate("""() => speedSummaryNote({speedSummary:[
          {score:.96, low:null, high:null}, {score:.46, low:0, high:.7}
        ]}).includes(t('ux.low'))"""))
        self.assertEqual(p.evaluate("""() => speedSummaryNote({speedSummary:[
          {score:.6, low:.2, high:.7}, {score:.6, low:0, high:.7}
        ]})"""), "")
        p.click('[data-go="performance:advanced"]')
        p.wait_for_selector("#prediction strong")
        entry = p.locator(".rating-input input[type=number]").last
        entry.fill("2045")
        p.wait_for_function("state.scenario.opponentRating===2045")
        self.assertEqual(p.input_value('[data-scenario=opponentRating]'), "2045")
        entry.fill("4030")
        entry.blur()
        self.assertEqual(entry.input_value(), "2045")
        p.press('[data-scenario=opponentRating]', 'ArrowLeft')
        self.assertEqual(entry.input_value(), "2044")
        p.click("#reset-scenario")
        self.assertNotEqual(entry.input_value(), "2044")
        self.assertTrue(p.evaluate("document.activeElement.id==='reset-scenario'"))

    def test_forecast_and_export(self):
        p = self.visit()
        open_tab(p, "compare")
        p.fill("#rival", "Rival")
        p.press("#rival", "Enter")
        p.click("#open-match")
        p.wait_for_function("document.activeElement.id==='cmp-forecast-title'")
        self.assertTrue(p.evaluate("$('#cmp-forecast-title').getBoundingClientRect().top<innerHeight"))
        p.click("#mu-format-dd")
        p.locator(".dd-option").last.click()
        self.assertNotEqual(p.input_value("#mu-format"), "1")
        p.click("#mu-color-dd")
        p.locator(".dd-option").first.click()
        self.assertEqual(p.input_value("#mu-color"), "white")
        p.wait_for_selector(".mu-expected")
        set_mode(p, "simple")
        with p.expect_download() as download:
            p.locator("[data-share=download]").first.click()
        self.assertEqual(download.value.path().read_bytes()[:8], b"\x89PNG\r\n\x1a\n")

    def test_last_report_lab_and_filters(self):
        p = self.visit()
        open_tab(p, "openings")
        p.click("[data-go='openings:advanced']")
        p.click("#opening-sort-dd")
        p.locator(".dd-option").filter(has_text="Сначала меньше").click()
        values = p.locator("#opening-table tbody tr td:nth-child(5)").all_text_contents()
        scores = [float(x.split("%")[0].strip().replace(",", ".")) for x in values]
        self.assertGreater(len(scores), 2)
        self.assertEqual(scores, sorted(scores))
        p.fill("#opening-filter", "B90")
        p.click("#lab-open")
        p.click("#lab-exit")
        self.assertEqual(p.input_value("#opening-filter"), "B90")
        self.assertEqual(p.input_value("#opening-sort"), "low")
        p.click(".brand")
        p.wait_for_selector("#resume-report")
        p.reload()
        p.click("#resume-report")
        p.wait_for_selector("#opening-filter")
        self.assertEqual(p.evaluate("state.dataset.username"), "Daniil")
        p.click(".brand")
        p.click("#forget-report")
        p.reload()
        p.wait_for_selector(".at-home")
        self.assertFalse(p.is_visible("#resume-report"))

    def test_offline_and_recovery(self):
        p = self.visit(load=False)
        p.context.set_offline(True)
        p.context.route("https://lichess.org/**", lambda route: route.abort("internetdisconnected"))
        p.fill("#username", "Daniil")
        p.click("#search-button")
        p.wait_for_selector("#feedback-action")
        self.assertIn("интернет", p.inner_text("#feedback"))
        p.context.set_offline(False)
        p.context.route("https://lichess.org/**", self.api)
        p.click("#feedback-action")
        p.wait_for_selector(".color-breakdown")
        self.assertEqual(p.input_value("#username"), "Daniil")

    def test_return_across_lab_origins(self):
        # Serve both production hostnames entirely from the local test server.
        from urllib.parse import urlsplit
        p = self.visit(load=False)

        def local(route):
            path = urlsplit(route.request.url).path
            if path == "/api/health":
                return route.fulfill(status=404)
            response = route.fetch(url=self.url.rstrip("/") + path)
            route.fulfill(response=response)

        for host in ("chesspixels.com", "lab.chesspixels.com"):
            p.context.route("https://" + host + "/**", local)
        p.goto("https://chesspixels.com/?user=Daniil&tab=openings")
        p.wait_for_selector(".ready")
        p.click('[data-go="openings:advanced"]')
        p.fill("#opening-filter", "B90")
        p.click("#opening-min-dd")
        p.locator(".dd-option").nth(1).click()
        p.click("#lab-open")
        p.wait_for_selector("#lab-exit")
        self.assertEqual(urlsplit(p.url).hostname, "lab.chesspixels.com")
        self.assertNotIn("B90", p.url)
        p.click("#lab-exit")
        p.wait_for_selector("#opening-filter")
        p.wait_for_function("$('#opening-filter')?.value === 'B90'")
        self.assertEqual(urlsplit(p.url).hostname, "chesspixels.com")
        self.assertEqual(p.input_value("#opening-min"), "5")
        self.assertEqual(p.evaluate("state.tab"), "openings")

    def test_opening_uses_correct_reference(self):
        p = self.visit()
        result = p.evaluate("""() => {
            const row = {name:'French Defense',color:'white',n:19,score:0.3,gap:-0.12,
                         baseline:'rating',verdict:'maybeWeak'};
            const finding = {...row,kind:'opening',level:'possible',drop:row.gap};
            state.report.openings = [row];
            return [openingText(row), openingHighlight([row],'weak'),
                    weakCard(state.report,finding), coachWords(finding).data];
        }""")
        for text in result:
            self.assertIn('прогнозом по рейтингам', text)
            self.assertNotIn('остальных партиях', text)
