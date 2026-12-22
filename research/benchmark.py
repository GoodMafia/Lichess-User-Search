"""Benchmark optional tree models on the same split used by Lichess Data Analyzer."""

import argparse
import gzip
import json
from pathlib import Path

from dist.engine.analytics import benchmark_split
from dist.engine.forecast import MIN_TEST, MIN_TRAIN, model_features, score_probabilities
from dist.engine.ingest import MAX_BYTES, parse_ndjson

RESEARCH = Path(__file__).resolve().parent
DEFAULT_DATA = RESEARCH / "games.ndjson.gz"
DEFAULT_PROFILE = RESEARCH / "profile.json"


def _matrix(rows):
    return [model_features(context) for context, _, _ in rows], [outcome for _, outcome, _ in rows]


def _evaluate(estimator, train, test):
    train_x, train_y = train
    test_x, test_y = test
    estimator.fit(train_x, train_y)
    probabilities = []
    for row in estimator.predict_proba(test_x):
        ordered = dict(zip(estimator.classes_, row, strict=True))
        probabilities.append([float(ordered.get(outcome, 0.0)) for outcome in range(3)])
    return score_probabilities(test_y, probabilities)


def compare(games, username):
    from catboost import CatBoostClassifier
    from sklearn.ensemble import RandomForestClassifier

    split = benchmark_split(games, username)
    train, test = _matrix(split.train), _matrix(split.test)
    if len(train[1]) < MIN_TRAIN or len(test[1]) < MIN_TEST or train[1].count(0) < 5 or train[1].count(2) < 5:
        raise ValueError("Comparison needs more games with ratings, wins and losses.")

    forest = RandomForestClassifier(
        n_estimators=400, max_depth=6, min_samples_leaf=8, random_state=52, n_jobs=1,
    )
    cat = CatBoostClassifier(
        loss_function="MultiClass", iterations=300, depth=4, learning_rate=0.045,
        random_seed=52, thread_count=2, allow_writing_files=False, verbose=False,
    )
    return {
        "trainN": len(train[1]), "testN": len(test[1]), "purgedN": split.purged,
        "randomForest": _evaluate(forest, train, test),
        "catBoost": _evaluate(cat, train, test),
    }


def _read(path):
    path = Path(path)
    open_text = gzip.open if path.suffix == ".gz" else open
    with open_text(path, "rt", encoding="utf-8-sig") as stream:
        return stream.read(MAX_BYTES + 1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", nargs="?", default=DEFAULT_DATA, help="Lichess Data Analyzer JSON or Lichess NDJSON[.gz]")
    parser.add_argument("--username", help="Lichess player analyzed in the input")
    parser.add_argument("--profile", help="Lichess JSON profile (for use with NDJSON[.gz])")
    args = parser.parse_args()
    try:
        text = _read(args.input)
        if len(text) > MAX_BYTES:
            raise ValueError("The input exceeds 32 MiB.")
        try:
            data = json.loads(text)
        except json.JSONDecodeError:
            data = {"games": parse_ndjson(text)}
        if isinstance(data, list):
            data = {"games": data}
        if isinstance(data, dict) and "players" in data:
            data = {"games": [data]}
        if not isinstance(data, dict) or not isinstance(data.get("games"), list):
            raise ValueError("The input must contain a list of games.")
        profile_path = args.profile or (DEFAULT_PROFILE if Path(args.input) == DEFAULT_DATA else None)
        profile = json.loads(_read(profile_path)) if profile_path else data.get("profile")
        username = args.username or (profile.get("username") if isinstance(profile, dict) else None)
        if not username:
            raise ValueError("Pass --username or a player JSON profile via --profile.")
        print(json.dumps(compare(data["games"], username), ensure_ascii=False, indent=2))
    except (ImportError, OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
