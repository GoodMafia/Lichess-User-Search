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

    def test_line_to_prepare_stops_where_games_split(self):
        main = "e4 c5 Nf3 d6 d4 cxd4"
        games = [game(i, moves=main + (" Nxd4 Nf6" if i % 2 else " Qxd4 Nc6")) for i in range(12)]
        games += [game(20 + i, moves="d4 d5 c4 e6") for i in range(4)]
        result = scout(games, "me")
        line = result["lines"]["white"]
        # Both continuations are played half the time, which is still a habit; the reply after it too.
        self.assertEqual(line["moves"][:6], main.split())
        self.assertEqual((result["prepare"], line["of"]), ("white", 16))
        self.assertEqual(line["share"], line["n"] / 16)
        self.assertTrue(set(line["ids"]) <= {f"game{i:04d}" for i in range(12)})
        self.assertIsNone(result["lines"]["black"])

    def test_no_line_or_shift_from_a_few_games(self):
        result = scout([game(i) for i in range(4)], "me")
        self.assertEqual(result["lines"], {"white": None, "black": None})
        self.assertIsNone(result["prepare"])
        self.assertEqual(result["shift"], {"white": None, "black": None})

    def test_shift_compares_older_and_newer_openings(self):
        games = [game(i, opening="French Defense") for i in range(12)]
        games += [game(20 + i, opening="Caro-Kann Defense") for i in range(12)]
        rows = {r["name"]: (r["earlier"], r["later"]) for r in scout(games, "me")["shift"]["white"]["rows"]}
        self.assertEqual(rows, {"French Defense": (1.0, 0.0), "Caro-Kann Defense": (0.0, 1.0)})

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
        page.wait_for_selector(".app, .at-home .is-home")
        self.assertEqual(page.input_value("#username"), "")
        page.click("#open-scout")
        page.wait_for_selector("#scout-name")
        page.click("[data-lang=ru]")
        self.assertEqual("Подготовка к сопернику", page.inner_text("#section-head h2"))
        self.assertEqual([url for url in self.requests if "lichess.org/api" in url], [])
        self.assertEqual(self.errors, [])

    def test_scout_link_starts_by_itself(self):
        page = self.open("?scout=DrNykterstein&speed=blitz")
        page.wait_for_function("scoutState.job")
        self.assertEqual(page.input_value("#scout-name"), "DrNykterstein")
        self.assertEqual(page.evaluate("[scoutState.job.name, scoutState.job.speed]"), ["DrNykterstein", "blitz"])
        self.assertTrue(page.evaluate("buildLink({scout: 'aa', speed: 'blitz'})").endswith("?scout=aa&speed=blitz"))

    def test_blueprint_from_a_file_and_the_downloaded_report(self):
        page = self.open()
        page.wait_for_function("typeof scoutReport === 'function'")
        data = scout([game(i, moves="e4 c5 Nf3 d6 d4 cxd4") for i in range(12)], "Me")
        texts = page.evaluate("""(d) => ({
            page: blueprintHTML(d),
            report: scoutReport(d, { username: 'Me', platform: 'lichess' }),
        })""", data)
        self.assertEqual(texts["page"].count("bp-card "), 3)
        self.assertIn("1.e4 c5 2.Nf3 d6 3.d4 cxd4", texts["page"])
        self.assertIn("https://lichess.org/game0011", texts["report"])
        self.assertNotRegex(texts["page"] + texts["report"], r"undefined|NaN|\[object|\{\w+\}")


if __name__ == "__main__":
    unittest.main()
