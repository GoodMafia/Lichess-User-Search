"""Chess DNA counted a second time from the board, and every control of every section on both sites."""

from collections import Counter
from math import exp, log
import struct
import unittest

import chess

from dist.engine.dna import chess_dna
from tests.fake_chesscom import ChessCom
from tests.page_bench import open_page, open_tab, serve, set_mode
from tests.synthetic import make_games

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None

TABS = ("overview", "dna", "performance", "openings", "time", "coach", "compare", "scout", "wrapped")
IDLE = "!document.querySelector('#content .spinner')"
WAIT = 60_000


def clip(value, low, high):
    return min(100, max(0, (value - low) / (high - low) * 100))


def recount(games, name):
    """The five traits by the words of docs/CHESS_DNA_METHODOLOGY.md. Moves are played on a
    board, not read from their notation, and nothing is taken from the engine."""
    forcing = checks = own = contact = plies = opposite = long_games = endgames = 0
    choices = {True: {}, False: {}}
    sides = Counter()
    for game in games:
        white = game["players"]["white"]["user"]["id"] == name.lower()
        board, castled, thin = chess.Board(), {}, False
        sides[white] += 1
        line = game["moves"].split()
        for ply, san in enumerate(line):
            move = board.parse_san(san)
            mine, capture, check = board.turn == white, board.is_capture(move), board.gives_check(move)
            if board.is_castling(move):
                castled[board.turn] = board.is_kingside_castling(move)
            if ply < 60:
                plies += 1
                contact += capture or check
                own += mine
                forcing += mine and (capture or check)
                checks += mine and check
            if mine and ply < 8:
                choices[white].setdefault(tuple(line[:ply]), Counter())[move.uci()] += 1
            board.push(move)
            thin = thin or (capture and sum(
                piece.piece_type not in (chess.PAWN, chess.KING) for piece in board.piece_map().values()) <= 6)
        opposite += len(castled) == 2 and castled[True] != castled[False]
        long_games += (len(line) + 1) // 2 > 40
        endgames += thin
    effective = total = 0
    for side, positions in choices.items():
        seen = [c for c in positions.values() if sum(c.values()) >= 5]
        visits = sum(sum(c.values()) for c in seen)
        spread = 0
        for counter in seen:
            n = sum(counter.values())
            entropy = -sum(v / n * log(v / n) for v in counter.values()) + (len(counter) - 1) / (2 * n)
            spread += n * min(entropy, log(len(counter)))
        effective += exp(spread / visits) * sides[side]
        total += sides[side]
    n = len(games)
    return {
        "aggression": (clip(forcing / own, .15, .35) + clip(checks / own, .02, .14) + clip(opposite / n, 0, .2)) / 3,
        "tactical": clip(contact / plies, .18, .34),
        "diversity": clip(effective / total, 1, 3),
        "longGames": 100 * long_games / n,
        "endgameReach": 100 * endgames / n,
    }


class CalculationTests(unittest.TestCase):
    def test_scores_equal_an_independent_count_on_the_board(self):
        for seed in (1, 7, 42):
            games = make_games("Alpha", 160, seed=seed)
            report = chess_dna(games, "Alpha")
            found = {m["key"]: m["value"] for m in report["metrics"] if m["group"] == "style"}
            wanted = recount(games, "Alpha")
            self.assertEqual(found.keys(), wanted.keys())
            for key, value in wanted.items():
                self.assertAlmostEqual(found[key], value, delta=0.06, msg=(seed, key))
            # The type follows from these five numbers alone.
            v = wanted
            rules = {"tactician": (v["aggression"] + v["tactical"]) / 2,
                     "strategist": (200 - v["aggression"] - v["tactical"] + v["longGames"]) / 3,
                     "marathon": (v["longGames"] + v["endgameReach"]) / 2, "explorer": v["diversity"]}
            best = max(rules, key=rules.get)
            self.assertEqual(report["archetype"]["key"], best if rules[best] >= 55 else "balanced", seed)

    def test_the_result_of_a_game_never_changes_the_type(self):
        games = [g for g in make_games("Alpha", 300, seed=3) if g["status"] == "resign"]
        lost = [{**g, "winner": next(c for c, p in g["players"].items() if p["user"]["id"] != "alpha")} for g in games]
        styles = [[m["value"] for m in chess_dna(rows, "Alpha")["metrics"] if m["group"] == "style"] for rows in (games, lost)]
        self.assertEqual(*styles)


