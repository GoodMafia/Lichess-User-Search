"""Rebuild the displayed demo from the exact same public export, offline."""
import argparse
import gzip
import json
from pathlib import Path

from dist.engine.analytics import analyze

ROOT = Path(__file__).resolve().parents[1]
ARCHIVE = ROOT / 'research'
SAMPLE = ROOT / 'dist/data/sample.json'


def snapshot(benchmark=None):
    profile = json.loads((ARCHIVE / 'profile.json').read_text(encoding='utf-8'))
    with gzip.open(ARCHIVE / 'games.ndjson.gz', 'rt', encoding='utf-8') as stream:
        games = [json.loads(row) for row in stream if row.strip()]
    report = analyze(games, profile['username'])
    if benchmark:
        for method in ('randomForest', 'catBoost'):
            assert all(benchmark[method][k] >= 0 for k in ('brier', 'logLoss'))
        report['model']['benchmark'] = {k: benchmark[k] for k in ('randomForest', 'catBoost')}
    # Initial view uses the saved report. Keep just the game references in this
    # payload. Full moves and engine evaluations are in the reproducible archive.
    refs = [{key: game[key] for key in ('id', 'speed')} for game in games]
    result = {'profile': profile, 'games': refs, 'source': 'Example · 21 Dec 2026',
              'report': report, 'archived': True}
    SAMPLE.write_text(json.dumps(result, ensure_ascii=False, allow_nan=False,
                                 separators=(',', ':')), encoding='utf-8')
    print(f"{report['total']} games, {SAMPLE.stat().st_size} bytes")


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--benchmark', type=Path)
    options = parser.parse_args()
    snapshot(json.loads(options.benchmark.read_text(encoding='utf-8')) if options.benchmark else None)
