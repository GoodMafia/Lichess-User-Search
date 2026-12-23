"""Opponent Scout counts, and the v1.2.0 interface pieces that need no network."""
from pathlib import Path
import unittest

from dist.engine.reports import build_report
from dist.engine.scout import scout

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None

PAGE = (Path(__file__).resolve().parents[1] / "dist" / "index.html").as_uri()


def game(i, color="white", winner="white", moves="e4 c5 Nf3", speed="blitz", opening="Sicilian Defense: Najdorf", **extra):
    sides = {color: {"user": {"name": "Me"}, "rating": 1500, "ratingDiff": 1},
             "black" if color == "white" else "white": {"user": {"name": "Them"}, "rating": 1600}}
    return {"id": f"game{i:04d}", "createdAt": 1_700_000_000_000 + i * 60_000, "speed": speed, "status": "resign",
            "winner": winner, "players": sides, "moves": moves, "opening": {"name": opening, "eco": "B90"}, **extra}


class ScoutCountsTest(unittest.TestCase):
    def test_colors_first_moves_openings_and_examples(self):
        games = [game(i) for i in range(6)]
        games += [game(i, winner="black", moves="d4 Nf6", opening="Queen's Pawn Game") for i in range(6, 8)]
        games += [game(i, color="black", winner="black", moves="e4 c6 d4", opening="Caro-Kann Defense") for i in range(8, 12)]
        result = scout(games, "me")
        self.assertEqual(result["n"], 12)
        self.assertEqual((result["colors"]["white"]["n"], result["colors"]["black"]["n"]), (8, 4))
        self.assertEqual(result["colors"]["white"]["score"], 0.75)
        first = result["firstMoves"]["white"]["rows"][0]
        self.assertEqual((first["name"], first["n"], first["share"]), ("e4", 6, 0.75))
        self.assertEqual(first["ids"], ["game0005", "game0004", "game0003"])
        self.assertEqual(result["firstMoves"]["vsE4"]["rows"][0]["name"], "c6")
        self.assertEqual(result["firstMoves"]["vsD4"]["n"], 0)
        top = result["openings"]["white"]["rows"][0]
        self.assertEqual((top["name"], top["variations"][0]["name"]), ("Sicilian Defense", "Sicilian Defense: Najdorf"))
        self.assertEqual(result["recent"][0]["id"], "game0011")

    def test_window_speed_and_empty(self):
        games = [game(i, speed="bullet" if i < 5 else "blitz") for i in range(20)]
        self.assertEqual(scout(games, "me", window=8)["n"], 8)
        self.assertEqual(scout(games, "me", speed="bullet")["n"], 5)
        empty = scout([], "me")
        self.assertEqual((empty["n"], empty["ratings"], empty["last"]["score"]), (0, [], None))

    def test_games_without_moves_or_from_a_position_are_left_out_of_move_counts(self):
        games = [game(1, moves=None), game(2, initialFen="8/8/8/8/8/8/8/8 w - - 0 1"), game(3)]
        result = scout(games, "me")
        self.assertEqual((result["n"], result["firstMoves"]["white"]["n"]), (3, 1))

    def test_report_dispatcher(self):
        self.assertEqual(build_report("scout", [game(1)], "Me", {"window": 100})["n"], 1)


@unittest.skipIf(sync_playwright is None, "Playwright is not installed")
class ScoutPageTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        playwright = sync_playwright().start()
        cls.addClassCleanup(playwright.stop)
        try:
            cls.browser = playwright.chromium.launch()
        except Exception as error:
            raise unittest.SkipTest(f"Chromium unavailable: {error}")
        cls.addClassCleanup(cls.browser.close)

    def open(self, query="", width=1280):
        page = self.browser.new_page(viewport={"width": width, "height": 800})
        self.addCleanup(page.close)
        self.requests, self.errors = [], []
        page.on("pageerror", lambda error: self.errors.append(str(error)))
        page.route("http*://**", lambda route: (self.requests.append(route.request.url), route.abort()))
        page.goto(PAGE + query)
        return page

    def test_first_screen_opens_scout_without_requests(self):
        page = self.open()
        page.wait_for_selector(".tabs")
        self.assertEqual(page.input_value("#username"), "")
        page.click("#open-scout")
        page.wait_for_selector("#scout-name")
        page.click("[data-lang=ru]")
        self.assertIn("Подготовка к сопернику", page.inner_text("#tab-content"))
        self.assertEqual([url for url in self.requests if "lichess.org/api" in url], [])
        self.assertEqual(self.errors, [])

    def test_scout_link_waits_for_a_click(self):
        page = self.open("?scout=DrNykterstein&speed=blitz")
        page.wait_for_selector("#invite button")
        self.assertEqual([url for url in self.requests if "lichess.org/api" in url], [])
        self.assertTrue(page.evaluate("buildLink({scout: 'aa', speed: 'blitz'})").endswith("?scout=aa&speed=blitz"))

    def test_phone_shows_every_tab(self):
        for width in (320, 390):
            page = self.open(width=width)
            page.wait_for_selector(".tabs")
            for language in ("en", "ru"):
                page.click(f"[data-lang={language}]")
                boxes = page.eval_on_selector_all(".tabs .tab", "tabs => tabs.map(t => [t.getBoundingClientRect().left, t.getBoundingClientRect().right])")
                self.assertEqual(len(boxes), 8)
                self.assertTrue(all(left >= 0 and right <= width for left, right in boxes), (width, language))
            page.evaluate("localStorage.setItem('lda-lang', 'en')")


if __name__ == "__main__":
    unittest.main()
