"""Per-game features shared by Chess DNA, Wrapped and comparisons."""

from .forecast import expected_win
from .schema import mapping, number

try:  # Optional: only needed to detect endgames from the move list.
    import chess
except ImportError:  # pragma: no cover - exercised in minimal browser runtimes
    chess = None

STYLE_PLIES = 60          # first 30 moves of each side
ENDGAME_PIECES = 6        # majors + minors on the board (Lichess "divider" rule)
MAX_GAME_SECONDS = 6 * 3600
_CACHE_LIMIT = 20_000
_endgames = {}


def has_endgame_support():
    return chess is not None


def _reached_endgame(game_id, moves):
    """True/False, or None when it cannot be determined."""
    # Starting with 14 majors and minors, 8 captures are needed at the very least.
    if sum("x" in move for move in moves) < 14 - ENDGAME_PIECES:
        return False
    if chess is None:
        return None
    key = (game_id, hash(tuple(moves))) if game_id else None
    if key in _endgames:
        return _endgames[key]
    board = chess.Board()
    result = False
    try:
        for san in moves:
            board.push_san(san)
            if "x" in san:
                pieces = board.occupied & ~board.pawns & ~board.kings
                if bin(pieces).count("1") <= ENDGAME_PIECES:
                    result = True
                    break
    except ValueError:
        result = None
    if key and len(_endgames) < _CACHE_LIMIT:
        _endgames[key] = result
    return result


def expected_score(game):
    """Rating-based expected score (win = 1, draw = 0.5), or None."""
    if game.rating is None or game.opponent_rating is None:
        return None
    opposite = "black" if game.color == "white" else "white"
    win = expected_win(game.rating, game.opponent_rating, game.color)
    loss = expected_win(game.opponent_rating, game.rating, opposite)
    return win + (1 - win - loss) / 2


def game_moves(game):
    value = game.raw.get("moves")
    return value.split() if isinstance(value, str) else []


def duration_seconds(game):
    """Measured wall-clock length of a real-time game, else None."""
    if game.speed in (None, "correspondence") or game.end is None:
        return None
    if game.raw.get("startTimeKnown") is False:
        return None
    seconds = (game.end - game.start) / 1000
    return seconds if 0 < seconds <= MAX_GAME_SECONDS else None


def move_features(game, endgames=True):
    """Features derived from SAN moves; None when the game has no move list."""
    moves = game_moves(game)
    if not moves:
        return None
    side = 0 if game.color == "white" else 1
    own = moves[side:STYLE_PLIES:2]
    both = moves[:STYLE_PLIES]
    castles = {}
    for index, move in enumerate(moves):
        if move.startswith(("O-O", "0-0")):
            castles[index % 2] = "long" if move.count("-") == 2 else "short"
    analyses = game.raw.get("analysis")
    return {
        "plies": len(moves),
        "fullMoves": (len(moves) + 1) // 2,
        "ownMoves": len(own),
        "ownForcing": sum("x" in m or "+" in m or "#" in m for m in own),
        "ownChecks": sum("+" in m or "#" in m for m in own),
        "allMoves": len(both),
        "allForcing": sum("x" in m or "+" in m or "#" in m for m in both),
        "oppositeCastling": len(castles) == 2 and castles[0] != castles[1],
        "mate": game.raw.get("status") == "mate",
        "endgame": _reached_endgame(game.id, moves) if endgames else None,
        "analyzed": isinstance(analyses, list) and bool(analyses),
    }


# Names that only say which pawn or piece moved first. Under them a named setup,
# such as the London System, is the opening that the player actually chose.
UMBRELLA_OPENINGS = ("Queen's Pawn Game", "King's Pawn Game", "Indian Defense")


def family_of(name):
    """"Sicilian Defense: Najdorf" → "Sicilian Defense";
    "Queen's Pawn Game: Accelerated London System" → "London System"."""
    head, _, rest = name.partition(":")
    family = head.split(",", 1)[0].strip()
    if family in UMBRELLA_OPENINGS:
        line = rest.split(",", 1)[0].strip().removeprefix("Accelerated ")
        if line.endswith((" System", " Attack")):
            return line
    return family or name


def _london_setup(game):
    """d4 and an early Bf4 by White, without c4 or Nc3 first. Reached through an early c3,
    Lichess still calls it only "Queen's Pawn Game", so the moves have to say it."""
    moves = game.raw.get("moves")
    if not isinstance(moves, str):
        return False
    white = [m.rstrip("+#!?") for m in moves.split(None, 8)[:8:2]]
    if "d4" not in white or "Bf4" not in white:
        return False
    before = white[:white.index("Bf4")]
    return "c4" not in before and "Nc3" not in before


def opening_family(game):
    if not game.opening:
        return None
    family = family_of(game.opening)
    if family in UMBRELLA_OPENINGS and _london_setup(game):
        return "London System"
    return family


def clock_initial(game):
    return number(mapping(game.raw.get("clock")).get("initial"), 0, 86_400)
