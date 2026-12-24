"""Lichess PGN and NDJSON import, shared by Python and Pyodide."""

from datetime import datetime, timezone
from collections import Counter
import json
from math import isfinite
import re
from urllib.parse import urlsplit

from .schema import COLORS, GAME_ID, SPEEDS, AppError, number, select_games, validate_username

MAX_BYTES = 32 * 1024 * 1024
MAX_IMPORTED_GAMES = 5000

TAG = re.compile(r'^\s*\[([A-Za-z][A-Za-z0-9_]*)\s+"((?:[^"\\]|\\.)*)"\s*\]\s*$')
MOVE_NUMBER = re.compile(r"^\d+\.(?:\.\.)?")
TOKENS = re.compile(r"\{[^}]*\}|;[^\n]*|\(|\)|[^\s{}();]+")
CLOCK = re.compile(r"\[%clk\s+(\d+(?::\d{1,2}){1,2}(?:\.\d+)?)\s*\]")
EVAL = re.compile(r"\[%eval\s+([^\s,\]]+)(?:,\d+)?\s*\]")
RESULT_TEXT = {"1-0": "white", "0-1": "black", "1/2-1/2": None}
LICHESS_SITE = re.compile(r"/([A-Za-z0-9]{8})(?:/(?:white|black))?/?$")
TIME_FORFEIT = {"time forfeit", "time forfeiture", "flagged", "timeout", "out of time"}


def _check_text(value):
    if not isinstance(value, str):
        raise AppError("notText", "Choose a PGN or NDJSON text file.")
    try:
        if len(value) > MAX_BYTES or len(value.encode("utf-8")) > MAX_BYTES:
            raise AppError("fileTooLarge", "The file is too large. The limit is 32 MiB.")
    except UnicodeEncodeError as error:
        raise AppError("notUtf8", "The file must be UTF-8 encoded.") from error
    return value.lstrip("\ufeff")


def _json_record(value, location):
    if not isinstance(value, dict):
        raise AppError("notGame", f"Expected a game object at {location}.")
    if "error" in value and "players" not in value:
        raise AppError("sourceError", "The source returned an error instead of games.")
    return value


def _invalid_constant(value):
    raise ValueError(f"Invalid JSON number: {value}")


def _finite_float(value):
    number = float(value)
    if not isfinite(number):
        raise ValueError("JSON contains a number outside the allowed range.")
    return number


def strict_json_loads(text):
    return json.loads(text, parse_constant=_invalid_constant, parse_float=_finite_float)


def parse_ndjson(text):
    """Parse UTF-8 NDJSON, including an empty stream or a final line without LF."""
    text = _check_text(text)
    games = []
    for line_no, line in enumerate(text.split("\n"), 1):
        if not line.strip():
            continue
        try:
            game = strict_json_loads(line)
        except (ValueError, RecursionError) as error:
            raise AppError("jsonLine", f"Invalid JSON on line {line_no}.", line=line_no) from error
        games.append(_json_record(game, f"line {line_no}"))
    return games


def _date(tags, prefix=""):
    if prefix:
        day, time = tags.get(prefix + "Date"), tags.get(prefix + "Time")
    else:
        day, time = tags.get("UTCDate") or tags.get("Date"), tags.get("UTCTime") or tags.get("Time")
    if not day:
        return None, False
    try:
        precise = bool(time and "?" not in time)
        date = datetime.strptime(f"{day} {time if precise else '00:00:00'}", "%Y.%m.%d %H:%M:%S")
        return int(date.replace(tzinfo=timezone.utc).timestamp() * 1000), precise
    except (ValueError, OverflowError):
        return None, False


def _clock_and_speed(tags):
    event = tags.get("Event", "").casefold()
    speed = next((item for item in SPEEDS if re.search(r"\b" + item.casefold() + r"\b", event)), None)
    control = re.fullmatch(r"(\d{1,6})(?:\+(\d{1,6}))?", tags.get("TimeControl", ""))
    if control:
        initial, increment = int(control[1]), int(control[2] or 0)
        estimate = initial + 40 * increment
        for cutoff, inferred in ((30, "ultraBullet"), (180, "bullet"), (480, "blitz"),
                                 (1500, "rapid"), (float("inf"), "classical")):
            if estimate < cutoff:
                return {"initial": initial, "increment": increment, "totalTime": estimate}, speed or inferred
    if re.fullmatch(r"1/\d{1,6}", tags.get("TimeControl", "")):
        speed = speed or "correspondence"
    return None, speed


