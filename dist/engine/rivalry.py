"""Chess Rivalry: what the games of two players say about each other.

Counted facts only: their own meetings, how their repertoires overlap, and
differences that are larger than chance. A share is never read as a weakness.
"""

from collections import Counter
from math import sqrt

from .dna import MIN_GAMES, _style
from .features import game_moves, move_features, opening_family
from .schema import SPEEDS, select_games
from .scout import _ids, _ply, _score

MAX_MEETINGS = 200       # games accepted from a "one against the other" download
RECENT = 10
MIN_SHARED = 30          # games of each player before a time control is worth comparing
MIN_COLOR = 20           # games of one color before shares are compared
MIN_SHARE_GAP = 0.15
SHARE_Z = 2.576          # 99%: the largest of several gaps is picked
MIN_STYLE_HALF_GAP = 5   # a style gap must be visible in the older and the newer half
MIN_LINE = 5             # games of each player that reached the same position
LINE_PLIES = 10


def shared_speed(games_a, games_b):
    """The time control both played most, or None without enough games of each."""
    a, b = (Counter(g.speed for g in games) for games in (games_a, games_b))
    best = max(SPEEDS, key=lambda s: min(a[s], b[s]))
    return best if min(a[best], b[best]) >= MIN_SHARED else None


def meetings(games_a, user_a, games_b, user_b, extra=()):
    """Games between the two players, seen from the first one. Every game counts once.

    ``extra`` holds games downloaded with Lichess's opponent filter: they reach
    further back than the loaded histories and include casual games.
    """
    rival = user_b.casefold()
    raw = [*games_a, *games_b, *extra]
    found = [g for g in select_games(raw, user_a, all_speeds=True) if (g.opponent or "").casefold() == rival]
    # An imported file may lack ids: the same start and color is then the same game.
    known = {(g.start // 1000, g.color) for g in found if g.id}
    games = []
    for game in found:
        if game.id is None:
            stamp = (game.start // 1000, game.color)
            if stamp in known:
                continue
            known.add(stamp)
        games.append(game)
    return {
        **_score(games),
        "casual": sum(g.raw.get("rated") is False for g in games),
        "from": games[0].start if games else None, "to": games[-1].start if games else None,
        "speeds": [{"speed": s, **_score(rows)} for s in SPEEDS if (rows := [g for g in games if g.speed == s])],
        "recent": [{"id": g.id, "start": g.start, "speed": g.speed, "color": g.color, "result": g.result,
                    "rated": g.raw.get("rated") is not False, "opening": opening_family(g)}
                   for g in reversed(games[-RECENT:])],
    }


def style_holds(games_a, games_b):
    """Style metrics whose gap points the same way in both halves of the samples."""
    half = min(len(games_a), len(games_b)) // 2
    if half < MIN_GAMES:
        return []
    signs = {}
    for part in (slice(None, half), slice(-half, None)):
        a, b = ({m["key"]: m["value"] for m in _style(games[part], [move_features(g) for g in games[part]])}
                for games in (games_a, games_b))
        for key, value in a.items():
            gap = None if value is None or b[key] is None else value - b[key]
            signs.setdefault(key, []).append(
                0 if gap is None or abs(gap) < MIN_STYLE_HALF_GAP else 1 if gap > 0 else -1)
    return [key for key, (older, newer) in signs.items() if older == newer != 0]


def _share_gap(rows_a, rows_b, key):
    """The largest difference in how often both choose something, if chance cannot explain it."""
    a, b = (Counter(filter(None, map(key, rows))) for rows in (rows_a, rows_b))
    na, nb = a.total(), b.total()
    if min(na, nb) < MIN_COLOR:
        return None
    best = None
    for name in a.keys() | b.keys():
        x, y = a[name] / na, b[name] / nb
        pooled = (a[name] + b[name]) / (na + nb)
        error = sqrt(pooled * (1 - pooled) * (1 / na + 1 / nb))
        gap = abs(x - y)
        if gap >= MIN_SHARE_GAP and gap > SHARE_Z * error and (best is None or (gap, name) > (best["gap"], best["name"])):
            best = {"name": name, "a": x, "b": y, "gap": gap, "nA": na, "nB": nb}
    return best


def _side_by_side(rows_a, rows_b, key, limit):
    """How often each player makes the same choices: exact shares of both for every row."""
    a, b = (Counter(filter(None, map(key, rows))) for rows in (rows_a, rows_b))
    na, nb = a.total(), b.total()
    rows = [{"name": name, "a": a[name] / na if na else 0, "b": b[name] / nb if nb else 0} for name in a.keys() | b.keys()]
    rows.sort(key=lambda row: (-max(row["a"], row["b"]), row["name"]))
    rows = rows[:limit]
    for row in rows:
        for side, games in (("aIds", rows_a), ("bIds", rows_b)):
            row[side] = _ids([g for g in games if key(g) == row["name"]])[:2]
    return {"nA": na, "nB": nb, "rows": rows}


def _overlap(rows_a, rows_b):
    """Share of the two repertoires that is common: the sum of the smaller shares."""
    a, b = (Counter(filter(None, map(opening_family, rows))) for rows in (rows_a, rows_b))
    na, nb = a.total(), b.total()
    if min(na, nb) < MIN_COLOR:
        return None
    return sum(min(a[name] / na, b[name] / nb) for name in a.keys() & b.keys())


def _lines(white, black):
    """Move sequences that White's games and Black's games of the two players both contain.

    Starting from every pair of first moves, a line grows by the continuation that
    keeps most games of both players, for as long as it keeps at least half of them.
    """
    def by_prefix(games):
        found = {}
        for game in games:
            if game.raw.get("initialFen"):
                continue
            moves = game_moves(game)[:LINE_PLIES]
            for length in range(2, len(moves) + 1):
                found.setdefault(tuple(moves[:length]), []).append(game)
        return found

    whites, blacks = by_prefix(white), by_prefix(black)
    support = {line: min(len(games), len(blacks[line])) for line, games in whites.items()
               if line in blacks and min(len(games), len(blacks[line])) >= MIN_LINE}
    result = []
    for root in sorted((line for line in support if len(line) == 2), key=lambda line: (-support[line], line))[:3]:
        line = root
        while children := [x for x in support if len(x) == len(line) + 1 and x[:-1] == line]:
            child = max(children, key=lambda x: (support[x], x))
            if support[child] * 2 < support[line]:
                break
            line = child
        names = Counter(filter(None, map(opening_family, whites[line] + blacks[line])))
        result.append({
            "moves": list(line), "opening": names.most_common(1)[0][0] if names else None,
            "white": {"n": len(whites[line]), "of": len(white), "ids": _ids(whites[line])},
            "black": {"n": len(blacks[line]), "of": len(black), "ids": _ids(blacks[line])},
        })
    return result


def clash(games_a, games_b):
    """Repertoires side by side: first moves, overlap, clear differences, common lines."""
    a, b = ({color: [g for g in games if g.color == color] for color in ("white", "black")}
            for games in (games_a, games_b))

    def against(side, first):
        return [g for g in side["black"] if _ply(g, 0) == first]

    def first_move(game):
        return _ply(game, 0)

    def reply(game):
        return _ply(game, 1)

    moves = {"firstMove": ("white", a["white"], b["white"], first_move),
             "vsE4": ("black", against(a, "e4"), against(b, "e4"), reply),
             "vsD4": ("black", against(a, "d4"), against(b, "d4"), reply)}
    openings = {color: (color, a[color], b[color], opening_family) for color in ("white", "black")}
    # At most one opening and one move, and not both for the same color: that is one fact.
    gaps, used = [], None
    for options in (openings, moves):
        found = [(color, {"when": when, **gap}) for when, (color, x, y, key) in options.items()
                 if color != used and (gap := _share_gap(x, y, key))]
        if found:
            used, row = max(found, key=lambda item: item[1]["gap"])
            gaps.append(row)
    return {
        "moves": {when: _side_by_side(x, y, key, 4) for when, (_, x, y, key) in moves.items()},
        "openings": {when: _side_by_side(x, y, key, 6) for when, (_, x, y, key) in openings.items()},
        "overlap": {color: _overlap(a[color], b[color]) for color in ("white", "black")},
        "gaps": sorted(gaps, key=lambda row: -row["gap"]),
        "lines": {"aWhite": _lines(a["white"], b["black"]), "bWhite": _lines(b["white"], a["black"])},
        "minLine": MIN_LINE,
    }
