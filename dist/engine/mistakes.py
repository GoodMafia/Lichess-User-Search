"""Where one player goes wrong: game phase, clock, haste and what gets lost.

Two ways to find a mistake, never mixed in one report:

* ``engine`` — Blunder and Mistake marks of games Lichess has already analysed;
* ``material`` — for any game: after the player's move the opponent starts captures,
  and when they are over the player is ``MIN_LOSS`` points of material worse.

A cause is named only when mistakes are clearly more frequent under a condition
than without it. That is a pattern in past games, not proof of why they happen.
A sacrifice looks like a loss of material and is counted as one.
"""

from math import sqrt

from .features import ENDGAME_PIECES, game_moves
from .schema import mapping, number, select_games

try:  # Positions are needed for every number here.
    import chess
except ImportError:  # pragma: no cover - exercised in minimal browser runtimes
    chess = None

WINDOW = 300          # latest games looked at
MAX_PLIES = 240
MIN_ANALYSED = 10     # analysed games before engine marks are preferred
MIN_ERRORS = 10       # mistakes before anything is said
MIN_LOSS = 2          # a piece for a pawn, or the exchange
OPENING_PLIES = 20    # the first ten moves of each side
MIN_CONDITION_MOVES = 100
MIN_CONDITION_ERRORS = 8
MIN_RATIO = 1.3       # how much more often, to be worth naming
MIN_Z = 2.0
EXAMPLES = 3
VALUES = {1: 1, 2: 3, 3: 3, 4: 5, 5: 9, 6: 0}
PIECES = {1: "pawn", 2: "knight", 3: "bishop", 4: "rook", 5: "queen", 6: "king"}
PHASES = ("opening", "middlegame", "endgame")
TYPES = ("mate", "moved", "left", "missed", "other")


def _replay(game):
    """``(moves, boards, balance, captures)`` of one game, or None.

    ``balance`` is White's material minus Black's after each ply; ``captures`` marks
    the plies that took something.
    """
    sans = game_moves(game)[:MAX_PLIES]
    if not sans or game.raw.get("initialFen"):
        return None
    board = chess.Board()
    moves, boards, balance, captures = [], [], [0], []
    total = 0
    for san in sans:
        try:
            move = board.parse_san(san.rstrip("!?"))
        except ValueError:
            return None
        mine = board.turn  # True for White
        gain = 0
        if board.is_capture(move):
            gain = VALUES[board.piece_type_at(move.to_square) or chess.PAWN]
        if move.promotion:
            gain += VALUES[move.promotion] - 1
        total += gain if mine else -gain
        boards.append(board.copy(stack=False))
        captures.append(board.is_capture(move))
        board.push(move)
        moves.append(move)
        balance.append(total)
    return moves, boards, balance, captures


def _settled(captures, ply):
    """The first index into ``balance`` after ``ply`` where the exchange is over:
    two plies in a row take nothing, or the game ends."""
    end = ply
    while end < len(captures) and (captures[end] or end + 1 < len(captures) and captures[end + 1]):
        end += 1
    return end


def _material_loss(replay, ply, sign, result):
    """What the move at ``ply`` cost, when the opponent's next move is a capture."""
    moves, boards, balance, captures = replay
    reply = ply + 1
    if reply >= len(moves) or not captures[reply]:
        return 0
    end = _settled(captures, reply)
    # The game stopped before the player could take back: nothing can be said.
    if end == reply + 1 and end >= len(moves) and result != "loss":
        return 0
    return sign * (balance[ply] - balance[end])


def _lost_piece(replay, ply):
    """Which piece the opponent's capture took, and whether it is the one just moved."""
    moves, boards, _, _ = replay
    target = moves[ply + 1].to_square
    piece = boards[ply + 1].piece_type_at(target) or chess.PAWN
    return PIECES[piece], target == moves[ply].to_square


