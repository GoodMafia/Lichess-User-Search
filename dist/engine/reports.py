"""One dispatcher for every dataset report, used by the server and Pyodide."""

from .analytics import analyze
from .compare import compare
from .dna import chess_dna
from .scout import scout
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
    if kind == "scout":
        return scout(games, username, speed, _window(options.get("window")))
    if kind == "wrapped":
        requested = options.get("requested")
        return wrapped(
            games, username, str(options.get("period") or "all"), speed,
            requested if type(requested) is int else None,
            options.get("truncated") is True, options.get("sourceSpeed"),
        )
    if kind == "compare":
        if other is None:
            raise AppError("secondPlayer", "A second player is required.")
        return compare(games, username, other[0], validate_username(other[1]),
                       speed, _window(options.get("window")), options.get("profiles"))
    raise AppError("reportType", "Unknown report type.")
