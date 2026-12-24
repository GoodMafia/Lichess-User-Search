"""Coach priorities come only from findings, and the plan always has seven days."""

from pathlib import Path
import json
import unittest

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None

from dist.engine import reports
from dist.engine.coach import MIN_GAMES, coach
from tests.test_tree import ITALIAN, SICILIAN, series


def weak_line():
    return series(0, 30, SICILIAN, ["loss", "loss", "loss", "loss", "win"]) \
        + series(100, 40, ITALIAN, ["win", "win", "win", "loss", "draw"])


def kinds(result):
    return [p["kind"] for p in result["priorities"]]


class CoachTest(unittest.TestCase):
    def test_empty_history_has_no_plan(self):
        result = coach([], "Alpha")
        self.assertEqual((result["n"], result["priorities"], result["plan"]), (0, [], []))

    def test_small_sample_gives_no_conclusions_but_reviews_real_games(self):
        games = series(0, MIN_GAMES - 1, SICILIAN, ["loss"])
        result = coach(games, "Alpha")
        self.assertEqual(result["priorities"], [])
        self.assertEqual(len(result["plan"]), 7)
        self.assertEqual(result["plan"][0]["type"], "losses")
        self.assertTrue(set(result["plan"][0]["ids"]) <= {g["id"] for g in games})

    def test_a_weak_line_becomes_a_priority_with_its_games(self):
        games = weak_line()
        result = coach(games, "Alpha")
        first = result["priorities"][0]
        self.assertEqual(first["kind"], "leak")
        self.assertEqual(first["moves"][:2], ["e4", "c5"])
        self.assertEqual(len(first["ids"]), 3)
        plan = result["plan"]
        self.assertEqual([t["day"] for t in plan], list(range(1, 8)))
        self.assertEqual([t["type"] for t in plan][:2], ["review", "practice"])
        self.assertEqual(plan[-1]["type"], "check")
        self.assertEqual(len({t["key"] for t in plan}), 7)
        # The opening family of the flagged line is not listed a second time.
        self.assertNotIn("opening", kinds(result))

    def test_no_more_than_three_and_two_about_openings(self):
        games = weak_line() + series(300, 60, "d4 d5 c4 e6", ["loss", "loss", "loss", "win"], color="black",
                                     name="Queen's Gambit Declined", status="outoftime")
        result = coach(games, "Alpha")
        self.assertLessEqual(len(result["priorities"]), 3)
        self.assertLessEqual(sum(k in ("leak", "opening", "color") for k in kinds(result)), 2)
        self.assertEqual(len(result["plan"]), 7)

    def test_losses_on_time(self):
        games = series(0, 40, ITALIAN, ["loss"], status="outoftime") + series(100, 40, ITALIAN, ["win"])
        found = [p for p in coach(games, "Alpha")["priorities"] if p["kind"] == "timeouts"]
        self.assertEqual((found[0]["count"], found[0]["n"], found[0]["level"]), (40, 40, "fact"))

    def test_even_results_give_no_priority(self):
        games = series(0, 80, ITALIAN, ["win", "loss"])
        self.assertEqual(coach(games, "Alpha")["priorities"], [])

    def test_one_time_control(self):
        games = series(0, 40, ITALIAN, ["win", "loss"]) + series(100, 45, SICILIAN, ["loss"], speed="rapid")
        result = coach(games, "Alpha", "blitz")
        self.assertEqual((result["n"], result["speed"]), (40, "blitz"))
        self.assertEqual(coach(games, "Alpha")["speed"], "rapid")

    def test_a_small_history_gets_seven_different_days(self):
        plan = coach(series(0, 6, ITALIAN, ["loss", "win"]), "Alpha")["plan"]
        self.assertEqual(len(plan), 7)
        self.assertEqual(len({(t["type"], t.get("color")) for t in plan}), 7)

    def test_progress_counts_the_same_measures_on_later_games(self):
        games = weak_line()
        before = coach(games, "Alpha")
        watch = before["priorities"] + before["openings"]
        since = max(g["createdAt"] for g in games)
        nothing = coach(games, "Alpha", since=since, watch=watch)["progress"]
        self.assertEqual((nothing["n"], nothing["score"], nothing["measures"][0]["n"]), (0, None, 0))
        later = series(1000, 12, SICILIAN, ["win"])
        progress = coach(games + later, "Alpha", since=since, watch=watch)["progress"]
        self.assertEqual((progress["n"], progress["score"]), (12, 1.0))
        first = progress["measures"][0]
        self.assertEqual((first["n"], first["score"]), (12, 1.0))
        # What was measured when the plan was made is left as it was.
        self.assertEqual(before["priorities"][0]["measure"], {"n": 30, "score": 0.2})

    def test_progress_ignores_measures_it_did_not_write(self):
        games = weak_line()
        junk = [None, "x", {"kind": "leak"}, {"kind": "nope"}, {"kind": "tilt", "after": "l9"}]
        progress = coach(games, "Alpha", since=0, watch=junk)["progress"]
        self.assertEqual(progress["measures"], [None] * len(junk))

    def test_report_kind(self):
        self.assertEqual(len(reports.build_report("coach", weak_line(), "Alpha", {}, None)["plan"]), 7)