def _judged(analysis, ply):
    entry = analysis[ply] if ply < len(analysis) else None
    judgment = entry.get("judgment") if isinstance(entry, dict) else None
    if not isinstance(judgment, dict) or judgment.get("name") not in ("Blunder", "Mistake"):
        return None
    return entry


def _engine_type(replay, ply, entry, loss):
    comment = str(mapping(entry.get("judgment")).get("comment") or "")
    if "mate" in comment.lower():
        return "mate", None
    if loss >= MIN_LOSS:
        piece, moved = _lost_piece(replay, ply)
        return ("moved" if moved else "left"), piece
    moves, boards, _, _ = replay
    best = entry.get("best")
    if isinstance(best, str):
        try:
            move = chess.Move.from_uci(best)
        except ValueError:
            return "other", None
        board = boards[ply]
        if move != moves[ply] and move in board.legal_moves and (board.is_capture(move) or board.gives_check(move)):
            return "missed", None
    return "other", None


def _times(game, ply, initial, increment):
    """Own seconds left before the move and seconds spent on it, where known."""
    clocks = game.raw.get("clocks")
    if not isinstance(clocks, list) or initial is None:
        return None, None
    after = number(clocks[ply], 0, 86_400 * 100) if ply < len(clocks) else None
    if ply < 2:
        before = initial
    else:
        raw = number(clocks[ply - 2], 0, 86_400 * 100) if ply - 2 < len(clocks) else None
        before = raw / 100 if raw is not None else None
    if before is None or after is None:
        return before, None
    return before, max(0.0, before + increment - after / 100)


def _phase(board, ply):
    if bin(board.occupied & ~board.pawns & ~board.kings).count("1") <= ENDGAME_PIECES:
        return "endgame"
    return "opening" if ply < OPENING_PLIES else "middlegame"


def _moves_of(game, engine):
    """One row per own move: where it was made, under what clock and what went wrong."""
    replay = _replay(game)
    if replay is None:
        return []
    moves, boards, _, _ = replay
    analysis = game.raw.get("analysis")
    if engine and not (isinstance(analysis, list) and analysis):
        return []
    sign = 1 if game.color == "white" else -1
    clock = mapping(game.raw.get("clock"))
    initial = number(clock.get("initial"), 1, 86_400)
    increment = number(clock.get("increment"), 0, 600) or 0
    low_at = min(initial * 0.10, 30) if initial else None
    quick = min(3.0, max(1.0, initial / 100)) if initial else None
    rows, skip = [], -1
    for ply in range(0 if game.color == "white" else 1, len(moves), 2):
        # Engine analysis may stop before the game does; unjudged moves do not count.
        if engine and ply >= len(analysis):
            break
        before, spent = _times(game, ply, initial, increment)
        low = None if before is None or low_at is None else before <= low_at
        row = {"ply": ply, "phase": _phase(boards[ply], ply), "low": low,
               # Haste is only asked about once the memorised moves are over and there was time.
               "fast": None if spent is None or low or ply < OPENING_PLIES else spent <= quick,
               "error": None}
        loss = _material_loss(replay, ply, sign, game.result) if ply > skip else 0
        if engine:
            if entry := _judged(analysis, ply):
                kind, piece = _engine_type(replay, ply, entry, loss)
                row["error"] = {"type": kind, "piece": piece}
        elif loss >= MIN_LOSS:
            piece, moved = _lost_piece(replay, ply)
            row["error"] = {"type": "moved" if moved else "left", "piece": piece}
            skip = _settled(replay[3], ply + 1)  # one exchange is one mistake
        rows.append(row)
    return rows


def _rate(rows):
    errors = sum(bool(r["error"]) for _, r in rows)
    return {"errors": errors, "moves": len(rows), "rate": 100 * errors / len(rows) if rows else None}


def _examples(rows):
    """Latest games first, one mistake from each."""
    seen, out = set(), []
    for game, row in reversed(rows):
        if row["error"] and game.id and game.id not in seen:
            seen.add(game.id)
            out.append({"id": game.id, "ply": row["ply"] + 1, "color": game.color})
            if len(out) == EXAMPLES:
                break
    return out


