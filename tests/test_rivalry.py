"""Chess Rivalry: meetings, honest differences, common lines, and the page built on them."""

import json
import struct
import unittest

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None

from dist.engine.compare import compare
from dist.engine.rivalry import clash, meetings, shared_speed, style_holds
from dist.engine.schema import select_games
from tests.page_bench import open_page, serve
from tests.synthetic import make_games

A, B = "Danya-Chan", "Bravo_Longer-Name"


def duel(number, result, *, white=A, black=B, speed="blitz", rated=True, moves="e4 c5 Nf3 d6", opening="Sicilian Defense", ident=True):
    """``result`` is seen from player A."""
    game = {"rated": rated, "variant": "standard", "speed": speed, "perf": speed, "moves": moves,
            "createdAt": 1_700_000_000_000 + number * 60_000, "status": "draw" if result == "draw" else "resign",
            "opening": {"name": opening, "eco": "B50"},
            "players": {color: {"user": {"id": name.lower(), "name": name}, "rating": 1500}
                        for color, name in (("white", white), ("black", black))}}
    if ident:
        game["id"] = f"duel{number:04d}"
    if result != "draw":
        a_color = "white" if white == A else "black"
        game["winner"] = a_color if result == "win" else {"white": "black", "black": "white"}[a_color]
    return game


def against(name, number, color, moves, opening, speed="blitz"):
    other = f"guest{number % 50}"
    game = duel(number, "draw", white=name if color == "white" else other, black=other if color == "white" else name,
                moves=moves, opening=opening, speed=speed)
    return {**game, "id": f"{name[:2]}{color[0]}{number:05d}"}


class MeetingTests(unittest.TestCase):
    def test_a_game_in_both_histories_counts_once(self):
        shared = [duel(1, "win"), duel(2, "loss", white=B, black=A), duel(3, "draw")]
        mine = shared + [against(A, 10, "white", "e4 e5", "King's Pawn Game")]
        report = meetings(mine, A, shared[::-1], B, shared + [duel(4, "win", rated=False, speed="bullet")])
        self.assertEqual((report["n"], report["wins"], report["draws"], report["losses"], report["casual"]), (4, 2, 1, 1, 1))
        self.assertEqual({s["speed"]: s["n"] for s in report["speeds"]}, {"bullet": 1, "blitz": 3})
        self.assertEqual([g["id"] for g in report["recent"]], ["duel0004", "duel0003", "duel0002", "duel0001"])

    def test_the_other_side_sees_the_mirrored_score(self):
        games = [duel(1, "win"), duel(2, "win", white=B, black=A), duel(3, "loss"), duel(4, "draw")]
        a, b = meetings(games, A, [], B), meetings([], B, games, A)
        self.assertEqual((a["wins"], a["draws"], a["losses"]), (2, 1, 1))
        self.assertEqual((b["wins"], b["draws"], b["losses"]), (1, 1, 2))

    def test_imported_games_without_ids_are_not_counted_twice(self):
        plain = duel(1, "win", ident=False)
        self.assertEqual(meetings([plain], A, [duel(1, "win")], B)["n"], 1)
        self.assertEqual(meetings([plain, duel(2, "win", ident=False)], A, [plain], B)["n"], 2)

    def test_no_meetings_and_foreign_games(self):
        report = meetings([against(A, 1, "white", "e4", "x")], A, [against(B, 1, "black", "e4", "x")], B, [None, {}, "x"])
        self.assertEqual((report["n"], report["score"], report["recent"], report["from"]), (0, None, [], None))


