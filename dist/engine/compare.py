"""Side-by-side comparison of two players on comparable samples."""

from .dna import _consistency, _progression, _record
from .matchup import matchup
from .rivalry import clash, meetings, shared_speed, style_holds
from .schema import SPEEDS, select_games

DAY = 86_400_000


def _side(games, username):
    n = len(games)
    days = len({g.start // DAY for g in games})
    span = (games[-1].start - games[0].start) / DAY if n > 1 else 0
    consistency, consistency_n = _consistency(games)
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
    }


def _site(games):
    """Which rating system the records come from."""
    return "chesscom" if any(isinstance(g, dict) and g.get("source") == "chesscom" for g in games) else "lichess"


def compare(games_a, user_a, games_b, user_b, speed=None, window=500, profiles=None, shared=False):
    """Use the same time control and the same number of latest games for both.

    With ``shared`` and no ``speed``, the time control both played most is taken.
    ``mixed`` says that there is none with enough games, so all of them are used.

    Players from different sites (``cross``) keep their own ratings, which are
    two separate systems: no forecast or gap is computed, and they cannot have
    met each other.
    """
    cross = _site(games_a) != _site(games_b)
    a = select_games(games_a, user_a, speed=speed, all_speeds=True)
    b = select_games(games_b, user_b, speed=speed, all_speeds=True)
    # The forecast uses every loaded game, not only the equal-sized samples.
    forecasts = matchup(select_games(games_a, user_a, all_speeds=True), user_a,
                        select_games(games_b, user_b, all_speeds=True), user_b, profiles,
                        comparable=not cross)
    def latest(games_a, games_b):
        size = min(window, len(games_a), len(games_b))
        return size, games_a[-size:] if size else [], games_b[-size:] if size else []

    size, *broad = latest(a, b)
    if shared and speed is None and (speed := shared_speed(a, b)):
        size, a, b = latest(*([g for g in games if g.speed == speed] for games in (a, b)))
    else:
        a, b = broad
    sides = []
    for games, everything, name in ((a, broad[0], user_a), (b, broad[1], user_b)):
        side = _side(games, name)
        if games is not everything:  # results by time control keep every control
            wide = _side(everything, name)
            side.update(ratings={**wide["ratings"], **side["ratings"]}, speeds={**wide["speeds"], **side["speeds"]})
        sides.append(side)
    return {
        "matchup": forecasts, "sampleSize": size, "speed": speed, "a": sides[0], "b": sides[1],
        "mixed": speed is None and len({g.speed for g in a + b}) > 1,
        "headToHead": meetings([], user_a, [], user_b) if cross else meetings(games_a, user_a, games_b, user_b),
        "cross": cross,
        "styleHolds": style_holds(a, b), "clash": clash(a, b),
    }