def _condition(key, inside, outside):
    """The two rates, when mistakes are clearly more frequent ``inside``."""
    a, b = _rate(inside), _rate(outside)
    if a["moves"] < MIN_CONDITION_MOVES or b["moves"] < MIN_CONDITION_MOVES or a["errors"] < MIN_CONDITION_ERRORS:
        return None
    p, q = a["errors"] / a["moves"], b["errors"] / b["moves"]
    if p < q * MIN_RATIO:
        return None
    pooled = (a["errors"] + b["errors"]) / (a["moves"] + b["moves"])
    error = sqrt(pooled * (1 - pooled) * (1 / a["moves"] + 1 / b["moves"]))
    if not error or (p - q) / error < MIN_Z:
        return None
    return {"key": key, "z": (p - q) / error, "in": a, "out": b, "ids": _examples(inside)}


def mistakes(games, username, speed=None, window=WINDOW):
    result = {"board": chess is not None, "source": None, "games": 0, "analysed": 0, "errors": 0, "moves": 0,
              "rate": None, "phases": [], "types": [], "pieces": [], "causes": [], "clock": None, "haste": None,
              "minErrors": MIN_ERRORS}
    if chess is None:
        return result
    picked = select_games(games, username, speed=speed, all_speeds=True, limit=min(window, WINDOW))
    analysed = [g for g in picked if isinstance(g.raw.get("analysis"), list) and g.raw["analysis"]]
    engine = len(analysed) >= MIN_ANALYSED
    rows, used = [], 0
    for game in analysed if engine else picked:
        own = _moves_of(game, engine)
        used += bool(own)
        rows += [(game, row) for row in own]
    wrong = [(g, r) for g, r in rows if r["error"]]
    # Too few marks in the analysed games: the material count may still have enough.
    if engine and len(wrong) < MIN_ERRORS:
        engine, rows, used = False, [], 0
        for game in picked:
            own = _moves_of(game, False)
            used += bool(own)
            rows += [(game, row) for row in own]
        wrong = [(g, r) for g, r in rows if r["error"]]
    total = _rate(rows)
    result.update(games=used, analysed=len(analysed), errors=total["errors"], moves=total["moves"], rate=total["rate"])
    if total["errors"] < MIN_ERRORS:
        return result
    result["source"] = "engine" if engine else "material"

    def split(condition):
        return ([x for x in rows if condition(x[1]) is True], [x for x in rows if condition(x[1]) is False])

    for phase in PHASES:
        inside = [x for x in rows if x[1]["phase"] == phase]
        result["phases"].append({"key": phase, **_rate(inside), "ids": _examples(inside)})
    for field, key, label in (("clock", "low", "lowClock"), ("haste", "fast", "haste")):
        inside, outside = split(lambda r, key=key: r[key])
        if len(inside) >= MIN_CONDITION_MOVES and len(outside) >= MIN_CONDITION_MOVES:
            result[field] = {"in": _rate(inside), "out": _rate(outside)}
        if found := _condition(label, inside, outside):
            result["causes"].append(found)
    for phase in PHASES:
        inside, outside = split(lambda r, phase=phase: r["phase"] == phase)
        if found := _condition(phase, inside, outside):
            result["causes"].append(found)
    result["causes"].sort(key=lambda c: -c["z"])

    for kind in TYPES:
        found = [(g, r) for g, r in wrong if r["error"]["type"] == kind]
        if found:
            result["types"].append({"key": kind, "n": len(found), "share": len(found) / len(wrong),
                                    "ids": _examples(found)})
    result["types"].sort(key=lambda t: (t["key"] == "other", -t["n"]))
    lost = [r["error"]["piece"] for _, r in wrong if r["error"]["piece"]]
    result["pieces"] = sorted(({"key": p, "n": lost.count(p), "share": lost.count(p) / len(lost)} for p in set(lost)),
                              key=lambda x: (-x["n"], x["key"]))
    return result
