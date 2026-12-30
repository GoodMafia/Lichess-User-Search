"""Check the head a link preview bot can see without executing scripts."""
import struct
from unittest import TestCase
from tools.build import build, social_page, DIST, read


class PreviewTests(TestCase):
    def test_previews(self):
        page = build()
        self.assertEqual(read(DIST / 'survival.html'), social_page(page, 'sv'))
        variants = [(page, 'og.png', 'ChessPixels:'),
                    (social_page(page, 'lab'), 'og-lab.png', 'Chess Lab:'),
                    (social_page(page, 'sv'), 'og-lab.png', 'Pixel Survival:')]
        for content, image, title in variants:
            tags = content.split('<!-- Both domains')[0]
            self.assertIn(f'<meta property="og:title" content="{title}', tags)
            self.assertIn(f'<meta property="og:image" content="https://chesspixels.com/img/{image}?v=', tags)
            self.assertEqual(struct.unpack('>II', (DIST / 'img' / image).read_bytes()[16:24]), (1200, 630))