def _game_id(site):
    try:
        url = urlsplit(site)
    except ValueError:
        return None
    match = LICHESS_SITE.fullmatch(url.path)
    if url.scheme in ("https", "http") and url.netloc.lower() in ("lichess.org", "www.lichess.org") and match:
        return match[1]
    return None


def _player(tags, color):
    name = tags[color].strip()
    player = {"user": {"name": name, "id": name.casefold()}}
    title = tags.get(color + "Title")
    if title and title != "?":
        player["user"]["title"] = title
    for key, suffix, low in (("rating", "Elo", 1), ("ratingDiff", "RatingDiff", -5000)):
        value = tags.get(color + suffix, "")
        if re.fullmatch(r"[+-]?\d{1,5}", value):
            parsed = number(int(value), low, 5000)
            if parsed is not None:
                player[key] = parsed
    return player


def _clock_comment(token):
    match = CLOCK.search(token)
    if not match or len(match[1]) > 28:
        return None
    total = 0
    for part in match[1].split(":"):
        total = total * 60 + float(part)
    return round(total * 100)


def _eval_comment(token):
    match = EVAL.search(token)
    if not match:
        return {}
    value = match[1]
    if re.fullmatch(r"(?:#[+-]?|[+-]#)\d{1,4}", value):
        return {"mate": int(value.replace("#", ""))}
    if re.fullmatch(r"[+-]?\d{1,4}(?:\.\d{1,8})?", value):
        return {"eval": round(float(value) * 100)}
    return {}


def _movetext(text):
    moves, clocks, evaluations = [], [], []
    variation_depth = 0
    for match in TOKENS.finditer(text):
        token = match[0]
        if token == "(":
            variation_depth += 1
        elif token == ")":
            variation_depth = max(0, variation_depth - 1)
        elif variation_depth or token.startswith(";"):
            continue
        elif token.startswith("{"):
            if moves:
                clock = _clock_comment(token)
                if clock is not None:
                    clocks[-1] = clock
                evaluations[-1].update(_eval_comment(token))
        else:
            token = MOVE_NUMBER.sub("", token).rstrip("!?")
            if token and token not in (*RESULT_TEXT, "*", "...") and not token.startswith("$"):
                moves.append(token)
                clocks.append(None)
                evaluations.append({})
    return moves, clocks, evaluations


def _pgn_game(tags, movetext):
    variant = tags.get("Variant", "standard").strip().lower()
    standard_fen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
    if variant not in ("standard", "chess") or tags.get("FEN", standard_fen) != standard_fen:
        return None
    result = tags.get("Result")
    if result not in RESULT_TEXT or not tags.get("White") or not tags.get("Black"):
        return None
    start, precise = _date(tags)
    clock, speed = _clock_and_speed(tags)
    if start is None or speed is None:
        return None

    status = "unknownFinish" if RESULT_TEXT[result] is not None else "draw"
    if tags.get("Termination", "").casefold().strip() in TIME_FORFEIT:
        status = "outoftime"
    event = tags.get("Event", "").casefold()
    game = {
        "variant": "standard", "speed": speed, "perf": speed,
        "createdAt": start, "startTimeKnown": precise, "status": status,
        "players": {color: _player(tags, color.title()) for color in COLORS},
    }
    if RESULT_TEXT[result] is not None:
        game["winner"] = RESULT_TEXT[result]
    if tags.get("Site", "").casefold() == "chess.com":
        _chesscom_tags(game, tags)
    game_id = game.get("id") or _game_id(tags.get("Site", ""))
    if game_id and GAME_ID.fullmatch(game_id):
        game["id"] = game_id
    if re.search(r"\b(?:casual|unrated)\b", event):
        game["rated"] = False
    elif re.search(r"\brated\b", event):
        game["rated"] = True
    end, precise_end = _date(tags, "End")
    if end is not None and precise_end and end >= start:
        game["lastMoveAt"] = end
    if tags.get("Opening") and "opening" not in game:
        game["opening"] = {"name": tags["Opening"], "eco": tags.get("ECO")}
    if clock:
        game["clock"] = clock
    moves, clocks, analyses = _movetext(movetext)
    if moves:
        game["moves"] = " ".join(moves)
    if any(value is not None for value in clocks):
        game["clocks"] = clocks
    if any(analyses):
        game["analysis"] = analyses
    return game


