"""Side-by-side comparison of two players on comparable samples."""

from collections import Counter

from .dna import _consistency, _progression, _record
from .features import opening_family
from .matchup import matchup
from .schema import SPEEDS, select_games

DAY = 86_400_000


def _side(games, username):
    n = len(games)
    days = len({g.start // DAY for g in games})
    span = (games[-1].start - games[0].start) / DAY if n > 1 else 0
    consistency, consistency_n = _consistency(games)
    openings = {}
    for color in ("white", "black"):
        counts = Counter(name for g in games if g.color == color and (name := opening_family(g)))
        total = sum(counts.values())
        openings[color] = [{"name": k, "share": v / total, "n": v} for k, v in counts.most_common(5)]
    ratings = {}
    for row in _progression(games):
        history = [g.rating + (g.rating_delta or 0) for g in games
                   if g.speed == row["speed"] and g.rating is not None and g.raw.get("rated") is not False]
        ratings[row["speed"]] = {**row, "history": history[:: max(1, len(history) // 120)]}
    return {
        "username": username, "n": n,
        "from": games[0].start if n else None, "to": games[-1].start if n else None,
        "record": _record(games),
        "ratings": ratings,
        "speeds": {s: _record([g for g in games if g.speed == s])
                   for s in SPEEDS if any(g.speed == s for g in games)},
        "consistency": consistency,
        "consistencyN": consistency_n,
        "activeDays": days,
        "gamesPerActiveDay": n / days if days else None,
        "spanDays": span,
        "openings": openings,
    }


def compare(games_a, user_a, games_b, user_b, speed=None, window=500, profiles=None):
    """Use the same time control and the same number of latest games for both."""
    a = select_games(games_a, user_a, speed=speed, all_speeds=True)
    b = select_games(games_b, user_b, speed=speed, all_speeds=True)
    # The forecast uses every loaded game, not only the equal-sized samples.
    forecasts = matchup(select_games(games_a, user_a, all_speeds=True), user_a,
                        select_games(games_b, user_b, all_speeds=True), user_b, profiles)
    size = min(window, len(a), len(b))
    a, b = a[-size:] if size else [], b[-size:] if size else []
    ids = {}
    for games, me, other in ((a, user_a, user_b), (b, user_b, user_a)):
        for game in games:
            if game.id and (game.opponent or "").casefold() == other.casefold():
                first = game.result if me == user_a else {"win": "loss", "loss": "win"}.get(game.result, "draw")
                ids[game.id] = first
    meetings = Counter(ids.values())
    return {
        "matchup": forecasts, "sampleSize": size, "speed": speed, "a": _side(a, user_a), "b": _side(b, user_b),
        "headToHead": {"n": len(ids), "wins": meetings["win"], "draws": meetings["draw"],
                       "losses": meetings["loss"]},
    }
