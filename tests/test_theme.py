"""Dark/Light theme: default, keyboard switch, persistence, widths. Uses the bundled example, no server."""
import unittest
from pathlib import Path

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None

PAGE = (Path(__file__).resolve().parents[1] / "dist" / "index.html").as_uri()


@unittest.skipIf(sync_playwright is None, "Playwright is not installed")
class ThemeTest(unittest.TestCase):
    def test_theme(self):
        with sync_playwright() as p:
            try:
                browser = p.chromium.launch()
            except Exception as error:
                self.skipTest(f"Chromium unavailable: {error}")
            page = browser.new_page(color_scheme="light")
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.route("http*://**", lambda route: route.abort())
            page.goto(PAGE)
            theme = lambda: page.evaluate("document.documentElement.dataset.theme")
            self.assertEqual(theme(), "dark")
            page.click("#settings-open")
            page.focus("#set-theme button[value=light]")
            page.keyboard.press("Enter")
            self.assertEqual(theme(), "light")
            page.reload()
            self.assertEqual(theme(), "light")
            for width in (320, 390, 768, 1366):
                page.set_viewport_size({"width": width, "height": 800})
                for lang in ("en", "ru"):
                    page.click(f'[data-lang="{lang}"]')
                    self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth"), width, (width, lang))
            self.assertEqual(errors, [])
            browser.close()
