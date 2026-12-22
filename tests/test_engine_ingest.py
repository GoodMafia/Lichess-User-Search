import json
import unittest

from dist.engine.analytics import analyze
from dist.engine.ingest import parse_export, parse_ndjson
from test_engine_analytics import make_game, START

PGN = """[Event "Rated Blitz game"]
[Site "https://lichess.org/aBcDeF01"]
[White "Rival"]
[Black "Mafia"]
[Result "0-1"]
[UTCDate "2025.01.01"]
[UTCTime "00:00:00"]
[WhiteElo "1807"]
[BlackElo "1811"]
[BlackRatingDiff "+4"]
[BlackTitle "NM"]
[TimeControl "180+2"]
[Opening "Sicilian Defense: Example"]
[ECO "B20"]
[Termination "Time forfeit"]

1.e4 {[%clk 0:03:00.12] [%eval 0.20]} 1...c5 (1...e5 2. Nf3) 2. Nf3 {[%clk 0:02:57]} *
0-1
"""

RAPID = PGN.replace("Blitz", "Rapid").replace("180+2", "600+0").replace("aBcDeF01", "aBcDeF03")


class IngestTests(unittest.TestCase):
    def test_ndjson_handles_bom_crlf_blanks_and_embedded_unicode(self):
        game = make_game(1, opening={"name": "Opening\u2028Family"})
        raw = json.dumps(game, ensure_ascii=False)
        games = parse_ndjson("\ufeff\r\n" + raw + "\r\n\n" + raw)
        self.assertEqual(games, [game, game])
        self.assertEqual(parse_ndjson("\r\n\n"), [])

    def test_ndjson_rejects_invalid_records_and_reports_line(self):
        with self.assertRaisesRegex(ValueError, "line 2"):
            parse_ndjson("{}\n{malformed")
        with self.assertRaisesRegex(ValueError, "line 1"):
            parse_ndjson("[]")
        with self.assertRaisesRegex(ValueError, "line 1"):
            parse_ndjson('{"rating":1e309}')
        with self.assertRaisesRegex(ValueError, "error instead"):
            parse_ndjson('{"error":"rate limit"}')

    def test_pgn_mainline_comments_profile_and_speed(self):
        second = PGN.replace("aBcDeF01", "aBcDeF02").replace("00:00:00", "00:07:00")
        imported = parse_export(PGN + "\n" + RAPID + "\n" + second, "mafia")
        profile = imported["profile"]
        self.assertEqual((profile["username"], profile["title"], profile["createdAt"]), ("Mafia", "NM", None))
        self.assertEqual(profile["perfs"], {"blitz": {"games": 2, "rating": 1815}})
        self.assertEqual(profile["count"], {"all": 2, "rated": 2, "win": 2, "draw": 0, "loss": 0})
        game = imported["games"][0]
        self.assertEqual((game["id"], game["createdAt"], game["status"]), ("aBcDeF01", START, "outoftime"))
        self.assertEqual(game["clocks"], [18012, None, 17700])
        self.assertEqual(game["moves"], "e4 c5 Nf3")
        self.assertEqual(game["analysis"], [{"eval": 20}, {}, {}])
        report = analyze(imported["games"], "mafia")
        self.assertEqual(report["total"], 2)
        self.assertEqual(report["streaks"][4]["n"], 1)
        self.assertEqual(sum(row["n"] for row in report["breaks"]), 0)

    def test_json_envelope_selects_dominant_mode_and_limits_profile(self):
        raw = json.dumps({"profile": {"username": "Other"}, "games": [
            make_game(1, mode="bullet"), make_game(2), make_game(3), make_game(3), {"status": []},
        ]})
        result = parse_export(raw, "mafia")
        self.assertEqual(len(result["games"]), 2)
        self.assertEqual(result["profile"]["count"]["all"], 2)
        self.assertEqual(set(result["profile"]["perfs"]), {"blitz"})

    def test_invalid_empty_unknown_and_unrelated_files_are_distinguished(self):
        for raw, pattern in (("", "empty"), ("bad format", "format"), (PGN, "no finished")):
            with self.subTest(raw=raw[:12]), self.assertRaisesRegex(ValueError, pattern):
                parse_export(raw, "another")


if __name__ == "__main__":
    unittest.main()
