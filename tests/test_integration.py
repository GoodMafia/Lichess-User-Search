"""Offline acceptance tests using the public, frozen blitz archive."""
import gzip
import json
import math
from pathlib import Path
import unittest
from fastapi.testclient import TestClient

from dist.engine.analytics import analyze, predict
from server.app import app

ROOT = Path(__file__).resolve().parents[1]


@unittest.skipUnless((ROOT / "research/games.ndjson.gz").exists(),
                     "research/games.ndjson.gz is not in the repository")
class ArchiveTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sample = json.loads((ROOT / 'dist/data/sample.json').read_text(encoding='utf8'))
        with gzip.open(ROOT / 'research/games.ndjson.gz', 'rt', encoding='utf8') as f:
            cls.raw = [json.loads(row) for row in f]
        cls.username = cls.sample['profile']['username']
        cls.report = analyze(cls.raw, cls.username.lower())

    def test_snapshot_matches_frozen_archive(self):
        self.assertEqual(len({row['id'] for row in self.raw}), 614)
        self.assertTrue(all(row['rated'] and row['speed'] == 'blitz' for row in self.raw))
        self.assertEqual([self.report[k] for k in ('wins', 'draws', 'losses')], [459, 63, 92])
        self.assertEqual(self.report['rating'], 3196)
        self.assertEqual(self.report['peak'], 3221)
        for key in ('history','total','rating','wins','draws','losses','openings','recent','comebacks','streaks'):
            self.assertEqual(self.sample['report'][key], self.report[key], key)
        for method in ('extended','baseline'):
            for key in ('logLoss', 'brier'):
                self.assertAlmostEqual(self.sample['report']['model'][method][key],
                                       self.report['model'][method][key], places=8)

    def test_consistent_statistical_populations(self):
        r = self.report
        for field in ('colors', 'opponents', 'hours', 'sessions', 'openings'):
            self.assertEqual(sum(row['n'] for row in r[field]), r['total'], field)
        self.assertEqual(sum(row['n'] for row in r['streaks']), r['total'] - 1)
        self.assertEqual(sum(row['n'] for row in r['breaks']), r['losses'])
        for row in r['streaks'] + r['openings']:
            if row['n']:
                self.assertTrue(0 <= row['low'] <= row['winRate'] <= row['high'] <= 1)
        history = [row['date'] for row in r['history']]
        self.assertEqual(history, sorted(history))
        self.assertEqual(len(history), len(self.raw))
        self.assertEqual(len({row['id'] for row in r['history']}), r['total'])

    def test_holdout_labels_cannot_change_parameters(self):
        # Input is newest-first. Flip only the very last outcome in time.
        original = self.report['model']
        self.assertTrue(original['trained'])
        self.assertEqual((original['trainN'], original['testN']), (491, 123))
        changed = [dict(self.raw[0], winner='white'), *self.raw[1:]]
        new = analyze(changed, self.username)['model']
        self.assertEqual(original['coefficients'], new['coefficients'])
        self.assertNotEqual(original['extended'], new['extended'])

    def test_scenario_and_browser_api_agree(self):
        with TestClient(app) as client:
            for endpoint in ('/', '/api/health', '/data/sample.json', '/engine/index.js', '/style/style.css'):
                self.assertEqual(client.get(endpoint).status_code, 200, endpoint)
            for model in (self.report['model'], {'trained':False}):
                for rating, color in [(1700,'white'), (3400,'black')]:
                    options = {'opponentRating':rating, 'streak':-3, 'session':4, 'color':color}
                    expected = predict(model, options)
                    self.assertAlmostEqual(sum(expected.values()), 1.0)
                    self.assertTrue(all(math.isfinite(p) and 0 <= p <= 1 for p in expected.values()))
                    response = client.post('/api/predict', json={'model':model,'options':options})
                    self.assertEqual(response.status_code, 200)
                    self.assertEqual(response.json(), expected)

    def test_import_and_analysis_pipeline(self):
        archive = '\n'.join(map(json.dumps, self.raw[:15]))
        with TestClient(app) as client:
            response = client.post('/api/import', json={'text':archive,'username':self.username})
            self.assertEqual(response.status_code,200)
            games = response.json()['games']
            self.assertEqual(len(games), 15)
            payload = {'games':games,'username':self.username}
            result = client.post('/api/analyze', json=payload)
            self.assertEqual(result.status_code, 200)
            r = result.json()
            self.assertEqual(r['total'],15)
            self.assertFalse(r['model']['trained'])
            self.assertEqual(r['rating'], self.report['rating'])
            self.assertEqual(r, analyze(games,self.username))


if __name__ == '__main__':
    unittest.main()
