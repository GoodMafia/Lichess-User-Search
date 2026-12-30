"""Capture the two live UI layouts for social cards locally. Run after tools/build.py."""
from pathlib import Path
from playwright.sync_api import sync_playwright

DIST = Path(__file__).resolve().parents[1] / 'dist'
# Limit each screenshot to complete UI components at the card's fixed aspect ratio.
LAYOUTS = {
    'og.png': ('', '#demo canvas', """
        .hero-board :is(.demo-finding,.demo-kicker,.try),.goals,.topbar .tools{display:none!important}
        .search-panel.is-home{min-height:620px;padding-top:28px;row-gap:6px}
        .topbar{padding-top:30px}
        .hero-board .demo-who{margin-top:0}
        .hero-board #demo{max-width:334px;margin-inline:auto}
    """),
    'og-lab.png': ('?lab', '.sv-strip', """
        .lab-hub{gap:54px}
        .sv-strip{padding-block:32px}
        .sv-strip~*,.lab-hub>section:nth-child(n+3){display:none!important}
    """),
}
if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for filename, (suffix, selector, css) in LAYOUTS.items():
            page = browser.new_page(viewport={'width': 1200, 'height': 630},
                                    locale='en-US', color_scheme='dark', reduced_motion='reduce')
            page.route('http*://**', lambda route: route.abort())
            page.goto((DIST / 'index.html').as_uri() + suffix)
            page.wait_for_selector(selector, timeout=4500)
            page.add_style_tag(content=css)
            page.evaluate('document.fonts.ready')
            if suffix:
                assert 'What if' not in page.inner_text('.lab-rank')
                assert len(page.locator('.lab-rank button').all()) == 8
            page.screenshot(path=str(DIST / 'img' / filename))
            page.close()
        browser.close()
