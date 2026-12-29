"""The rating chart on 2 to 5000 games, long pauses, repeated timestamps and bad values."""
import unittest
from pathlib import Path

try:
    from playwright.sync_api import sync_playwright
except ImportError:  # optional, like the other browser tests
    sync_playwright = None

PAGE = Path(__file__).resolve().parents[1] / "dist" / "index.html"
DAY = 86_400_000
START = 1_700_000_000_000


def history(n, per_day=6, start=START, rating=1500):
    return [{"date": start + i // per_day * DAY + i % per_day * 600_000,
             "rating": rating + (i * 37) % 120 - 60, "id": str(i)} for i in range(n)]


@unittest.skipIf(sync_playwright is None, "playwright is not installed")
class ChartTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.runner = sync_playwright().start()
        cls.browser = cls.runner.chromium.launch()
        cls.page = cls.browser.new_page()
        cls.page.goto(PAGE.as_uri())
        cls.page.wait_for_function("typeof chartModel === 'function' && state.profile")

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.runner.stop()

    def model(self, games):
        return self.page.evaluate("""games => { const m = chartModel(games); return m && {
            n: m.points.length, lines: (chartHTML(games).match(/class="chart-line"/g) || []).length,
            ratings: m.points.map(p => p.rating), low: m.low, high: m.high, lo: m.lo, hi: m.hi, x: m.points.map(p => p.x) }; }""", games)

    def test_every_game_is_one_point_with_its_real_rating(self):
        for n in (2, 10, 100, 300, 1000, 5000):
            with self.subTest(n=n):
                games = history(n)
                m = self.model(games)
                self.assertEqual(m["ratings"], [g["rating"] for g in games])  # nothing averaged, dropped or moved
                self.assertEqual((m["low"], m["high"]), (min(m["ratings"]), max(m["ratings"])))
                self.assertTrue(m["lo"] <= m["low"] <= m["high"] <= m["hi"])
                self.assertEqual(m["x"], sorted(m["x"]))
                self.assertAlmostEqual(m["x"][0], 0)
                self.assertAlmostEqual(m["x"][-1], 100)

    def test_one_unbroken_line_with_equal_steps(self):
        """Breaks of any length change neither the line nor the step: the axis counts games."""
        games = history(5) + history(100, start=START + 300 * DAY) + history(100, start=START + 900 * DAY, rating=1800)
        m = self.model(games)
        self.assertEqual(m["lines"], 1)
        steps = {round(b - a, 6) for a, b in zip(m["x"], m["x"][1:])}
        self.assertEqual(len(steps), 1)
        html = self.page.evaluate("g => chartHTML(g)", games)
        self.assertEqual(html.count("M0.00,"), 1)
        self.assertEqual(html.split('class="chart-line" d="')[1].split('"')[0].count("L"), 204)  # real games only

    def test_axis_names_games_not_dates(self):
        for n in (1, 2, 7, 99, 100, 237, 300, 1000, 5000):
            ticks = self.page.evaluate("n => chartTicks(n, 6)", n)
            self.assertEqual((ticks[0], ticks[-1]), (1, n))
            self.assertEqual(ticks, sorted(set(ticks)))
            self.assertLessEqual(len(ticks), 8)

    def test_order_duplicates_and_missing_values(self):
        games = history(50)
        messy = list(reversed(games)) + [{"date": None, "rating": 9999}, {"date": START, "rating": None}]
        self.assertEqual(self.model(messy), self.model(games))
        same = self.model([{"date": START, "rating": 1500}] * 3)
        self.assertEqual((same["n"], same["lines"]), (3, 1))
        self.assertIsNone(self.model([]))
        self.assertIn("at least two", self.page.evaluate("g => chartHTML(g)", history(1)))

    def test_change_counts_from_before_the_first_game(self):
        games = [{"date": START, "rating": 1505, "before": 1500}, {"date": START + DAY, "rating": 1520, "before": 1505}]
        self.assertIn(">+20</strong>", self.page.evaluate("g => chartHTML(g)", games))

    def test_the_strip_marks_every_result(self):
        games = history(30)
        self.assertNotIn("chart-strip", self.page.evaluate("g => chartHTML(g)", games))  # results unknown: no strip
        for i, game in enumerate(games):
            game["result"] = ("win", "loss", "draw")[i % 3]
        html = self.page.evaluate("g => chartHTML(g)", games)
        self.assertEqual([html.count(f'<rect class="{r}"') for r in ("win", "loss", "draw")], [10, 10, 10])

    def test_range_is_the_latest_games(self):
        got = self.page.evaluate("g => [0, 100, 300].map(r => { state.chartRange = r; const s = chartSlice(g); return [s.length, s.at(-1).id]; })", history(1000))
        self.assertEqual(got, [[1000, "999"], [100, "999"], [300, "999"]])
        # Too few games: the period is shown, cannot be pressed, and the reason is given.
        card = self.page.evaluate("g => { state.chartRange = 300; return chartCard({history: g}); }", history(50))
        self.assertEqual(card.count("data-range"), 0)  # nothing to choose: every period is all of them
        self.assertIn("Games loaded in this time control: 50", card)
        self.assertEqual(self.page.evaluate("state.chartRange"), 300)  # the choice waits for a longer history


if __name__ == "__main__":
    unittest.main()
