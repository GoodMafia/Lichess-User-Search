"""One dispatcher for every dataset report, used by the server and Pyodide."""

from .analytics import analyze
from .coach import coach
from .compare import compare
from .dna import chess_dna, dna_evolution
from .mistakes import mistakes
from .rivalry import MAX_MEETINGS, meetings
from .scout import scout
from .tree import opening_tree
from .schema import SPEEDS, AppError, validate_username
from .wrapped import wrapped


def _speed(value):
    return value if value in SPEEDS else None


def _window(value):
    return value if type(value) is int and 1 <= value <= 5000 else 500


def build_report(kind, games, username, options=None, other=None):
    """``other`` is ``(games, username)`` for comparisons."""
    options = options if isinstance(options, dict) else {}
    username = validate_username(username)
    speed = _speed(options.get("speed"))
    if kind == "analyze":
        return analyze(games, username, speed)
    if kind == "dna":
        return chess_dna(games, username, speed, _window(options.get("window")))
    if kind == "tree":
        return opening_tree(games, username, speed)
    if kind == "coach":
        since, watch = options.get("since"), options.get("watch")
        return coach(games, username, speed,
                     since if type(since) in (int, float) else None,
                     watch if isinstance(watch, list) else None)
    if kind == "evolution":
        return dna_evolution(games, username, speed)
    if kind == "scout":
        return scout(games, username, speed, _window(options.get("window")))
    if kind == "mistakes":
        return mistakes(games, username, speed, _window(options.get("window")))
    if kind == "wrapped":
        requested = options.get("requested")
        return wrapped(
            games, username, str(options.get("period") or "all"), speed,
            requested if type(requested) is int else None,
            options.get("truncated") is True, options.get("sourceSpeed"), options.get("zone"),
        )
    if kind in ("compare", "meetings"):
        if other is None:
            raise AppError("secondPlayer", "A second player is required.")
        rival = validate_username(other[1])
        if kind == "meetings":
            extra = options.get("games")
            return meetings(games, username, other[0], rival, extra[:MAX_MEETINGS] if isinstance(extra, list) else ())
        return compare(games, username, other[0], rival, speed, _window(options.get("window")),
                       options.get("profiles"), options.get("shared") is True)
    raise AppError("reportType", "Unknown report type.")
