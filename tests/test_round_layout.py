"""Hit-test all 64 targets on the real round screen and play a legal move."""
from unittest import TestCase

from playwright.sync_api import sync_playwright
from tests.page_bench import serve, open_page


SIZES = [(320, 480), (320, 568), (360, 640), (375, 667), (390, 844), (430, 932),
         (480, 320), (500, 320), (568, 320), (600, 600), (601, 540), (640, 480),
         (641, 480), (700, 400), (767, 600), (768, 1024), (800, 450), (844, 390),
         (861, 768), (900, 980), (1000, 920), (1024, 768), (1200, 630),
         (1280, 720), (1366, 768), (1440, 900), (1920, 1080)]


class SurvivalLayoutTests(TestCase):
    def test_round(self):
        server, url = serve()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            for lang in ['ru', 'en']:
                p, _ = open_page(browser, {}, width=320, height=480, language=lang)
                p.set_default_timeout(4800)
                p.goto(url + 'survival.html')
                p.click('#sv-start')
                p.wait_for_selector('.sv-squares button')
                p.evaluate('survival.deadline += 120000')
                for w, h in SIZES:
                    with self.subTest(lang=lang, w=w, h=h):
                        p.set_viewport_size({'width': w, 'height': h})
                        errors = p.evaluate("""() => {
                          const misses = [];
                          const grid = document.querySelectorAll('.sv-squares button');
                          if(grid.length !== 64) misses.push(grid.length);
                          for (const sq of grid) {
                            const r = sq.getBoundingClientRect();
                            if (document.elementFromPoint(r.x+r.width/2, r.y+r.height/2) !== sq)
                              misses.push(sq.dataset.square);
                          }
                          const board = document.querySelector('.sv-board').getBoundingClientRect();
                          if(board.left < 0 || board.right > innerWidth+0.1 || board.bottom > innerHeight+0.1)
                            misses.push(['board', board.left,board.right,board.bottom]);
                          const side = document.querySelector('.sv-side').getBoundingClientRect();
                          if(side.left < board.right-1 && side.top < board.bottom-1) misses.push('overlap');
                          if(document.querySelector('#lab-exit').getBoundingClientRect().right > innerWidth+1)
                            misses.push('exit');
                          return misses;
                        }""")
                        self.assertEqual(errors, [])
                p.set_viewport_size({'width': 844, 'height': 390})
                move = p.evaluate('survivalMoment().top')
                for sq in [move[:2], move[2:4]]:
                    p.click(f'[data-square="{sq}"]')
                p.click('#sv-next')
                p.wait_for_selector('.sv-squares button')
                self.assertFalse(p.errors)
                p.context.close()
            browser.close()
