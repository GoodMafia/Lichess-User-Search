"""Opponent Scout: what one player has been doing lately, counted from their games.

Only counts and shares are returned, each with its sample size and example game
ids. No verdicts about strengths or weaknesses are made here.
"""

from collections import Counter

from .features import opening_family
from .schema import COLORS, select_games

RECENT = 20
EXAMPLES = 3


def _score(games):
    wins = sum(g.result == "win" for g in games)
    draws = sum(g.result == "draw" for g in games)
    n = len(games)
    return {"n": n, "wins": wins, "draws": draws, "losses": n - wins - draws,
            "score": (wins + draws / 2) / n if n else None}


def _ids(games):
    """Latest games first."""
    return [g.id for g in reversed(games) if g.id][:EXAMPLES]


def _ranked(groups, total, limit):
    ordered = sorted(groups.items(), key=lambda item: (-len(item[1]), item[0]))[:limit]
    return [{"name": name, "share": len(games) / total, "ids": _ids(games), **_score(games)}
            for name, games in ordered]


def _group(games, key):
    groups = {}
    for game in games:
        if name := key(game):
            groups.setdefault(name, []).append(game)
    return groups


def _ply(game, index):
    moves = game.raw.get("moves")
    if not isinstance(moves, str) or game.raw.get("initialFen"):
        return None
    moves = moves.split(None, index + 1)
    return moves[index] if len(moves) > index else None


def _first_moves(games, index):
    known = [g for g in games if _ply(g, index)]
    return {"n": len(known), "rows": _ranked(_group(known, lambda g: _ply(g, index)), len(known), 4)}


def _openings(games):
    known = [g for g in games if opening_family(g)]
    rows = _ranked(_group(known, opening_family), len(known), 5)
    for row in rows:
        family = [g for g in known if opening_family(g) == row["name"]]
        row["variations"] = _ranked(_group(family, lambda g: g.opening), len(family), 3)
    return {"n": len(known), "rows": rows}


def scout(games, username, speed=None, window=300):
    picked = select_games(games, username, speed=speed, all_speeds=True, limit=window)
    n = len(picked)
    white, black = ([g for g in picked if g.color == color] for color in COLORS)
    speeds = Counter(g.speed for g in picked if g.speed)
    ratings = []
    for name, count in speeds.most_common():
        rated = [g for g in picked if g.speed == name and g.rating is not None]
        if rated:
            last = rated[-1]
            ratings.append({"speed": name, "n": count, "rating": last.rating + (last.rating_delta or 0),
                            "change": sum(g.rating_delta or 0 for g in rated)})
    half = n // 2
    return {
        "n": n,
        "from": picked[0].start if n else None,
        "to": picked[-1].start if n else None,
        "speeds": [{"speed": name, "n": count} for name, count in speeds.most_common()],
        "ratings": ratings,
        "total": _score(picked),
        "colors": {"white": _score(white), "black": _score(black)},
        "firstMoves": {
            "white": _first_moves(white, 0),
            # Black's replies are counted separately for each first move.
            "vsE4": _first_moves([g for g in black if _ply(g, 0) == "e4"], 1),
            "vsD4": _first_moves([g for g in black if _ply(g, 0) == "d4"], 1),
        },
        "openings": {"white": _openings(white), "black": _openings(black)},
        "trend": {"earlier": _score(picked[:half]), "later": _score(picked[half:])},
        "last": _score(picked[-RECENT:]),
        "recent": [{"id": g.id, "start": g.start, "color": g.color, "result": g.result,
                    "opponent": g.opponent, "opponentRating": g.opponent_rating,
                    "opening": g.opening, "speed": g.speed} for g in reversed(picked[-8:])],
    }
