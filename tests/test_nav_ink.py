"""The dark square of the section board stays under the open section after Chess Lab."""
from pathlib import Path
import unittest

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None

PAGE = (Path(__file__).resolve().parents[1] / "dist" / "index.html").as_uri()

# Where the square is, against where the selected section is.
STATE = """() => { const ink = document.querySelector('.tab-ink'), on = document.querySelector('.tab[aria-selected=true]');
  const a = ink.getBoundingClientRect(), b = on.getBoundingClientRect();
  return [on.dataset.tab, Math.round(a.left - b.left), Math.round(a.top - b.top)]; }"""


@unittest.skipUnless(sync_playwright, "Playwright is not installed")
class NavInkTest(unittest.TestCase):
    def test_square_follows_the_section_after_leaving_the_lab(self):
        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page(viewport={"width": 1366, "height": 800})
            page.route("http*://**", lambda route: route.abort())
            page.goto(PAGE, wait_until="domcontentloaded")
            # Show the board on a section far from the first square, without loading any games.
            page.evaluate("() => { state.tab = 'time'; paintNav(true); "
                          "document.querySelectorAll('.tab').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === 'time'))); "
                          "moveInk(); }")
            page.wait_for_timeout(500)
            self.assertEqual(page.evaluate(STATE), ["time", 0, 0])
            page.click("#lab-open")
            page.wait_for_selector("#lab-exit")
            page.click("#lab-exit")
            page.wait_for_timeout(500)
            self.assertEqual(page.evaluate(STATE), ["time", 0, 0])
            browser.close()


if __name__ == "__main__":
    unittest.main()
