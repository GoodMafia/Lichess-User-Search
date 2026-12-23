"""Small, typed-by-convention message boundary for the in-browser Python worker."""
import json
import time

from . import sync
from .analytics import predict
from .ingest import parse_export, parse_ndjson
from .reports import build_report
from .schema import AppError, normalize_game

# Raw games stay inside the worker; only reports cross the WASM boundary.
_DATASETS = {}
_MAX_DATASETS = 6
# Downloaded games, kept for as long as the page is open, so a load can resume.
_LIBRARY = sync.MemoryStore()


def _store(key, games):
    _DATASETS.pop(key, None)
    _DATASETS[key] = games
    while len(_DATASETS) > _MAX_DATASETS:
        del _DATASETS[next(iter(_DATASETS))]


def _summary(games):
    return [{"id": g.get("id"), "speed": g.get("speed") or g.get("perf")} for g in games]


def _state(key, user, speed, limit, added=0):
    """Page-facing view of what is stored, and the request to make next."""
    now = time.time()
    held = sync.snapshot(_LIBRARY, user, speed, limit, now)
    if held["count"]:
        _store(key, held["games"])
    return {"games": _summary(held["games"]), "count": held["count"], "done": held["done"],
            "truncated": held["count"] >= limit, "added": added, "fetchedAt": int(held["checked"] * 1000),
            "rev": f"{held['count']}-{held['newest']}-{held['oldest']}",
            "request": sync.plan(_LIBRARY, user, speed, limit, now)}


def _plan(key, user, speed, limit):
    return _state(key, user.casefold(), speed, limit)


def _ingest(key, user, speed, limit, request, text, clean):
    user = user.casefold()
    if not clean:                        # drop the line the broken stream cut off
        text = text[:text.rfind("\n") + 1]
    added = sync.ingest(_LIBRARY, user, speed, request, parse_ndjson(text), clean, time.time())
    return {**_state(key, user, speed, limit, added), "segments": _LIBRARY.segments(user, speed)}


def _restore(user, games, segments):
    """Put games saved by an earlier visit back, with the ranges they cover."""
    user = user.casefold()
    rows = []
    for raw in games:
        game = normalize_game(raw, user)
        if game is not None and game.id is not None:
            rows.append((game.id, game.start, game.speed or "", raw))
    for scope, ranges in segments.items():
        known = _LIBRARY.segments(user, scope)
        _LIBRARY.save(user, scope, rows, sync.merge(known + ranges))
        rows = []
    return len(games)


def _forget():
    """Drop the downloaded library. Datasets on screen stay usable."""
    _LIBRARY.clear()
    return True


def _import(key, text, username):
    data = parse_export(text, username, keep_all=True)
    _store(key, data["games"])
    return {**data, "games": _summary(data["games"])}


def _games(key):
    if key not in _DATASETS:
        raise AppError("expired", "The loaded games expired. Analyze the player again.")
    return _DATASETS[key]


def _report(kind, key, username, options, other=None):
    pair = (_games(other["key"]), other["username"]) if other else None
    return build_report(kind, _games(key), username, options, pair)


def call_engine(method, encoded):
    """Only call known functions. No user-provided source is ever evaluated."""
    methods = {"predict": predict, "import": _import, "plan": _plan, "ingest": _ingest, "report": _report,
               "restore": _restore, "forget": _forget}
    try:
        args = json.loads(encoded)
        result = methods[method](*args)
        return json.dumps({"value": result}, ensure_ascii=False, allow_nan=False)
    except (TypeError, ValueError, KeyError, RecursionError) as exc:
        return json.dumps({"error": str(exc), "code": getattr(exc, "code", None),
                           "params": getattr(exc, "params", {})}, ensure_ascii=False)
