"""dist/index.html must match its sources."""

from pathlib import Path
import unittest

from tools.build import build


class BuildTests(unittest.TestCase):
    def test_bundle_is_current(self):
        page = (Path(__file__).resolve().parents[1] / "dist/index.html").read_text(encoding="utf-8")
        self.assertEqual(page, build(), "Run: python tools/build.py")
