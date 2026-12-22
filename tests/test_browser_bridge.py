"""Check the exact Python entry point used in the browser and the local API."""
import gzip
import json
import unittest
from pathlib import Path

from dist.engine.browser import call_engine
from dist.engine.analytics import analyze, predict

DATA = Path(__file__).resolve().parents[1] / "research"


def call(method, args):
    result = json.loads(call_engine(method, json.dumps(args)))
    if "error" in result:
        raise AssertionError(result["error"])
    return result["value"]


class BridgeTests(unittest.TestCase):
    @unittest.skipUnless((DATA / "games.ndjson.gz").exists(), "research/games.ndjson.gz is not in the repository")
    def test_public_load(self):
        with gzip.open(DATA / "games.ndjson.gz", "rt", encoding="utf-8") as f:
            text = "".join(next(f) for _ in range(100))
        result = call("load", ["a", text, "DrNykterstein", "blitz", 100])
        report = call("report", ["analyze", "a", "DrNykterstein", {}])
        self.assertEqual(len(result["games"]), 100)
        self.assertEqual(report["wins"], 82)
        self.assertEqual(report["model"]["trainN"], 80)
        self.assertEqual(report, analyze([json.loads(s) for s in text.splitlines()], "drnykterstein"))
        self.assertNotIn("moves", result["games"][0])
        self.assertEqual(call("load", ["b", text, "DrNykterstein", "rapid", 100])["games"], [])

    def test_import_small_sample_and_predict(self):
        pgn = """[Event "Rated Blitz game"]
[Site "https://lichess.org/ABCDEFGH"]
[Date "2026.03.21"]
[UTCTime "10:11:12"]
[White "SampleUser"]
[Black "OtherPlayer"]
[WhiteElo "1400"]
[BlackElo "1450"]
[TimeControl "180+0"]
[Opening "King's Pawn Game"]
[Result "1-0"]

1. e4 e5 1-0"""
        result = call("import", ["p", pgn, "sampleuser"])
        report = call("report", ["analyze", "p", "sampleuser", {}])
        self.assertEqual(result["profile"]["username"], "SampleUser")
        self.assertEqual(report["wins"], 1)
        model = report["model"]
        self.assertFalse(model["trained"])
        self.assertEqual(call("predict", [model, {}]), predict(model, {}))

    def test_bad_file_returns_readable_error(self):
        self.assertIn("error", json.loads(call_engine("import", '["p", "invalid PGN", "anon"]')))