class SampleTests(unittest.TestCase):
    def test_the_shared_time_control_is_used_for_both(self):
        a = make_games("Alpha", 300, seed=1, speeds=("bullet", "blitz", "blitz"))
        b = make_games("Beta", 200, seed=2, speeds=("blitz", "rapid"))
        report = compare(a, "Alpha", b, "Beta", shared=True)
        self.assertEqual((report["speed"], report["mixed"]), ("blitz", False))
        self.assertEqual(report["a"]["n"], report["b"]["n"])
        self.assertEqual(report["a"]["record"]["n"], report["a"]["speeds"]["blitz"]["n"])
        self.assertIn("bullet", report["a"]["speeds"])  # results by time control keep the others

    def test_without_a_shared_control_it_says_mixed(self):
        a = make_games("Alpha", 60, seed=1, speeds=("bullet",))
        b = make_games("Beta", 60, seed=2, speeds=("rapid",))
        report = compare(a, "Alpha", b, "Beta", shared=True)
        self.assertEqual((report["speed"], report["mixed"], report["sampleSize"]), (None, True, 60))
        self.assertIsNone(shared_speed(select_games(a, "Alpha"), select_games(b, "Beta")))

    def test_the_same_games_show_no_differences(self):
        games = make_games("Alpha", 200, seed=3, speeds=("blitz",))
        report = compare(games, "Alpha", games, "Alpha", shared=True)
        self.assertEqual((report["styleHolds"], report["clash"]["gaps"]), ([], []))
        self.assertAlmostEqual(report["clash"]["overlap"]["white"], 1)

    def test_a_style_gap_must_hold_in_both_halves(self):
        quiet, sharp = "Nf3 Nf6 g3 g6 Bg2 Bg7 O-O O-O", "e4 d5 exd5 Qxd5 Nc3 Qxd2+ Bxd2 Nc6"
        rows = lambda name, count, line: select_games(
            [against(name, i, "white", line(i), "Test") for i in range(count)], name, all_speeds=True)
        steady = style_holds(rows(A, 80, lambda i: sharp), rows(B, 80, lambda i: quiet))
        self.assertIn("tactical", steady)
        once = style_holds(rows(A, 80, lambda i: sharp if i < 40 else quiet), rows(B, 80, lambda i: quiet))
        self.assertNotIn("tactical", once)
        self.assertEqual(style_holds(rows(A, 20, lambda i: sharp), rows(B, 20, lambda i: quiet)), [])


class ClashTests(unittest.TestCase):
    def games(self, name, rows):
        raw, number = [], 0
        for color, moves, opening, count in rows:
            for _ in range(count):
                raw.append(against(name, number, color, moves, opening))
                number += 1
        return select_games(raw, name, all_speeds=True)

    def test_lines_come_from_the_moves_of_both(self):
        a = self.games(A, [("white", "e4 c5 Nf3 d6 d4", "Sicilian Defense: Open", 12), ("white", "d4 d5 c4", "Queen's Gambit", 4)])
        b = self.games(B, [("black", "e4 c5 Nf3 d6 Bb5+", "Sicilian Defense: Moscow", 9), ("black", "d4 d5 c4", "Queen's Gambit", 9)])
        result = clash(a, b)
        [line] = result["lines"]["aWhite"]  # 1.d4 d5: too few games of one player
        self.assertEqual((line["moves"], line["opening"]), (["e4", "c5", "Nf3", "d6"], "Sicilian Defense"))
        self.assertEqual((line["white"]["n"], line["black"]["n"], len(line["white"]["ids"])), (12, 9, 3))
        self.assertEqual(result["lines"]["bWhite"], [])

    def test_differences_need_enough_games(self):
        few = [self.games(name, [("white", moves, opening, 12)]) for name, moves, opening in ((A, "e4 e5", "Italian Game"), (B, "d4 d5", "London System"))]
        self.assertEqual(clash(*few)["gaps"], [])
        self.assertIsNone(clash(*few)["overlap"]["white"])
        many = [self.games(name, [("white", moves, opening, 40)]) for name, moves, opening in ((A, "e4 e5", "Italian Game"), (B, "d4 d5", "London System"))]
        report = clash(*many)
        self.assertEqual(len(report["gaps"]), 1)  # the first move and the opening are one fact
        self.assertEqual((report["gaps"][0]["when"], report["gaps"][0]["gap"], report["overlap"]["white"]), ("white", 1, 0))

    def test_shares_are_exact_and_no_moves_are_needed(self):
        a = self.games(A, [("white", "e4", "Italian Game", 3), ("white", "d4", "London System", 1)])
        table = clash(a, [])["openings"]["white"]
        self.assertEqual((table["nA"], table["nB"], table["rows"][0]), (4, 0, {"name": "Italian Game", "a": 0.75, "b": 0, "aIds": ["Daw00002", "Daw00001"], "bIds": []}))
        bare = [dict(g, moves=None) for g in make_games("Alpha", 40, seed=1)]
        self.assertEqual(clash(select_games(bare, "Alpha"), select_games(bare, "Alpha"))["lines"], {"aWhite": [], "bWhite": []})