@unittest.skipIf(sync_playwright is None, "Playwright is not installed")
class SectionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server, cls.url = serve()
        cls.addClassCleanup(server.shutdown)
        playwright = sync_playwright().start()
        cls.addClassCleanup(playwright.stop)
        cls.browser = playwright.chromium.launch()
        cls.addClassCleanup(cls.browser.close)
        cls.players = {"alpha": make_games("Alpha", 260, seed=2)[::-1], "gamma": make_games("Gamma", 160, seed=4)[::-1]}

    def open(self, query, **options):
        self.chesscom = ChessCom(players=("Gamma", "Delta"), count=160)
        page, self.lichess = open_page(self.browser, self.players, chesscom=self.chesscom, **options)
        self.addCleanup(page.context.close)
        page.goto(self.url + query)
        return page

    def test_every_control_of_every_section_on_both_sites(self):
        for query, rival in (("?user=alpha&games=300", "gamma"), ("?user=gamma&platform=chesscom&games=300", "delta")):
            page = self.open(query, width=1440, height=900)
            page.wait_for_selector(".ready", timeout=WAIT)
            for mode in ("simple", "advanced"):
                set_mode(page, mode)
                for tab in TABS:
                    where = (query, mode, tab)
                    open_tab(page, tab)
                    if tab in ("compare", "scout"):
                        page.fill("#rival" if tab == "compare" else "#scout-name", rival)
                        page.click(f"#{tab}-form button[type=submit]")
                        page.wait_for_selector(".duel .findings:not(:has(.spinner))" if tab == "compare" else ".scout-notes", timeout=WAIT)
                    page.wait_for_function(IDLE, timeout=WAIT)
                    self.assertTrue(page.inner_text("#section-head h2"), where)
                    # Each way to lay out the games: every loaded game keeps its square.
                    for view in page.locator("#field-views button").all() if page.is_visible("#field-views") else []:
                        view.click()
                        self.assertEqual(view.get_attribute("aria-pressed"), "true", where)
                    # Each choice of each list, except the forms of a new download.
                    count = page.locator("#content select, #stage select").count()
                    for index in range(count):
                        for value in page.evaluate("""(i) => { const s = document.querySelectorAll('#content select, #stage select')[i];
                                return !s || s.closest('form') ? [] : [...s.options].filter(o => !o.disabled).map(o => o.value); }""", index):
                            page.evaluate("""([i, v]) => { const s = document.querySelectorAll('#content select, #stage select')[i];
                                if (s) { s.value = v; s.dispatchEvent(new Event('change', { bubbles: true })); } }""", [index, value])
                            page.wait_for_function(IDLE, timeout=WAIT)
                    for button in ("[data-range]", "[data-evolution]", "[data-tree-color]", "[data-template]", "[data-format]"):
                        for index in range(page.locator(f"#content {button}").count()):
                            target = page.locator(f"#content {button}").nth(index)
                            page.wait_for_function("!document.querySelector('#mode-status')?.textContent", timeout=WAIT)
                            page.wait_for_timeout(80)
                            if target.is_enabled():
                                target.click(timeout=5000)
                                page.wait_for_function(IDLE, timeout=WAIT)
                    text = page.inner_text("#content") + page.inner_text("#stage")
                    for broken in ("undefined", "NaN", "[object", "null", "Infinity"):
                        self.assertNotIn(broken, text, where)
                    self.assertFalse(page.query_selector("#content [role=alert]"), where)
                    self.assertEqual(page.errors, [], where)

    def test_the_method_shows_the_numbers_of_the_report(self):
        # The independent calculation below uses every time control. Request the
        # same sample and expose the method before reading rendered numbers.
        page = self.open("?user=alpha&games=300&tab=dna&view=all", mode="advanced")
        page.wait_for_selector(".ready", timeout=WAIT)
        page.wait_for_function(IDLE, timeout=WAIT)
        page.wait_for_function("$('#dna-speed')?.value === 'all' && !!$('#dna-method')", timeout=WAIT)
        self.assertEqual(page.evaluate("state.games.length"), len(self.players["alpha"]))
        used = page.evaluate("Number($('#dna-window').value)")
        wanted = recount(self.players["alpha"][:used], "Alpha")
        shown = [int(x) for x in page.locator(".method-name > b").all_inner_texts()]
        for value, (key, exact) in zip(shown, wanted.items(), strict=True):
            self.assertAlmostEqual(value, exact, delta=0.6, msg=key)

    def test_the_field_is_as_high_as_its_squares(self):
        page = self.open("?user=alpha&games=300", width=1440, height=900)
        page.wait_for_selector(".ready", timeout=WAIT)
        page.wait_for_timeout(1500)
        for view in ("month", "result", "opponent", "weekday", "color", "hour"):
            page.click(f"[data-field={view}]")
            page.wait_for_timeout(1300)
            empty = page.evaluate("""() => { const c = $('#field-body canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
                for (let i = 3; i < d.length; i += 4) if (d[i]) return Math.floor(i / 4 / c.width) / c.height; return 1; }""")
            self.assertLess(empty, 0.06, view)     # no empty band above the highest column

    def test_no_sideways_scroll_beside_the_menu(self):
        page = self.open("?user=alpha&games=300&tab=openings", mode="advanced", language="ru")
        page.wait_for_selector(".explorer .branch", timeout=WAIT)
        for width in (320, 390, 900, 1101, 1180, 1280):
            page.set_viewport_size({"width": width, "height": 800})
            self.assertEqual(page.evaluate("document.documentElement.scrollWidth - innerWidth"), 0, width)

    def test_a_story_is_1080_by_1920_and_the_choice_is_kept(self):
        page = self.open("?user=alpha&games=300&tab=wrapped")
        page.wait_for_function("document.querySelectorAll('.gallery canvas').length === 6", timeout=WAIT)
        page.click("[data-format=story]")
        page.wait_for_function("document.querySelector('.gallery canvas')?.height === 1920")
        for index in range(6):
            with page.expect_download() as download:
                page.click(f".gallery li[data-card='{index}'] [data-share=download]")
            self.assertTrue(download.value.suggested_filename.endswith("-story.png"))
            with open(download.value.path(), "rb") as stream:
                self.assertEqual(struct.unpack(">II", stream.read(24)[16:24]), (1080, 1920))
        page.reload()
        page.wait_for_function("document.querySelector('.gallery canvas')?.height === 1920", timeout=WAIT)
        self.assertEqual(page.errors, [])

    def test_failures_are_explained_and_leave_the_page_working(self):
        page = self.open("")
        page.wait_for_selector(".is-home")
        for site, fake in (("lichess", self.lichess), ("chesscom", self.chesscom)):
            page.click(f"button[data-platform={site}]")
            for name, status in (("nobody", 200), ("gamma", 429), ("gamma", 500)):
                fake.status = status
                page.fill("#username", name)
                page.click("#search-button")
                # An error, or a wait before the next try with a button that stops it.
                page.wait_for_function("document.querySelector('.feedback.error') || ['retrying', 'waiting', 'paused'].includes(state.job?.stage)", timeout=WAIT)
                page.wait_for_timeout(100)
                message = page.inner_text("body")
                if page.is_disabled("#search-button"):
                    page.locator(".load-panel button").last.click()
                    page.wait_for_function("!document.querySelector('#search-button').disabled", timeout=5000)
                self.assertNotIn("undefined", message, (site, name, status))
                self.assertNotIn("[object", message, (site, name, status))
            fake.status = 200
        page.fill("#username", "gamma")
        page.click("#search-button")
        # The pause the site asked for is kept, said once, and ends without another click.
        self.assertIn("asked us to slow down", page.inner_text(".load-head"))
        page.wait_for_selector(".ready", timeout=90_000)
        self.assertEqual(page.errors, [])


if __name__ == "__main__":
    unittest.main()