PAGE = (Path(__file__).resolve().parents[1] / "dist" / "index.html").as_uri()


@unittest.skipIf(sync_playwright is None, "Playwright is not installed")
class CoachHistoryPageTest(unittest.TestCase):
    """Saved plans as the page keeps, exports and reads them back."""

    @classmethod
    def setUpClass(cls):
        playwright = sync_playwright().start()
        cls.addClassCleanup(playwright.stop)
        try:
            cls.browser = playwright.chromium.launch()
        except Exception as error:
            raise unittest.SkipTest(f"Chromium unavailable: {error}")
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        self.page = self.browser.new_page()
        self.addCleanup(self.page.close)
        self.page.route("http*://**", lambda route: route.abort())
        self.page.goto(PAGE)
        self.page.wait_for_function("typeof importProgress === 'function'")

    def entry(self, **extra):
        finding = {"kind": "timeouts", "key": "timeouts:clock", "share": 0.4, "count": 8, "n": 20,
                   "measure": {"n": 20, "share": 0.4}}
        tasks = [{"type": "review", "key": "review:timeouts:clock", "ref": 0, "day": 1, "ids": ["abcd1234"]}]
        return {"id": "1", "created": 1_700_000_000_000, "speed": "blitz", "n": 60, "rating": 1500,
                "score": 0.5, "priorities": [finding], "openings": [], "tasks": tasks, "done": [], **extra}

    def load(self, players, kind="coach-progress"):
        content = json.dumps({"kind": kind, "players": players})
        return self.page.evaluate("(c) => importProgress(c)", content)

    def stored(self):
        return self.page.evaluate("JSON.parse(JSON.stringify(coachHistory()))")

    def test_import_keeps_ticks_from_both_sides(self):
        self.assertEqual(self.load({"alpha": [self.entry(done=["review:timeouts:clock"], checked=5)]}), 1)
        self.assertEqual(self.load({"alpha": [self.entry()], "chesscom:alpha": [self.entry()]}), 2)
        players = self.stored()
        self.assertEqual(sorted(players), ["alpha", "chesscom:alpha"])
        self.assertEqual(players["alpha"][0]["done"], ["review:timeouts:clock"])
        self.assertEqual(players["alpha"][0]["checked"], 5)

    def test_import_takes_only_what_the_page_writes(self):
        self.assertEqual(self.load({"alpha": [self.entry()]}, kind="other"), 0)
        self.assertEqual(self.page.evaluate("importProgress('not json')"), 0)
        hostile = self.entry(priorities=[{"kind": "<img src=x onerror=alert(1)>"}])
        self.assertEqual(self.load({"a b": [self.entry()], "alpha": [hostile]}), 0)
        # A key that would replace an object's prototype stays an ordinary name.
        self.load({"__proto__": [self.entry()]})
        self.assertIsNone(self.page.evaluate("({})[0] ?? null"))
        odd = self.entry(extra="<b>", done=["nothing:like:this"])
        odd["tasks"][0]["ids"] = ['"><img src=x>']
        self.assertEqual(self.load({"alpha": [odd]}), 1)
        kept = self.stored()["alpha"][0]
        self.assertNotIn("extra", kept)
        self.assertEqual((kept["done"], kept["tasks"][0]["ids"]), ([], []))


if __name__ == "__main__":
    unittest.main()