@unittest.skipIf(sync_playwright is None, "Playwright is not installed")
class PageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server, cls.url = serve()
        cls.addClassCleanup(server.shutdown)
        playwright = sync_playwright().start()
        cls.addClassCleanup(playwright.stop)
        try:
            cls.browser = playwright.chromium.launch()
        except Exception as error:
            raise unittest.SkipTest(f"Chromium is not available: {error}")
        cls.addClassCleanup(cls.browser.close)
        cls.long = "Extremely-Long_Username-2026xx"
        cls.players = {name.lower(): make_games(name, count, seed=seed)[::-1]
                       for name, count, seed in ((A, 260, 1), (B, 240, 2), ("Few", 8, 3), (cls.long, 200, 4))}
        cls.players["ultra"] = [dict(g, speed="ultraBullet", perf="ultraBullet") for g in make_games("Ultra", 80, seed=5)][::-1]
        cls.players["slow"] = make_games("Slow", 80, seed=6, speeds=("rapid",))[::-1]
        # The latest three are rated and in nobody's loaded history; the others are casual.
        cls.meetings = [duel(i, ("win", "loss", "draw", "win")[i % 4], white=(A, B)[i % 2], black=(B, A)[i % 2],
                             rated=i > 8, speed=("bullet", "blitz")[i % 3 == 0]) for i in range(12)][::-1]

    def open(self, names=f"{A},{B}", *, meetings=None, total=None, broken=(), ready=True, **options):
        page, lichess = open_page(self.browser, self.players, **options)
        self.addCleanup(page.context.close)
        lichess.meetings = self.meetings if meetings is None else meetings
        lichess.total, lichess.broken, self.lichess = total, broken, lichess
        page.goto(self.url + "?compare=" + names)
        if ready:
            page.wait_for_selector(".duel")
            page.wait_for_function("!document.querySelector('#comparison .spinner')")
        return page

    def score(self, page):
        return page.locator(".h2h-score strong").all_inner_texts()

    def test_meetings_are_complete_and_asked_for_once(self):
        page = self.open(mode="advanced")
        self.assertEqual(self.score(page), ["6", "3", "3"])
        self.assertEqual(page.locator("#h2h .mini-row").count(), 10)
        self.assertEqual(page.get_attribute("#h2h .mini-row a", "href"), "https://lichess.org/duel0011")
        self.assertIn("all the games", page.inner_text("#h2h"))
        self.assertEqual(page.locator(".h2h-speed").count(), 2)
        before = list(self.lichess.calls)
        self.assertEqual(len(before), len(set(before)) + sum("/games/" in c and not c.endswith("?vs") for c in before)
                         - len({c for c in before if "/games/" in c and not c.endswith("?vs")}))
        self.assertEqual(sum(c.endswith("?vs") for c in before), 1)
        for action in ("[data-mode=simple]", "[data-lang=ru]", "[data-mode=advanced]", "[data-lang=en]"):
            page.click(action)
            page.wait_for_function("!document.querySelector('#comparison .spinner')")
            simple = page.evaluate("uiMode") == "simple"
            self.assertEqual(self.score(page), [] if simple else ["6", "3", "3"])
        self.assertEqual(self.lichess.calls, before)
        self.assertEqual(page.errors, [])

    def test_missing_history_is_said_and_never_called_zero(self):
        page = self.open(total=340, mode="advanced")
        self.assertRegex(page.inner_text("#h2h"), r"12 of 340")
        page = self.open(broken=("vs",), mode="advanced")
        self.assertEqual(self.score(page), ["7.5", "4.5"])  # points, as counted by Lichess
        self.lichess.broken = ()
        page.click("#h2h-retry")
        page.wait_for_selector("#h2h .mini-row")
        self.assertEqual(self.score(page), ["6", "3", "3"])
        page = self.open(broken=("crosstable",), mode="advanced")
        self.assertIn("could not be checked", page.inner_text("#h2h"))
        self.assertTrue(page.is_visible(".duel-rating"))
        page = self.open(meetings=[], mode="advanced")
        self.assertIn("lists no games", page.inner_text("#h2h"))
        self.assertEqual(sum(c.endswith("?vs") for c in self.lichess.calls), 0)
        self.assertEqual(page.errors, [])

    def test_the_report_does_not_wait_for_the_meetings(self):
        page, lichess = open_page(self.browser, self.players, mode="advanced")
        self.addCleanup(page.context.close)
        held = []
        page.context.route("**/api/crosstable/**", lambda route: held.append(route))
        page.goto(self.url + f"?compare={A},{B}")
        page.wait_for_selector(".duel-type:not(:empty)")
        self.assertTrue(page.is_visible("#h2h .spinner"))
        lichess.meetings = self.meetings
        lichess(held[0])
        page.wait_for_selector("#h2h .mini-row")

    def test_no_shared_control_gives_no_style_verdict(self):
        page = self.open("Ultra,Slow")
        self.assertIn("only within one time control", page.inner_text("#cmp-style"))
        self.assertEqual(page.locator("#cmp-style .twin").count(), 0)
        self.assertTrue(page.is_visible(".notice.warn"))
        page = self.open("Few,Slow")
        self.assertFalse(page.is_visible("#findings"))
        self.assertTrue(page.is_visible(".notice.warn"))
        self.assertNotRegex(page.inner_text("#comparison"), r"undefined|NaN|\[object")

    def test_simple_and_advanced_show_what_they_should(self):
        page = self.open()
        for part in ("#findings", "#cmp-style .mirror", "[data-share=download]"):
            self.assertTrue(page.is_visible(part), part)
        self.assertEqual(page.locator("#findings .diff-tile").count(), 3)
        self.assertEqual(page.locator("#findings .diff-tile .tag").count(), 3)
        self.assertEqual(page.locator("#h2h, #matchup, #cmp-openings").count(), 0)
        page.click("[data-go='compare:advanced']")
        page.wait_for_function("!document.querySelector('#comparison .spinner')")
        for part in ("h2h", "style", "openings", "overview", "results", "forecast", "details"):
            self.assertTrue(page.is_visible(f"#cmp-{part}"), part)
        self.assertEqual(page.errors, [])

    def test_the_link_opens_old_and_new_forms(self):
        for query, speed in ((f"{A},{B}", "blitz"), (f"{A},{B}&speed=rapid&games=100", "rapid")):
            page = self.open(query)
            self.assertEqual(page.evaluate("viewState.comparison.result.data.speed"), speed)
            self.assertEqual(page.evaluate("decodeURIComponent(location.search)"), f"?compare={query}")

    def test_it_fits_a_phone_in_every_theme_language_and_view(self):
        for theme, language, mode in (("dark", "ru", "simple"), ("light", "en", "simple"), ("dark", "en", "advanced"), ("light", "ru", "advanced")):
            page = self.open(f"{self.long},{B}", width=375, theme=theme, language=language, mode=mode)
            self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth - innerWidth"), 0, (theme, language, mode))
            self.assertEqual(page.errors, [])

    def test_repertoire_rows_link_to_games(self):
        page = self.open(mode="advanced")
        links = page.locator("#cmp-openings .butterfly .scout-links a")
        self.assertGreater(links.count(), 4)
        self.assertRegex(links.first.get_attribute("href"), r"^https://lichess\.org/\w+")

    def test_meetings_and_time_controls_can_be_differences(self):
        page = self.open()
        kinds = """([meet, x, y, habits]) => { const side = (speeds) => ({ record: {}, activeDays: 0, speeds });
            return compareFindings({ a: side(x), b: side(y), sampleSize: 100, mixed: true, styleHolds: [], clash: { gaps: [] } },
                                   null, meet, habits).map((f) => f.kind); }"""
        lead, even = {"n": 30, "wins": 24, "losses": 4}, {"n": 30, "wins": 16, "losses": 12}
        bullet, blitz = {"bullet": {"n": 80}, "blitz": {"n": 20}}, {"blitz": {"n": 100}}
        self.assertEqual(page.evaluate(kinds, [lead, bullet, blitz, True]), ["meetings", "speeds"])
        self.assertEqual(page.evaluate(kinds, [even, blitz, blitz, True]), [])
        self.assertEqual(page.evaluate(kinds, [None, bullet, blitz, False]), [])  # a load limited to one control

    def test_the_picture_holds_what_the_page_shows(self):
        page = self.open(f"{self.long},{B}", language="ru")
        # Every text drawn on the card, and whether it stays inside.
        page.evaluate("""() => { window.drawn = []; const fill = CanvasRenderingContext2D.prototype.fillText;
            CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
              const w = this.measureText(text).width, left = this.textAlign === 'right' ? x - w : this.textAlign === 'center' ? x - w / 2 : x;
              window.drawn.push({ text, left, right: left + w, size: parseFloat(/([\\d.]+)px/.exec(this.font)[1]) });
              return fill.apply(this, arguments); }; }""")
        page.click(".duel-cards [data-template=duel]")
        page.wait_for_timeout(300)
        page.evaluate("window.drawn = []")     # the preview draws the same card
        with page.expect_download() as download:
            page.click(".duel-cards [data-share=download]")
        with open(download.value.path(), "rb") as stream:
            self.assertEqual(struct.unpack(">II", stream.read(24)[16:24]), (2160, 2700))
        drawn = page.evaluate("window.drawn")
        texts = [d["text"] for d in drawn]
        for name in (self.long, B):  # a long name takes two lines
            self.assertIn(name, "".join(texts))
        self.assertFalse([t for t in texts if t.endswith("…")])
        self.assertTrue(all(d["left"] >= 60 and d["right"] <= 1020 for d in drawn), json.dumps(drawn, ensure_ascii=False))
        for shown in ("VS", "Lichess Data Analyzer", *page.locator(".duel-rating").all_inner_texts(),
                      *page.locator(".duel-type").all_inner_texts(), *page.locator("#cmp-style .mirror-row strong").all_inner_texts()):
            self.assertIn(shown, texts)

        # Identity VS: both styles and openings, no ratings, everything inside the card.
        page.click(".duel-cards [data-template=versus]")
        page.wait_for_timeout(300)
        page.evaluate("window.drawn = []")
        with page.expect_download() as download:
            page.click(".duel-cards [data-share=download]")
        with open(download.value.path(), "rb") as stream:
            self.assertEqual(struct.unpack(">II", stream.read(24)[16:24]), (2160, 2700))
        drawn = page.evaluate("window.drawn")
        texts = [d["text"] for d in drawn]
        for name in (self.long, B):
            self.assertIn(name, "".join(texts))
        self.assertFalse([t for t in texts if t.endswith("…")])
        self.assertTrue(all(d["left"] >= 60 and d["right"] <= 1020 for d in drawn), json.dumps(drawn, ensure_ascii=False))
        for shown in ("Белыми", "Чёрными", "Lichess Data Analyzer"):
            self.assertIn(shown, texts)
        for rating in page.locator(".duel-rating").all_inner_texts():
            self.assertNotIn(rating, texts)


if __name__ == "__main__":
    unittest.main()
