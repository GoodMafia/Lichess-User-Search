"""What the reader sees while games load, and what the two sites tell each other."""

from pathlib import Path
import unittest

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None

PAGE = (Path(__file__).resolve().parents[1] / "dist" / "index.html").as_uri()

# A player whose games arrive in two parts. The numbers are the saved example's; every
# other report is refused, so nothing here depends on the engine.
PLAYER = """() => {
  runReport = async (kind) => { throw Object.assign(Error(kind), { code: 'server' }); };
  const part = (n) => ({ profile: SAMPLE_DATA.profile, report: SAMPLE_DATA.report, source: 'Lichess', count: n,
    games: Array.from({ length: n }, () => ({ speed: 'blitz' })),
    dataset: { username: 'Tester', platform: 'lichess', origin: 'lichess', sourceSpeed: 'all', requested: 300, truncated: true, ref: { local: 'x' + n, rev: String(n) } } });
  loadPlayer = async (name, { onProgress, onBatch }) => {
    onProgress({ stage: 'games', count: 100 });
    await onBatch(part(100));
    await new Promise((resolve) => (window.finish = resolve));
    return part(300);
  };
}"""


@unittest.skipUnless(sync_playwright, "Playwright is not installed")
class UxTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        playwright = sync_playwright().start()
        cls.addClassCleanup(playwright.stop)
        cls.browser = playwright.chromium.launch()
        cls.addClassCleanup(cls.browser.close)

    def open(self, query="", locale="en-US", stored=None, **options):
        context = self.browser.new_context(viewport={"width": 1366, "height": 850}, locale=locale, **options)
        self.addCleanup(context.close)
        for key, value in (stored or {}).items():
            context.add_init_script(f"try {{ localStorage.setItem('{key}', '{value}') }} catch {{}}")
        page = context.new_page()
        self.errors = []
        page.on("pageerror", lambda error: self.errors.append(str(error)))
        page.route("http*://**", lambda route: route.abort())
        page.goto(PAGE + query, wait_until="domcontentloaded")
        page.wait_for_selector(".at-home .is-home")
        return page

    def start(self, page, mode):
        page.evaluate(PLAYER)
        page.evaluate("(mode) => { setMode(mode); runSearch('Tester', 'all', 300); }", mode)
        page.wait_for_function("window.finish && state.games.length === 100 && !$('#stage').hidden")

    def test_conclusions_wait_for_all_games(self):
        page = self.open()
        self.start(page, "simple")
        page.wait_for_selector("#lead .hold")
        self.assertEqual(page.locator("#main-advice").count(), 0)
        self.assertEqual(page.locator(".profile-sub .tag-maybe").count(), 1)
        page.evaluate("finish()")
        page.wait_for_function("state.job.stage === 'complete' && !$('.hold')")
        self.assertEqual(page.locator(".profile-sub .tag-maybe").count(), 0)
        self.assertEqual(self.errors, [])

    def test_stopping_a_load_shows_what_is_there(self):
        page = self.open()
        self.start(page, "simple")
        page.wait_for_selector("#lead .hold")
        page.click("#cancel")
        page.wait_for_function("!$('.hold') && $('#resume')")

    def test_the_last_games_are_drawn_whatever_has_the_focus(self):
        # A read-only field and an open note used to drop the last redraw: the page stayed at 100 games.
        page = self.open()
        self.start(page, "advanced")
        page.evaluate("""() => { $('#tab-content').insertAdjacentHTML('beforeend', '<input id="ro" readonly value="x"><div class="tip" id="note">note</div>');
                                 $('#ro').focus(); finish(); }""")
        page.wait_for_function("state.job.stage === 'complete' && state.waiting")
        self.assertTrue(page.query_selector("#ro"))
        page.evaluate("$('#note').hidden = true")
        page.wait_for_function("!state.waiting && !$('#ro')")
        self.assertIn("300", page.inner_text(".profile-sub"))

    def test_language_of_the_first_visit_and_of_the_address(self):
        self.assertEqual(self.open(locale="ru-RU").evaluate("language"), "ru")
        self.assertEqual(self.open(locale="de-DE").evaluate("language"), "en")
        self.assertEqual(self.open(locale="ru-RU", stored={"lda-language": "en"}).evaluate("language"), "en")
        page = self.open("?lang=ru&theme=light")
        self.assertEqual(page.evaluate("[language, document.documentElement.dataset.theme, location.search, localStorage.getItem('lda-language')]"),
                         ["ru", "light", "", "ru"])

    def test_links_between_the_sites(self):
        page = self.open()
        self.assertEqual(page.evaluate("siteUrl('lab', 'players=lichess:a,lichess:b')"),
                         "https://lab.chesspixels.com/?players=lichess:a,lichess:b&lang=en&theme=dark")
        self.assertEqual(page.evaluate("""['?user=thibault&tab=openings', '?compare=a1,b2&vs=chesscom', '?tab=scout', '//evil.example', '?lab=who', '?user=a"><b'].map(reportQuery)"""),
                         ["?user=thibault&tab=openings", "?compare=a1,b2&vs=chesscom", "?tab=scout", "", "", ""])

    def test_hours_are_the_readers_own(self):
        page = self.open(timezone_id="Asia/Tashkent")
        self.assertEqual(page.evaluate("zoneName()"), "GMT+5")
        self.assertEqual(page.evaluate("zoneShifts()"), [[0, 300]])
        hours = page.evaluate("FIELD_GROUPS.hour([{ start: Date.UTC(2026, 0, 1, 21, 30), precise: 1 }]).filter((x) => x.games.length).map((x) => x.key)")
        self.assertEqual(hours, [2])

    def test_a_file_is_opened_with_a_name_of_its_own(self):
        page = self.open()
        page.click("#import-toggle")
        self.assertTrue(page.is_disabled("#import-submit"))
        page.set_input_files("#file", {"name": "games.pgn", "mimeType": "text/plain", "buffer": b"x"})
        page.click("#import-submit")
        self.assertIn("username", page.inner_text("#feedback"))
        self.assertEqual(page.evaluate("document.activeElement.id"), "import-name")

    def test_the_lowest_of_good_results_is_no_weak_spot(self):
        page = self.open()
        row = "({ speed, n: 100, score: .6, vsExpected, low: -.02, high: .1 })"
        good = page.evaluate(f"() => speedHighlight([['blitz', .01], ['rapid', .02]].map(([speed, vsExpected]) => {row}))")
        weak = page.evaluate(f"() => speedHighlight([['blitz', -.01], ['rapid', .02]].map(([speed, vsExpected]) => {row}))")
        self.assertIn("None stands out", good)
        self.assertIn("<strong>Blitz</strong>", weak)


if __name__ == "__main__":
    unittest.main()
