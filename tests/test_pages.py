"""What a visitor does, on the built page: links, reload, Back, the first screen, every section and size."""

import base64
import struct
import unittest

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None

from tests.page_bench import open_page, open_tab, serve, set_mode
from tests.synthetic import make_games

TABS = ("overview", "dna", "performance", "openings", "time", "coach", "compare", "scout", "wrapped")
WIDTHS = (320, 375, 390, 768, 1024, 1440, 1920)
READY = "state.job?.stage === 'complete' && !document.querySelector('#tab-content .spinner')"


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
        cls.players = {name.lower(): make_games(name, count, seed=seed)[::-1]
                       for name, count, seed in (("Danya-Chan", 360, 1), ("Bravo_Longer-Name", 340, 2), ("Tiny", 6, 3))}
        cls.players["empty"] = []

    def open(self, query="", **options):
        page, self.lichess = open_page(self.browser, self.players, **options)
        self.addCleanup(page.context.close)
        page.goto(self.url + query)
        return page

    def analyze(self, page, name="Danya-Chan"):
        page.fill("#username", name)
        page.click("#search-button")
        page.wait_for_function(READY)

    def query(self, page):
        return page.evaluate("decodeURIComponent(location.search)")

    # -- the opening tree

    def test_opening_tree_and_board_in_both_views(self):
        page = self.open("?user=Danya-Chan", width=375)
        page.wait_for_function(READY)
        open_tab(page, "openings")
        page.wait_for_selector("#best-card")
        self.assertEqual(page.locator("#study-card").count(), 1)
        self.assertEqual(page.locator("#opening-table, .explorer").count(), 0)
        set_mode(page, "advanced")
        page.wait_for_selector(".explorer .board")
        self.assertEqual(page.locator(".sq").count(), 64)
        self.assertEqual(page.locator(".sq[data-piece]").count(), 32)
        page.locator(".branch").first.click()
        self.assertEqual(page.locator(".sq.moved").count(), 2)
        page.click("[data-step=back]")
        self.assertEqual(page.locator(".sq.moved").count(), 0)
        page.click("[data-step=next]")
        self.assertEqual(page.locator(".sq.moved").count(), 2)
        page.click("[data-tree-color=black]")
        self.assertEqual(page.locator(".crumbs button").count(), 1)
        self.assertEqual(page.evaluate("document.documentElement.scrollWidth - innerWidth"), 0)
        self.assertEqual(page.errors, [])

    def test_style_evolution_compares_two_periods(self):
        page = self.open("?user=Danya-Chan&tab=dna&games=500", width=375)
        page.wait_for_selector(".strand")
        self.assertEqual(page.locator(".strand").count(), 3)
        self.assertEqual(page.locator("#evolution-slot").count(), 0)
        set_mode(page, "advanced")
        page.wait_for_selector("#evolution .evo-trait")
        self.assertEqual(page.locator("#evolution .evo-trait").count(), 5)
        latest = page.locator("#evolution .periods").inner_text()
        page.click("[data-evolution=halves]")
        self.assertNotEqual(page.locator("#evolution .periods").inner_text(), latest)
        self.assertEqual(page.evaluate("document.documentElement.scrollWidth - innerWidth"), 0)
        self.assertEqual(page.errors, [])

    def test_wrapped_is_six_cards_that_download_as_shown(self):
        for width, columns in ((1440, 3), (1024, 2), (375, 1), (320, 1)):
            page = self.open("?user=Danya-Chan&tab=wrapped&games=500", width=width)
            page.wait_for_function("document.querySelectorAll('.gallery canvas').length === 6")
            self.assertEqual(page.evaluate(
                "new Set([...document.querySelectorAll('.gallery li')].map(li => li.offsetLeft)).size"), columns, width)
            self.assertEqual(page.evaluate(
                "[...document.querySelectorAll('.gallery, .gallery li, .gallery-view')]"
                ".filter(e => e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1).length"), 0, width)
            self.assertEqual(page.evaluate("document.documentElement.scrollWidth - innerWidth"), 0, width)
            shown = page.evaluate("document.querySelector('.gallery canvas').toDataURL()")
            with page.expect_download() as download:
                page.click(".gallery li[data-card='0'] [data-share=download]")
            with open(download.value.path(), "rb") as file:
                saved = base64.b64encode(file.read()).decode()
            self.assertEqual(shown.split(",", 1)[1], saved, width)
            self.assertEqual(page.errors, [])

    def test_tabs_and_views_ask_lichess_nothing_again(self):
        page = self.open("?user=Danya-Chan&games=500")
        page.wait_for_function("state.job && state.job.stage === 'complete'")
        asked = []
        page.on("request", lambda r: asked.append(r.url) if "lichess.org" in r.url else None)
        for tab in ("dna", "openings", "coach", "wrapped", "overview"):
            open_tab(page, tab)
            set_mode(page, "advanced")
            set_mode(page, "simple")
        self.assertEqual(asked, [])
        self.assertEqual(page.errors, [])

    # -- the sections

    def test_the_dark_square_stands_on_the_open_section(self):
        page = self.open("?user=Danya-Chan", width=1440)
        page.wait_for_function(READY)
        gap = """() => { const tab = $('#tabs [aria-selected=true]').getBoundingClientRect(),
            ink = $('.tab-ink').getBoundingClientRect();
            return Math.max(...['left', 'top', 'right', 'bottom'].map(side => Math.abs(tab[side] - ink[side]))); }"""
        for tab in ("overview", "openings", "wrapped"):
            open_tab(page, tab)
            page.wait_for_timeout(350)  # it moves there
            self.assertLess(page.evaluate(gap), 1.5, tab)
        self.assertEqual(page.errors, [])

    # -- the field: one square per game

    def test_every_game_is_one_square_in_every_layout(self):
        page = self.open("?user=Danya-Chan&games=300", width=1440)
        page.wait_for_function(READY)
        total = page.evaluate("state.report.total")
        sums = page.evaluate("""() => { const games = stageGames();
            return FIELD_VIEWS.map(v => [v, FIELD_GROUPS[v](games).reduce((n, g) => n + g.games.length, 0)]); }""")
        self.assertEqual({n for _, n in sums}, {total})
        wins = page.evaluate("stageGames().filter(g => g.result === 0).length")
        self.assertEqual(wins, page.evaluate("state.report.wins"))
        for view in ("opening", "hour", "color"):
            page.click(f"[data-field={view}]")
            self.assertEqual(page.get_attribute(f"[data-field={view}]", "aria-pressed"), "true")
            self.assertEqual(page.get_attribute("#field-body canvas", "aria-valuemax"), str(total))
        page.focus("#field-body canvas")
        page.keyboard.press("End")
        self.assertRegex(page.inner_text("#field-body .field-readout"), r"Win|Loss|Draw")
        self.assertIn("lichess.org", page.get_attribute("#field-body .field-readout a", "href"))
        open_tab(page, "performance")  # a section brings its own layout back
        self.assertEqual(page.get_attribute("[data-field=opponent]", "aria-pressed"), "true")
        self.assertEqual(page.errors, [])

    def test_the_piece_has_as_many_squares_as_games(self):
        page = self.open("?user=Danya-Chan&games=300&tab=dna", width=1440)
        page.wait_for_function(READY)
        page.wait_for_selector(".field-level")
        self.assertEqual(page.locator(".field-level").count(), 5)
        shapes = page.evaluate("""() => [30, 31, 97, 237, 500, 1999].map(n => {
            const shape = (v) => pieceCells(PIECE_TRAITS.map(key => ({ key, value: v })), n);
            const wide = (s) => s.levels.map(l => l.r)[0];
            const one = shape(20), two = shape(90);
            const cells = new Set(one.cells.map(String));
            return [n, one.cells.length, two.cells.length, cells.size, one.cells.every(([x, y]) => x === 0 || cells.has(String([-x, y]))), wide(one) < wide(two)]; })""")
        for n, one, two, unique, even, wider in shapes:
            self.assertEqual((one, two, unique), (n, n, n))
            self.assertTrue(even and wider, n)
        self.assertEqual(page.errors, [])

    # -- the address of what is on screen

    def test_player_link_opens_and_survives_a_reload(self):
        page = self.open("?user=danya-chan&speed=blitz&games=100&tab=openings")
        page.wait_for_function(READY)
        for _ in range(2):
            self.assertEqual(page.evaluate("[state.dataset.username, state.tab, state.games.length, $('#speed').value, $('#max').value]"),
                             ["Danya-Chan", "openings", 100, "blitz", "100"])
            self.assertEqual(self.query(page), "?user=danya-chan&speed=blitz&games=100&tab=openings")
            page.reload()
            page.wait_for_function(READY)
        self.assertEqual(page.errors, [])

    def test_analysis_puts_the_player_into_the_address_and_back_returns(self):
        page = self.open()
        page.wait_for_selector(".at-home .is-home")
        self.analyze(page)
        self.assertEqual(self.query(page), "?user=Danya-Chan")
        open_tab(page, "dna")
        open_tab(page, "time")
        self.assertEqual(self.query(page), "?user=Danya-Chan&tab=time")
        before = len(self.lichess.calls)
        page.go_back()
        page.wait_for_function("state.tab === 'dna'")
        page.go_back()
        page.wait_for_function("state.tab === 'overview' && state.dataset")
        page.go_forward()
        page.wait_for_function("state.tab === 'dna'")
        page.go_back()
        page.go_back()
        page.wait_for_selector(".at-home .is-home")
        self.assertEqual(self.query(page), "")
        self.assertEqual(len(self.lichess.calls), before, "moving through history must not download anything")
        self.assertEqual(page.errors, [])

    def test_compare_link_opens_the_report_and_survives_a_reload(self):
        page = self.open("?compare=Danya-Chan,Bravo_Longer-Name", theme="light")
        for _ in range(2):
            page.wait_for_selector(".diffs .twin, .diffs .muted:not(:has(.spinner))")
            page.wait_for_selector(".duel .findings:not(:has(.spinner))")
            self.assertEqual(page.locator(".duel-name").all_inner_texts()[0].replace("\u200b", ""), "Danya-Chan")
            self.assertEqual(page.get_attribute("html", "data-theme"), "light")
            self.assertEqual(self.query(page), "?compare=Danya-Chan,Bravo_Longer-Name")
            page.reload()
        self.assertEqual(page.errors, [])

    def test_link_does_not_depend_on_the_previous_visit(self):
        page = self.open()
        page.wait_for_selector(".at-home .is-home")
        self.analyze(page, "Bravo_Longer-Name")
        page.goto(self.url + "?user=Danya-Chan&tab=wrapped")
        page.wait_for_function(READY)
        self.assertEqual(page.evaluate("[state.dataset.username, state.tab]"), ["Danya-Chan", "wrapped"])

    def test_unknown_player_link_explains_itself(self):
        page = self.open("?user=Nobody-Here")
        page.wait_for_selector(".feedback.error")
        page.wait_for_selector(".at-home .is-home")
        self.assertTrue(page.is_visible(".welcome"))
        self.assertEqual(page.input_value("#username"), "Nobody-Here")

    def test_comparison_with_an_unknown_player_keeps_both_names(self):
        page = self.open("?compare=Danya-Chan,Nobody-Here")
        page.wait_for_selector("#comparison [role=alert]")
        self.assertEqual(self.query(page), "?compare=Danya-Chan,Nobody-Here")
        self.assertEqual(page.input_value("#rival"), "Nobody-Here")
        page.fill("#rival", "Bravo_Longer-Name")
        page.click("#compare-form button[type=submit]")
        page.wait_for_selector(".diffs .twin, .diffs .muted:not(:has(.spinner))")
        self.assertEqual(self.query(page), "?compare=Danya-Chan,Bravo_Longer-Name")

    # -- the first screen

    def test_every_question_on_the_first_screen_does_something(self):
        page = self.open()
        page.wait_for_selector(".at-home .is-home")
        for goal in ("dna", "openings"):
            page.locator(f"[data-goal={goal}]").dispatch_event("click")
            self.assertEqual(page.evaluate("document.activeElement.id"), "username")
            self.assertTrue(page.inner_text("#goal-hint"), goal)
        self.assertEqual(page.locator(".goal:visible").count(), 0)  # hidden: the menu lists the same
        self.assertEqual(page.locator(".app").count(), 0)  # the example is not under the first screen
        page.click("#try-example")
        page.wait_for_selector(".app-example .chart-line")
        self.assertFalse(page.is_visible(".welcome"))
        page.click("#go-home")
        page.wait_for_selector(".at-home .is-home")
        self.assertEqual(page.errors, [])
        page.locator("[data-goal=compare]").dispatch_event("click")
        page.wait_for_selector("#compare-me")
        page.click("#go-home")
        page.click("#open-scout")
        page.wait_for_selector("#scout-name")
        page.click("#go-home")
        page.wait_for_selector(".at-home .is-home")
        page.fill("#username", "Danya-Chan")
        page.locator("[data-goal=openings]").dispatch_event("click")
        page.wait_for_function(READY)
        self.assertEqual(page.evaluate("state.tab"), "openings")
        page.click(".brand")
        page.wait_for_selector(".at-home .is-home")
        self.assertEqual(page.input_value("#username"), "")
        self.assertEqual(page.errors, [])

    def test_two_players_can_be_compared_from_the_first_screen(self):
        page = self.open()
        page.locator("[data-goal=compare]").dispatch_event("click")
        page.fill("#compare-me", "Danya-Chan")
        page.fill("#rival", "danya-chan")
        page.click("#compare-form button[type=submit]")
        page.wait_for_selector("#comparison [role=alert]")
        page.fill("#rival", "Bravo_Longer-Name")
        page.click("#compare-form button[type=submit]")
        page.wait_for_selector(".diffs .twin, .diffs .muted:not(:has(.spinner))")
        self.assertEqual(self.query(page), "?compare=Danya-Chan,Bravo_Longer-Name")
        open_tab(page, "overview")
        self.assertEqual(self.query(page), "?user=Danya-Chan&games=500")

    # -- the rating chart

    def test_chart_periods_use_exactly_the_chosen_games(self):
        page = self.open("?user=Danya-Chan&speed=blitz&games=500")
        page.wait_for_function(READY)
        total = page.evaluate("state.report.history.length")
        self.assertGreater(total, 100)
        size = lambda: int(page.get_attribute(".chart-wrap", "aria-valuemax"))
        before = len(self.lichess.calls)
        page.click("[data-range='100']")
        self.assertEqual(size(), 100)
        self.assertEqual(page.evaluate("chartModel(chartSlice(state.report.history)).points.at(-1).id"),
                         page.evaluate("state.report.history.at(-1).id"))
        page.click("[data-range='0']")
        self.assertEqual(size(), total)
        self.assertEqual(page.locator("[data-range='300']").count(), 0)
        self.assertIn(str(total), page.inner_text(".chart-short"))
        self.assertEqual(len(self.lichess.calls), before)
        page.focus(".chart-wrap")
        page.keyboard.press("Home")
        self.assertIn(f"game 1 of {total}", page.inner_text("#chart-tooltip"))
        self.assertIn("lichess.org", page.get_attribute("#chart-tooltip a", "href"))
        self.assertEqual(page.errors, [])

    # -- every section, size, language and theme

    def test_all_sections_fit_every_width(self):
        page = self.open("?user=Danya-Chan&games=500")
        page.wait_for_function(READY)
        open_tab(page, "compare")
        page.fill("#rival", "Bravo_Longer-Name")
        page.click("#compare-form button[type=submit]")
        page.wait_for_selector(".duel .findings:not(:has(.spinner))")
        open_tab(page, "scout")
        page.fill("#scout-name", "Bravo_Longer-Name")
        page.click("#scout-form button[type=submit]")
        page.wait_for_selector(".scout-notes")
        for language in ("en", "ru"):
            page.click(f"[data-lang={language}]")
            for mode in ("simple", "advanced"):
                set_mode(page, mode)
                for tab in TABS:
                    page.set_viewport_size({"width": 1440, "height": 800})
                    open_tab(page, tab)
                    page.wait_for_function("!document.querySelector('#tab-content .spinner')")
                    where = (language, mode, tab)
                    self.assertNotRegex(page.inner_text("main"), r"undefined|NaN|\[object|\{\w+\}|\.\.(?!\.)", where)
                    for width in WIDTHS:
                        page.set_viewport_size({"width": width, "height": 800})
                        self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth - innerWidth"), 0, (width, *where))
                    self.assertEqual(page.locator(".mode-switch").count(), 1, where)
        self.assertEqual(page.errors, [])

    def test_sections_are_one_row_of_nine(self):
        page = self.open("?user=Danya-Chan", width=1440)
        page.wait_for_function(READY)
        spots = page.eval_on_selector_all(".tab", "tabs => tabs.map(t => { const b = t.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top)]; })")
        self.assertEqual((len(spots), len({x for x, _ in spots}), len({y for _, y in spots})), (9, 9, 1))
        open_tab(page, "openings")
        page.evaluate("scrollTo(0, 400)")
        self.assertAlmostEqual(page.locator(".topbar").bounding_box()["y"], 0, delta=1)  # stays while the page scrolls
        page.focus("#tab-openings")
        for key, tab in (("ArrowRight", "time"), ("ArrowUp", "openings"), ("ArrowDown", "time")):
            page.keyboard.press(key)
            self.assertEqual(page.evaluate("[state.tab, document.activeElement.id]"), [tab, "tab-" + tab])
        self.assertEqual(page.errors, [])

    def test_the_search_settings_close_with_the_page_untouched(self):
        page = self.open("?user=Danya-Chan", width=1440)
        page.wait_for_function(READY)
        before = page.locator("#stage").bounding_box()["y"]
        page.click("#search-form summary")
        self.assertTrue(page.is_visible("#speed-dd"))
        self.assertEqual(page.locator("#stage").bounding_box()["y"], before)  # a panel over the page
        page.mouse.click(900, 700)
        self.assertFalse(page.is_visible("#speed-dd"))
        self.assertEqual(page.errors, [])

    def test_lists_open_next_to_their_field_on_a_scrolled_page(self):
        for width in (1340, 375):
            page = self.open("?compare=Danya-Chan,Bravo_Longer-Name", width=width)
            page.wait_for_selector(".duel .findings:not(:has(.spinner))")
            set_mode(page, "advanced")
            for name in ("speed", "color", "format"):
                field = page.locator(f"#mu-{name}-dd")
                for block in ("start", "center", "end"):
                    field.evaluate("(e, block) => e.scrollIntoView({ block })", block)
                    field.click()
                    a, b = field.bounding_box(), page.locator("#dd-list").bounding_box()
                    gap = max(b["y"] - a["y"] - a["height"], a["y"] - b["y"] - b["height"])
                    self.assertTrue(0 <= gap <= 8, (width, name, block, gap))
                    self.assertAlmostEqual(a["x"], b["x"], delta=1)
                    page.keyboard.press("Escape")
            page.click("#mu-color-dd")
            page.click("#dd-option-0")
            self.assertEqual(page.input_value("#mu-color"), "white")

    def test_the_page_has_one_left_edge(self):
        for width in (1440, 1920):
            page = self.open("?user=Danya-Chan", width=width)
            page.wait_for_function(READY)
            edges = [page.locator(s).bounding_box()["x"] for s in ("#search-form", ".profile-name h2", "#field-body canvas", "#tab-content")]
            self.assertLess(max(edges) - min(edges), 1.5)
            self.assertAlmostEqual(edges[0], page.locator(".brand").bounding_box()["x"], delta=1.5)  # header and page share it

    def test_the_selected_period_stays_gold_under_the_pointer(self):
        page = self.open("?user=Danya-Chan")
        page.wait_for_function(READY)
        chosen = page.locator(".seg [aria-pressed=true]")
        colour = "b => getComputedStyle(b).backgroundColor"
        before = chosen.evaluate(colour)
        chosen.hover()
        page.wait_for_timeout(300)
        self.assertEqual(chosen.evaluate(colour), before)

    def test_on_a_phone_the_board_opens_from_the_bottom(self):
        page = self.open("?user=Danya-Chan&tab=wrapped", width=375, height=700)
        page.wait_for_function(READY)
        self.assertFalse(page.is_visible("#tabs"))
        self.assertEqual(page.inner_text("#nav-current"), "Recap")
        page.evaluate("scrollTo(0, 600)")
        bar = page.locator("#nav-toggle").bounding_box()
        self.assertAlmostEqual(bar["y"] + bar["height"], 700, delta=1)
        page.click("#nav-toggle")
        self.assertEqual(page.get_attribute("#nav-toggle", "aria-expanded"), "true")
        self.assertEqual(page.locator(".tab:visible").count(), 9)
        page.keyboard.press("Escape")
        self.assertFalse(page.is_visible("#tabs"))
        open_tab(page, "time")
        self.assertFalse(page.is_visible("#tabs"))
        top = page.locator("#stage").bounding_box()["y"]
        self.assertTrue(-1 <= top < 200, top)  # a new section starts at its beginning

    def test_simple_or_advanced_is_in_one_place_and_downloads_nothing(self):
        page = self.open("?user=Danya-Chan")
        page.wait_for_function(READY)
        before, places = len(self.lichess.calls), set()
        for tab in TABS:
            open_tab(page, tab)
            box = page.locator(".mode-switch").bounding_box()
            places.add((round(box["x"]), round(box["y"])))
            for mode in ("advanced", "simple"):
                set_mode(page, mode)
        self.assertEqual(len(places), 1)
        self.assertEqual(len(self.lichess.calls), before)

    def test_the_mode_is_in_the_header_only_while_a_report_is_open(self):
        for width in (375, 768, 1440):
            page = self.open(width=width, language="ru")
            page.wait_for_selector(".at-home .is-home")
            self.assertFalse(page.is_visible("#mode-box"), width)
            for tool in ("compare", "scout"):
                page.locator("[data-goal=compare]" if tool == "compare" else "#open-scout").dispatch_event("click")
                self.assertTrue(page.is_visible("#mode-box"), (width, tool))
                page.click("#go-home")
                page.wait_for_selector(".at-home .is-home")
                self.assertFalse(page.is_visible("#mode-box"), (width, tool))
            self.analyze(page)
            set_mode(page, "advanced")
            for tab in TABS:
                open_tab(page, tab)
                self.assertTrue(page.is_visible("#mode-box"), (width, tab))
                self.assertEqual(page.locator("[data-mode]").count(), 2, (width, tab))
                self.assertEqual(page.evaluate("[uiMode, state.tab]"), ["advanced", tab])
                self.assertEqual(page.locator("[data-mode][aria-pressed=true]").evaluate("(b) => b.textContent"), "Подробный")
            page.click(".brand")
            page.wait_for_selector(".at-home .is-home")
            self.assertFalse(page.is_visible("#mode-box"), width)
            self.assertEqual(page.errors, [])

    def test_the_mode_menu_by_keyboard(self):
        page = self.open("?user=Danya-Chan&tab=openings", width=375)
        page.wait_for_function(READY)
        focused = "document.activeElement.id || document.activeElement.dataset.mode"
        page.focus("#mode-menu")
        self.assertEqual(page.get_attribute("#mode-menu", "aria-label"), "Level of detail: Simple")
        page.keyboard.press("Enter")
        self.assertEqual((page.get_attribute("#mode-menu", "aria-expanded"), page.evaluate(focused)), ("true", "simple"))
        page.keyboard.press("Escape")
        self.assertEqual((page.is_visible("#mode-switch"), page.evaluate(focused)), (False, "mode-menu"))
        page.keyboard.press("Enter")
        page.keyboard.press("Tab")
        page.keyboard.press("Enter")
        self.assertEqual(page.evaluate("[uiMode, state.tab]"), ["advanced", "openings"])
        self.assertEqual((page.is_visible("#mode-switch"), page.evaluate(focused)), (False, "mode-menu"))
        self.assertEqual(page.get_attribute("#mode-menu", "aria-label"), "Level of detail: Detailed")
        page.click("#mode-menu")
        page.mouse.click(10, 600)
        self.assertFalse(page.is_visible("#mode-switch"))

    def test_the_header_never_overlaps_itself(self):
        page = self.open("?user=Danya-Chan")
        page.wait_for_function(READY)
        for language in ("en", "ru"):
            page.click(f"[data-lang={language}]")
            for width in (320, 361, 375, 390, 641, 768, 1001, 1121, 1440):
                page.set_viewport_size({"width": width, "height": 800})
                gaps = page.evaluate("""() => { const boxes = [...document.querySelectorAll('.brand > *, .tools > *')]
                    .map((e) => e.getBoundingClientRect()).filter((r) => r.width);
                    const apart = (a, b) => Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom);
                    return boxes.flatMap((a, i) => boxes.slice(i + 1).map((b) => apart(a, b))).concat(boxes.map((r) => innerWidth - r.right)); }""")
                self.assertGreaterEqual(min(gaps), 0, (language, width, gaps))

    def test_comparison_has_one_link_and_one_picture_button(self):
        for mode in ("simple", "advanced"):
            page = self.open("?compare=Danya-Chan,Bravo_Longer-Name", mode=mode)
            page.wait_for_selector(".duel .findings:not(:has(.spinner))")
            self.assertEqual(page.locator(".duel-actions button").all_inner_texts(), ["Copy link"])
            # The picture is chosen and taken under it: one button there too.
            self.assertEqual(page.locator(".duel-cards [data-share=download]").count(), 1)
        self.assertTrue(page.is_visible("#cmp-details"))

    def test_explanations_float_and_never_move_the_page(self):
        for width in (1280, 375):
            page = self.open("?user=Danya-Chan&tab=dna", width=width)
            page.wait_for_selector(".strand")
            height = page.evaluate("document.documentElement.scrollHeight")
            page.locator("button.info").first.click()
            box = page.locator(".tip:not([hidden])").bounding_box()
            self.assertEqual(page.evaluate("document.documentElement.scrollHeight"), height)
            self.assertTrue(box["x"] >= 0 and box["x"] + box["width"] <= width and box["y"] >= 0)
            page.keyboard.press("Escape")
            self.assertEqual(page.locator(".tip:not([hidden])").count(), 0)

    def test_png_cards_in_both_themes_and_modes(self):
        for theme, mode in (("dark", "simple"), ("light", "advanced")):
            page = self.open("?compare=Danya-Chan,Bravo_Longer-Name", theme=theme, mode=mode)
            page.wait_for_selector(".duel .findings:not(:has(.spinner))")
            for tab in ("compare", "dna", "wrapped"):
                open_tab(page, tab)
                page.wait_for_selector("[data-share=download]")
                with page.expect_download() as download:
                    page.click("[data-share=download]")
                with open(download.value.path(), "rb") as stream:
                    size = (2160, 2700) if tab == "compare" else (1080, 1350)
                    self.assertEqual(struct.unpack(">II", stream.read(24)[16:24]), size)
            self.assertEqual(page.errors, [])

    # -- little or no data

    def test_small_and_empty_samples_say_so(self):
        page = self.open("?user=Tiny")
        page.wait_for_function(READY)
        for tab in TABS:
            open_tab(page, tab)
            page.wait_for_function("!document.querySelector('#tab-content .spinner')")
            self.assertNotRegex(page.inner_text("main"), r"undefined|NaN|\[object", tab)
        open_tab(page, "dna")
        self.assertIn("6", page.inner_text("#tab-content .empty"))
        self.analyze_empty(page)
        self.assertEqual(page.errors, [])

    def analyze_empty(self, page):
        page.fill("#username", "Empty")
        page.click("#search-button")
        page.wait_for_selector(".card.empty")
        self.assertFalse(page.is_visible(".welcome"))  # this is the player's page, not the first screen

    def test_a_stale_page_replaces_itself_once(self):
        page, _ = open_page(self.browser, self.players)
        self.addCleanup(page.context.close)
        loads = []
        page.on("framenavigated", lambda frame: loads.append(frame.url))
        page.route("**/version.json*", lambda route: route.fulfill(json={"build": "newer"}))
        page.goto(self.url)
        page.wait_for_selector(".version-bar")
        self.assertEqual(len(loads), 2)
        self.assertEqual(page.errors, [])


if __name__ == "__main__":
    unittest.main()
