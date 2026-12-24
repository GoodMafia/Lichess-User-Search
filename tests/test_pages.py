"""What a visitor does, on the built page: links, reload, Back, the first screen, every section and size."""

import struct
import unittest

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None

from tests.page_bench import open_page, open_tab, serve
from tests.synthetic import make_games

TABS = ("overview", "dna", "performance", "openings", "time", "compare", "scout", "wrapped")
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

    # -- the sidebar

    def test_sidebar_and_header_slide_open_as_one_piece(self):
        # Reduced motion on purpose: the slide must not turn into a jump there either.
        page = self.open(reduced_motion="reduce", width=1440)
        page.wait_for_selector("#tab-overview")
        edges = """() => { const pin = $('#nav-pin');
            return [$('#tabs').getBoundingClientRect().right,
                    pin.getBoundingClientRect().left + parseFloat(getComputedStyle(pin, '::after').left) + 1]; }"""
        page.mouse.move(900, 400)
        self.assertEqual(page.evaluate(edges), [72, 72])
        page.evaluate("""(edges) => { const read = eval(edges); window.seen = [];
            const step = () => { window.seen.push(read()); if (window.seen.length < 60) requestAnimationFrame(step); };
            $('#side').addEventListener('mouseenter', step, { once: true }); }""", edges)
        page.mouse.move(30, 300)
        page.wait_for_function("window.seen.length === 60")
        seen = page.evaluate("window.seen")
        self.assertEqual(seen[-1], [236, 236])
        self.assertGreater(len({round(side) for side, _ in seen if 80 < side < 228}), 4)
        for side, line in seen:
            self.assertAlmostEqual(side, line, delta=2)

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
            page.click(f"[data-goal={goal}]")
            self.assertEqual(page.evaluate("document.activeElement.id"), "username")
            self.assertTrue(page.inner_text("#goal-hint"), goal)
        self.assertEqual(page.locator(".goal:visible").count(), 4)
        self.assertEqual(page.locator(".app").count(), 0)  # the example is not under the first screen
        page.click("#try-example")
        page.wait_for_selector(".app-example .chart-line")
        self.assertFalse(page.is_visible(".welcome"))
        page.click("#go-home")
        page.wait_for_selector(".at-home .is-home")
        self.assertEqual(page.errors, [])
        page.click("[data-goal=compare]")
        page.wait_for_selector("#compare-me")
        page.click("#go-home")
        page.click("#open-scout")
        page.wait_for_selector("#scout-name")
        page.click("#go-home")
        page.wait_for_selector(".at-home .is-home")
        page.fill("#username", "Danya-Chan")
        page.click("[data-goal=openings]")
        page.wait_for_function(READY)
        self.assertEqual(page.evaluate("state.tab"), "openings")
        page.click(".brand")
        page.wait_for_selector(".at-home .is-home")
        self.assertEqual(page.input_value("#username"), "")
        self.assertEqual(page.errors, [])

    def test_two_players_can_be_compared_from_the_first_screen(self):
        page = self.open()
        page.click("[data-goal=compare]")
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
        self.assertTrue(page.is_disabled("[data-range='300']"))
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
                page.click(f".mode-switch [data-mode={mode}]")
                for tab in TABS:
                    page.set_viewport_size({"width": 1440, "height": 800})
                    open_tab(page, tab)
                    page.wait_for_function("!document.querySelector('#tab-content .spinner')")
                    where = (language, mode, tab)
                    self.assertNotRegex(page.inner_text("#content"), r"undefined|NaN|\[object|\{\w+\}|\.\.(?!\.)", where)
                    for width in WIDTHS:
                        page.set_viewport_size({"width": width, "height": 800})
                        self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth - innerWidth"), 0, (width, *where))
                    self.assertEqual(page.locator(".mode-switch").count(), 1, where)
        self.assertEqual(page.errors, [])

    def test_sidebar_opens_over_the_page(self):
        page = self.open("?user=Danya-Chan", width=1440)
        page.wait_for_function(READY)
        width = lambda: page.locator("#tabs").bounding_box()["width"]
        content = page.locator("#tab-content").bounding_box()
        self.assertEqual(width(), 72)
        box = page.locator("#tabs").bounding_box()
        self.assertEqual((box["x"], box["y"]), (0, page.locator(".topbar").bounding_box()["height"]))
        self.assertEqual(box["y"] + box["height"], page.viewport_size["height"])
        page.mouse.move(30, 200)
        page.wait_for_function("document.querySelector('#tabs').offsetWidth === 236")
        self.assertEqual(page.locator("#tab-content").bounding_box(), content)
        page.click("[data-tab=openings]")
        page.mouse.move(900, 400)
        page.wait_for_function("document.querySelector('#tabs').offsetWidth === 72")
        page.evaluate("scrollTo(0, 400)")
        self.assertGreaterEqual(page.locator("#tabs").bounding_box()["y"], 0)  # stays while the page scrolls
        page.focus("#tab-openings")
        page.keyboard.press("ArrowDown")
        self.assertEqual(page.evaluate("[state.tab, document.activeElement.id]"), ["time", "tab-time"])
        self.assertEqual(page.errors, [])

    def test_a_pinned_menu_makes_room_and_is_remembered(self):
        page = self.open("?user=Danya-Chan", width=1440)
        page.wait_for_function(READY)
        for _ in range(2):
            if page.get_attribute("#nav-pin", "aria-expanded") == "false":
                page.click("#nav-pin")
            page.mouse.move(900, 500)
            page.wait_for_function("document.querySelector('#tab-content').getBoundingClientRect().left >= 236")
            page.wait_for_function("document.querySelector('#tabs').offsetWidth === 236")
            self.assertEqual(page.evaluate("getComputedStyle(document.querySelector('.nav-dim')).display"), "none")
            page.reload()
            page.wait_for_function(READY)
            self.assertEqual(page.get_attribute("#nav-pin", "aria-expanded"), "true")
        self.assertEqual(page.errors, [])

    def test_lists_open_next_to_their_field_on_a_scrolled_page(self):
        for width in (1340, 375):
            page = self.open("?compare=Danya-Chan,Bravo_Longer-Name", width=width)
            page.wait_for_selector(".duel .findings:not(:has(.spinner))")
            page.click("details.fold summary")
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

    def test_wide_windows_are_used(self):
        for width in (1440, 1920):
            page = self.open("?user=Danya-Chan", width=width)
            page.wait_for_function(READY)
            box = page.locator("#tab-content").bounding_box()
            self.assertGreater(box["width"], width * .85)
            self.assertLess(box["x"], 110)  # starts right after the sidebar
            self.assertEqual(page.locator(".topbar").bounding_box()["width"], page.evaluate("document.documentElement.clientWidth"))

    def test_the_selected_period_stays_gold_under_the_pointer(self):
        page = self.open("?user=Danya-Chan")
        page.wait_for_function(READY)
        chosen = page.locator(".seg [aria-pressed=true]")
        colour = "b => getComputedStyle(b).backgroundColor"
        before = chosen.evaluate(colour)
        chosen.hover()
        page.wait_for_timeout(300)
        self.assertEqual(chosen.evaluate(colour), before)

    def test_on_a_phone_the_sections_are_a_menu(self):
        page = self.open("?user=Danya-Chan&tab=wrapped", width=375, height=700)
        page.wait_for_function(READY)
        self.assertFalse(page.is_visible("#tabs"))
        page.evaluate("scrollTo(0, 600)")
        self.assertAlmostEqual(page.locator("#side").bounding_box()["y"], 0, delta=1)
        page.click("#nav-toggle")
        self.assertEqual(page.get_attribute("#nav-toggle", "aria-expanded"), "true")
        self.assertEqual(page.locator(".tab:visible").count(), 8)
        page.keyboard.press("Escape")
        self.assertFalse(page.is_visible("#tabs"))
        open_tab(page, "time")
        self.assertFalse(page.is_visible("#tabs"))
        top = page.locator(".app").bounding_box()["y"]
        self.assertTrue(0 <= top < 200, top)  # a new section starts at its beginning

    def test_simple_or_advanced_is_in_one_place_and_downloads_nothing(self):
        page = self.open("?user=Danya-Chan")
        page.wait_for_function(READY)
        before, places = len(self.lichess.calls), set()
        for tab in TABS:
            open_tab(page, tab)
            box = page.locator(".mode-switch").bounding_box()
            places.add((round(box["x"]), round(box["y"] + page.evaluate("scrollY"))))
            for mode in ("advanced", "simple"):
                page.click(f"[data-mode={mode}]")
        self.assertEqual(len(places), 1)
        self.assertEqual(len(self.lichess.calls), before)

    def test_comparison_has_one_link_and_one_picture_button(self):
        for mode in ("simple", "advanced"):
            page = self.open("?compare=Danya-Chan,Bravo_Longer-Name", mode=mode)
            page.wait_for_selector(".duel .findings:not(:has(.spinner))")
            self.assertEqual(page.locator(".duel-actions button").all_inner_texts(), ["Copy link", "Download PNG"])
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
                    self.assertEqual(struct.unpack(">II", stream.read(24)[16:24]), (1080, 1350))
            self.assertEqual(page.errors, [])

    # -- little or no data

    def test_small_and_empty_samples_say_so(self):
        page = self.open("?user=Tiny")
        page.wait_for_function(READY)
        for tab in TABS:
            open_tab(page, tab)
            page.wait_for_function("!document.querySelector('#tab-content .spinner')")
            self.assertNotRegex(page.inner_text("#content"), r"undefined|NaN|\[object", tab)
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
