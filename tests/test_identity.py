"""Chess Identity: the fact on the card and the cards themselves. Browser tests need Playwright."""

import struct
import unittest

from dist.engine.dna import chess_dna
from tests.page_bench import open_page, serve
from tests.synthetic import make_games
from tests.test_rivalry import duel

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None

NAME = "Very_Long-Player_Name_2026"
RECORD = """() => { window.drawn = []; const fill = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
    const w = this.measureText(text).width, left = this.textAlign === 'right' ? x - w : this.textAlign === 'center' ? x - w / 2 : x;
    window.drawn.push({ text, left, right: left + w, y });
    return fill.apply(this, arguments); }; }"""


class FactTests(unittest.TestCase):
    def fact(self, results, **options):
        games = [duel(i, result, **options) for i, result in enumerate(results, 1)]
        return chess_dna(games, "Alpha_One" if not options else options["white"])["fact"]

    def test_the_fact_is_counted_from_the_games(self):
        games = make_games("Gamma", 200, seed=3)
        fact = chess_dna(games, "Gamma")["fact"]
        self.assertIn(fact["key"], ("streak", "mate", "long"))
        game = next(g for g in games if g["id"] == fact["id"])
        if fact["key"] == "long":
            self.assertEqual(fact["value"], (len(game["moves"].split()) + 1) // 2)

    def test_a_long_run_of_wins_comes_first(self):
        games = make_games("Gamma", 100, seed=4)
        for game in games[10:17]:
            game["winner"] = next(c for c, p in game["players"].items() if p["user"]["id"] == "gamma")
            game["status"] = "resign"
        fact = chess_dna(games, "Gamma")["fact"]
        self.assertEqual(fact["key"], "streak")
        self.assertGreaterEqual(fact["value"], 7)


@unittest.skipUnless(sync_playwright, "Playwright is not installed")
class CardTests(unittest.TestCase):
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
        page, _ = open_page(self.browser, {NAME.lower(): make_games(NAME, 150, seed=2)[::-1]}, **options)
        self.addCleanup(page.context.close)
        page.goto(f"{self.url}?user={NAME}&tab=dna")
        page.wait_for_selector(".studio canvas", timeout=60_000)
        return page

    def test_every_template_exports_a_complete_picture(self):
        for language, mode in (("en", "simple"), ("ru", "advanced")):
            page = self.open(language=language, mode=mode)
            self.assertEqual(page.locator("[data-share=download]").count(), 1)
            page.evaluate(RECORD)
            for template in ("poster", "board", "sheet", "bars"):
                page.click(f".studio [data-template={template}]")
                page.wait_for_timeout(300)
                page.evaluate("window.drawn = []")
                with page.expect_download() as download:
                    page.click(".studio [data-share=download]")
                with open(download.value.path(), "rb") as stream:
                    self.assertEqual(struct.unpack(">II", stream.read(24)[16:24]), (1080, 1350), template)
                drawn = page.evaluate("window.drawn")
                texts = [d["text"] for d in drawn]
                where = (language, template)
                self.assertIn(NAME, "".join(texts), where)
                self.assertIn("Lichess Data Analyzer", texts, where)
                self.assertFalse([t for t in texts if t.endswith("…")], where)
                self.assertTrue(all(d["left"] >= 40 and d["right"] <= 1040 and d["y"] <= 1340 for d in drawn), where)
            self.assertEqual(page.errors, [])

    def test_the_chosen_template_is_remembered_and_fits_a_phone(self):
        page = self.open(width=360, height=740)
        page.click(".studio [data-template=sheet]")
        page.reload()
        page.wait_for_selector(".studio canvas", timeout=60_000)
        self.assertEqual(page.get_attribute(".studio [data-template=sheet]", "aria-pressed"), "true")
        self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth"), 360)
        self.assertEqual(page.errors, [])


if __name__ == "__main__":
    unittest.main()