def _chesscom_tags(game, tags):
    """What a PGN downloaded from Chess.com says in its own way."""
    from .chesscom import SOURCE, game_id, opening_name  # chesscom imports this module

    game.update(source=SOURCE, ratingAfter=True)
    identifier = game_id(tags.get("Link", ""))
    if identifier:
        game["id"] = identifier
    if tags.get("Termination", "").casefold().endswith(" on time"):
        game["status"] = "outoftime"
    name = opening_name(tags.get("ECOUrl"))
    if name:
        game["opening"] = {"name": name, "eco": tags.get("ECO")}


def _parse_pgn(text):
    tags, moves, games = {}, [], []
    in_comment = False
    for line in text.splitlines():
        tag = TAG.fullmatch(line) if not in_comment else None
        if tag:
            if moves or tag[1] == "Event" and "Event" in tags:
                game = _pgn_game(tags, "\n".join(moves))
                if game is not None:
                    games.append(game)
                tags, moves = {}, []
            tags[tag[1]] = re.sub(r'\\(["\\])', r'\1', tag[2])
        elif tags and line.strip() and not line.startswith("%"):
            moves.append(line)
            if "{" in line or "}" in line:
                in_comment = line.rfind("{") > line.rfind("}")
    if tags:
        game = _pgn_game(tags, "\n".join(moves))
        if game is not None:
            games.append(game)
    return games


def _read_export(text):
    if re.match(r'^\[\s*[A-Za-z][A-Za-z0-9_]*\s+"', text):
        return _parse_pgn(text), "PGN import"
    if text.startswith(("[", "{")):
        try:
            value = strict_json_loads(text)
        except (ValueError, RecursionError):
            return parse_ndjson(text), "NDJSON import"
        if isinstance(value, dict) and "games" in value:
            value = value["games"]
            if not isinstance(value, list):
                raise AppError("gamesList", "The games field must contain a list of games.")
        if isinstance(value, list):
            return [_json_record(item, f"item {i}") for i, item in enumerate(value, 1)], "JSON import"
        return [_json_record(value, "the file")], "NDJSON import"
    raise AppError("format", "Unrecognized file format. Choose a PGN, NDJSON or JSON file with games.")


def parse_export(text, username, keep_all=False):
    """Import one mode (or every mode with ``keep_all``) and derive a profile snapshot from the selected games."""
    username = validate_username(username)
    text = _check_text(text).strip()
    if not text:
        raise AppError("emptyFile", "The file is empty.")
    raw, source = _read_export(text)
    everything = select_games(raw, username, limit=MAX_IMPORTED_GAMES, require_speed=True, all_speeds=keep_all)
    selected = everything
    if keep_all and everything:
        top = Counter(game.speed for game in everything).most_common(1)[0][0]
        selected = [game for game in everything if game.speed == top]
    if not selected:
        raise AppError("noPlayerGames", "The file has no finished standard-chess games by this player with a known time control.")
    count = {"all": len(selected), "rated": 0, "win": 0, "draw": 0, "loss": 0}
    perfs = {selected[0].speed: {"games": len(selected)}}
    name, title = username, None
    for game in selected:
        count[game.result] += 1
        count["rated"] += game.raw.get("rated") is True
        player = game.raw["players"][game.color]
        user = player.get("user") or {}
        if isinstance(user, dict):
            user_name = user.get("name") or user.get("username")
            if isinstance(user_name, str) and user_name.casefold() == username.casefold():
                name = user_name
            if isinstance(user.get("title"), str):
                title = user["title"]
        if game.rating is not None and game.raw.get("rated") is not False:
            perfs[game.speed]["rating"] = game.rating + (game.rating_delta or 0)
            if isinstance(player.get("provisional"), bool):
                perfs[game.speed]["prov"] = player["provisional"]
    profile = {"id": name.casefold(), "username": name, "createdAt": None, "perfs": perfs, "count": count}
    if title:
        profile["title"] = title
    return {"profile": profile, "games": [game.raw for game in everything], "source": source,
            "skipped": max(0, len(raw) - len(everything))}
