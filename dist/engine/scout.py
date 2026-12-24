"""Opponent Scout: what one player has been doing lately, counted from their games.

Only counts and shares are returned, each with its sample size and example game
ids. No verdicts about strengths or weaknesses are made here.
"""

from collections import Counter
from math import ceil

from .features import game_moves, opening_family
from .schema import COLORS, select_games

try:  # Optional: only the board needs positions.
    import chess
except ImportError:  # pragma: no cover - exercised in minimal browser runtimes
    chess = None

RECENT = 20
EXAMPLES = 3
LINE_PLIES = 12       # a line to prepare: at most six moves of each side
LINE_MIN_PLIES = 4    # shorter than this is just a first move
LINE_MIN_GAMES = 5    # and at least a tenth of the games of that color
LINE_KEEPS = 0.35     # a continuation chosen less often than this is no habit
SHIFT_MIN = 10        # games of one color in each half to compare the halves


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


def _line(games):
    """The moves these games most often share from the start, or None.

    Each step takes the most frequent continuation while enough games follow it,
    so the line stops where the player's games split. ``share`` is of the games
    of that color; nothing here says whether a move is good.
    """
    listed = [(g, [m.rstrip("!?") for m in game_moves(g)[:LINE_PLIES]])
              for g in games if not g.raw.get("initialFen")]
    listed = [(g, moves) for g, moves in listed if moves]
    total = len(listed)
    least = max(LINE_MIN_GAMES, ceil(total * 0.1))
    line, members = [], listed
    while len(line) < LINE_PLIES:
        following = Counter(moves[len(line)] for _, moves in members if len(moves) > len(line))
        if not following:
            break
        move, count = max(following.items(), key=lambda item: (item[1], item[0]))
        if count < least or count < LINE_KEEPS * len(members):
            break
        members = [(g, moves) for g, moves in members if len(moves) > len(line) and moves[len(line)] == move]
        line.append(move)
    if len(line) < LINE_MIN_PLIES:
        return None
    fen = squares = None
    if chess is not None:
        board = chess.Board()
        try:
            for move in line:
                squares = board.push_san(move).uci()[:4]
            fen = board.board_fen()
        except ValueError:  # an illegal move in an imported file: show the moves only
            fen = squares = None
    found = [g for g, _ in members]
    names = Counter(g.opening for g in found if g.opening)
    name, count = names.most_common(1)[0] if names else (None, 0)
    return {"moves": line, "of": total, "share": len(found) / total, "fen": fen, "sq": squares,
            "name": name if count >= 0.6 * len(found) else None, "ids": _ids(found), **_score(found)}


def _shift(earlier, later):
    """How often each frequent opening family appears in the older and the newer games."""
    before = [f for g in earlier if (f := opening_family(g))]
    after = [f for g in later if (f := opening_family(g))]
    if len(before) < SHIFT_MIN or len(after) < SHIFT_MIN:
        return None
    old, new = Counter(before), Counter(after)
    names = [name for name, _ in (old + new).most_common(4)]
    return {"earlier": len(before), "later": len(after),
            "rows": [{"name": name, "earlier": old[name] / len(before), "later": new[name] / len(after)}
                     for name in names]}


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
    lines = {"white": _line(white), "black": _line(black)}
    # The one to prepare is the line the opponent is most often in.
    likely = [color for color in COLORS if lines[color]]
    prepare = max(likely, key=lambda c: (lines[c]["share"], lines[c]["n"]), default=None)
    return {
        "lines": lines,
        "prepare": prepare,
        "shift": {color: _shift([g for g in picked[:half] if g.color == color],
                                [g for g in picked[half:] if g.color == color]) for color in COLORS},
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
