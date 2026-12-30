"""Streamed progress should move one knight without replacing the cancel button."""
import unittest
from playwright.sync_api import sync_playwright
from tests.page_bench import open_page, serve, open_tab
from tests.synthetic import make_games


class PlayerLoadTests(unittest.TestCase):
    def test_streamed_player_load(self):
        server, url = serve()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            players = {'daniil': make_games('Daniil', 100, seed=1)[::-1]}
            for section, motion, language, theme in [
                ('scout', 'reduce', 'ru', 'light'),
                ('compare', 'no-preference', 'en', 'dark'),
            ]:
                with self.subTest(section=section):
                    page, _ = open_page(browser, players, width=390, height=800, language=language,
                                        theme=theme, reduced_motion=motion)
                    page.set_default_timeout(8000)
                    page.goto(url)
                    if section == 'scout':
                        page.click('#open-scout')
                        field = '#scout-name'
                    else:
                        page.fill('#username', 'Daniil')
                        page.click('#search-button')
                        page.wait_for_selector('.color-breakdown')
                        open_tab(page, 'compare')
                        field = '#rival'
                    page.evaluate("""() => {
                        loadPlayer = (name, options) => new Promise((resolve,reject) => {
                            window.stream = options.onProgress;
                            options.signal.addEventListener('abort', () => {
                                window.cancelled = true;
                                reject(new DOMException('Cancelled','AbortError'));
                            });
                        });
                    }""")
                    page.fill(field, 'Player_With_A_Very_Long_Name')
                    page.click(f'#{section}-form .primary')
                    bar = page.locator('.pixel-track')
                    self.assertIsNone(bar.get_attribute('aria-valuenow'))
                    cancel = page.locator(f'#{section}-cancel')
                    cancel.focus()
                    page.evaluate("""() => {
                        window.knight = document.querySelector('.pixel-runner');
                        for(let i=1;i<=488;i++) stream({stage:'games', count:i, max:500});
                    }""")
                    self.assertEqual(bar.get_attribute('aria-valuenow'), '98')
                    self.assertTrue(page.evaluate('knight.isConnected && document.activeElement.id.endsWith("-cancel")'))
                    self.assertEqual(page.evaluate('knight.getAnimations({subtree:true}).length === 0'), motion=='reduce')
                    for width in [320, 375, 390, 768, 1280]:
                        page.set_viewport_size({'width':width,'height':820})
                        self.assertTrue(page.evaluate("""() => {
                            const panel = document.querySelector('.pixel-load');
                            return panel.scrollWidth <= panel.clientWidth && panel.getBoundingClientRect().right <= innerWidth;
                        }"""))
                    page.evaluate("stream({stage:'retrying',seconds:3,count:0,max:500})")
                    self.assertEqual(bar.get_attribute('aria-valuenow'), '98')
                    self.assertTrue(page.is_visible('.pixel-load.paused'))
                    page.evaluate("stream({stage:'games',count:496,max:500})")
                    self.assertEqual(bar.get_attribute('aria-valuenow'), '99')
                    cancel.click()
                    page.wait_for_selector('.pixel-load', state='detached')
                    self.assertTrue(page.evaluate('window.cancelled'))
                    self.assertFalse(page.errors)
                    page.context.close()
            browser.close()

    def test_main_count_focus_and_resume(self):
        server, url = serve()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            for width, height in [(320, 568), (390, 844), (768, 720), (1280, 720), (1440, 900)]:
                with self.subTest(width=width):
                    p, _ = open_page(browser, {}, width=width, height=height, language='ru',
                                     reduced_motion='reduce' if width == 320 else 'no-preference')
                    p.set_default_timeout(5000)
                    p.goto(url)
                    p.evaluate("() => { loadPlayer = (n, opts) => new Promise(r => window.ctl = opts) }")
                    p.fill('#username', 'Player')
                    p.click('#search-button')
                    p.evaluate("ctl.onProgress({stage:'games',count:137})")
                    self.assertEqual(p.inner_text('.pixel-status b'), '46%')
                    p.wait_for_function("""() => {
                        const c = $('#cancel').getBoundingClientRect();
                        return document.elementFromPoint(c.x+c.width/2,c.bottom-1) === $('#cancel');
                    }""")
                    p.click('#cancel')
                    p.click('#resume')
                    p.wait_for_selector('#cancel')
                    p.evaluate("ctl.onProgress({stage:'games',count:299})")
                    self.assertEqual(p.inner_text('.pixel-status b'), '99%')
                    self.assertFalse(p.errors)
                    p.context.close()
            browser.close()
