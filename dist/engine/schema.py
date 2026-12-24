"""Small validators shared by the Lichess export, importer and report."""

import math
import re
from collections import Counter
from dataclasses import dataclass

SPEEDS = ("ultraBullet", "bullet", "blitz", "rapid", "classical", "correspondence")
COLORS = ("white", "black")
RESULTS = ("win", "draw", "loss")
POINTS = {"win": 1.0, "draw": 0.5, "loss": 0.0}
FINISHED = {
    "mate", "resign", "stalemate", "timeout", "draw", "outoftime",
    "cheat", "unknownFinish", "variantEnd", "insufficientMaterialClaim", "finished",
}
CAN_DRAW = {
    "stalemate", "timeout", "draw", "outoftime", "unknownFinish",
    "variantEnd", "insufficientMaterialClaim", "finished",
}
DRAW_STATUSES = {"draw", "stalemate", "insufficientMaterialClaim"}
USERNAME = re.compile(r"[A-Za-z0-9_-]{2,30}")
# A Lichess id, or "ccl…" / "ccd…" for a live or daily Chess.com game (see chesscom.py).
GAME_ID = re.compile(r"[A-Za-z0-9]{8}|cc[ld][0-9a-f]{4,32}")


class AppError(ValueError):
    """A user-facing error: English message plus a code the interface translates."""

    def __init__(self, code, message, **params):
        super().__init__(message)
        self.code = code
        self.params = params


def mapping(value):
    return value if isinstance(value, dict) else {}


def is_number(value):
    return (
        type(value) is int and abs(value) <= 1e20
        or type(value) is float and math.isfinite(value)
    )


def number(value, minimum, maximum):
    return value if is_number(value) and minimum <= value <= maximum else None


def timestamp(value):
    value = number(value, 0, 8_640_000_000_000_000)
    return int(value) if value is not None else None


def validate_username(value):
    name = value.strip() if isinstance(value, str) else ""
    if not USERNAME.fullmatch(name):
        raise AppError("username", "Enter a Lichess username: 2–30 Latin letters, digits, hyphens or underscores.")
    return name


def game_speed(raw):
    speed = raw.get("speed") or raw.get("perf")
    return speed if speed in SPEEDS else None


def get_name(player):
    user = mapping(player.get("user"))
    for value in (user.get("name"), user.get("username"), user.get("id"), player.get("name")):
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


@dataclass(slots=True)
class Game:
    raw: dict
    start: int
    end: int | None
    id: str | None
    speed: str | None
    color: str
    result: str
    rating: int | float | None
    rating_delta: int | float | None
    opponent: str | None
    opponent_rating: int | float | None
    opening: str | None
    eco: str | None
    timed_loss: bool


def normalize_game(raw, username):
    if not isinstance(raw, dict) or raw.get("variant") not in (None, "standard"):
        return None
    speed = game_speed(raw)
    if (raw.get("speed") is not None or raw.get("perf") is not None) and speed is None:
        return None
    if raw.get("perf") is not None and raw["perf"] not in SPEEDS:
        return None
    if speed and raw.get("perf") in SPEEDS and raw["perf"] != speed:
        return None
    status, winner = raw.get("status"), raw.get("winner")
    if not isinstance(status, str) or status not in FINISHED or winner not in (*COLORS, None):
        return None
    if winner is None and status not in CAN_DRAW or winner is not None and status in DRAW_STATUSES:
        return None

    start = timestamp(raw.get("createdAt"))
    if start is None:
        return None
    end = timestamp(raw.get("lastMoveAt"))
    if end is not None and end < start:
        end = None

    players = mapping(raw.get("players"))
    sides = {color: mapping(players.get(color)) for color in COLORS}
    matches = []
    for color, player in sides.items():
        user = mapping(player.get("user"))
        names = (get_name(player), user.get("id"))
        if any(isinstance(name, str) and name.casefold() == username for name in names):
            matches.append(color)
    if len(matches) != 1:
        return None

    color = matches[0]
    player = sides[color]
    opponent = sides["black" if color == "white" else "white"]
    ai_level = number(opponent.get("aiLevel"), 1, 8)
    opponent_name = get_name(opponent) or (f"Stockfish {int(ai_level)}" if ai_level is not None else None)
    result = "draw" if winner is None else ("win" if winner == color else "loss")
    opening = mapping(raw.get("opening"))
    name = opening.get("name")
    name = name.strip() if isinstance(name, str) and name.strip().strip("?") else None
    eco = opening.get("eco")
    eco = eco if isinstance(eco, str) and re.fullmatch(r"[A-E][0-9]{2}", eco) else None
    game_id = raw.get("id")

    return Game(
        raw, start, end, game_id if isinstance(game_id, str) and GAME_ID.fullmatch(game_id) else None,
        speed, color, result, number(player.get("rating"), 1, 5000),
        number(player.get("ratingDiff"), -5000, 5000) if raw.get("rated") is not False else None,
        opponent_name, number(opponent.get("rating"), 1, 5000), name, eco,
        result == "loss" and status in ("outoftime", "timeout"),
    )


def _rating_changes(games):
    """Chess.com gives the rating after a game. Lichess records carry the rating before
    it and the change, so both are derived from the previous rated game of the same
    time control. The first one keeps only the rating after, without a change.
    """
    after = [g for g in games if g.raw.get("ratingAfter") and g.raw.get("rated") is not False and g.rating is not None]
    previous = {}
    for game in sorted(after, key=lambda g: g.end or g.start):
        post = game.rating
        if game.speed in previous:
            game.rating, game.rating_delta = previous[game.speed], post - previous[game.speed]
        previous[game.speed] = post


def select_games(raw_games, username, speed=None, limit=None, require_speed=False, all_speeds=False):
    """Normalize without modifying raw data, ordered by start.

    Keeps a single mode unless ``all_speeds`` is set.
    """
    if not isinstance(username, str) or not isinstance(raw_games, list):
        return []
    key = username.strip().casefold()
    selected = []
    seen = set()
    for raw in raw_games:
        game = normalize_game(raw, key)
        if game is None or (speed is not None and game.speed != speed):
            continue
        if require_speed and game.speed is None:
            continue
        if game.id is not None:
            if game.id in seen:
                continue
            seen.add(game.id)
        selected.append(game)
    if speed is None and not all_speeds:
        counts = Counter(game.speed for game in selected if game.speed is not None)
        if counts:
            speed = max(counts, key=counts.get)
            selected = [game for game in selected if game.speed == speed]
    _rating_changes(selected)
    selected.sort(key=lambda game: game.start)
    return selected[-limit:] if limit is not None else selected
