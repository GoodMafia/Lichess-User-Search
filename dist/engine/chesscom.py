"""Chess.com public data, turned into the same game records as a Lichess export.

Everything after this module (analytics, Chess DNA, Coach, openings, comparisons)
works on one record shape, so there is no second analytics engine.

What differs from Lichess, and how it is handled:

* Games come in monthly archives. A month is fetched whole and stored as one
  segment of the planner in ``sync.py``.
* A game carries each player's rating *after* it. The rating change is the
  difference to the previous rated game of the same kind (see
  ``schema.select_games``); it is unknown for the oldest loaded one. Opponents
  keep the rating after the game.
* Openings are named by a web address. Its family is matched to the Lichess
  spelling so that both platforms group openings alike.
* There is no computer analysis per move and no UltraBullet or Classical.
"""

from datetime import datetime, timezone
import re

from . import sync
from .ingest import TAG, _clock_and_speed, _date, _movetext
from .schema import COLORS, AppError, normalize_game, number, timestamp

SOURCE = "chesscom"
TIME_CLASS = {"bullet": "bullet", "blitz": "blitz", "rapid": "rapid", "daily": "correspondence"}
SPEEDS = tuple(TIME_CLASS.values())
# The loser's result code → the Lichess status. "win" marks the winner.
LOSS = {
    "checkmated": "mate", "resigned": "resign", "timeout": "outoftime", "abandoned": "unknownFinish",
    "lose": "variantEnd", "threecheck": "variantEnd", "kingofthehill": "variantEnd",
    "bughousepartnerlose": "variantEnd",
}
DRAW = {
    "agreed": "draw", "repetition": "draw", "50move": "draw", "timevsinsufficient": "draw",
    "stalemate": "stalemate", "insufficient": "insufficientMaterialClaim",
}
STANDARD_PLACEMENT = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w"
MAX_MONTHS = 60          # how far back one player is read
GAME_URL = re.compile(r"chess\.com/(?:game/)?(live|daily)/(?:game/)?([0-9]{4,20}|[0-9a-fA-F-]{32,36})")
MONTH = re.compile(r"(\d{4})/(0[1-9]|1[0-2])")

# Opening families as Lichess spells them.
FAMILIES = (
    "Alekhine Defense", "Amar Opening", "Anderssen's Opening", "Barnes Defense", "Barnes Opening",
    "Benko Gambit", "Benoni Defense", "Bird Opening", "Bishop's Opening", "Blackmar-Diemer Gambit",
    "Blumenfeld Countergambit", "Bogo-Indian Defense", "Borg Defense", "Budapest Defense",
    "Caro-Kann Defense", "Carr Defense", "Catalan Opening", "Center Game", "Clemenz Opening",
    "Czech Defense", "Danish Gambit", "Duras Gambit", "Dutch Defense", "East Indian Defense",
    "Elephant Gambit", "Englund Gambit", "English Defense", "English Opening", "Four Knights Game",
    "French Defense", "Gedult's Opening", "Goldsmith Defense", "Grob Opening", "Grünfeld Defense",
    "Guatemala Defense", "Hippopotamus Defense", "Horwitz Defense", "Hungarian Opening",
    "Indian Defense", "Italian Game", "Kadas Opening", "King's Gambit", "King's Gambit Accepted",
    "King's Gambit Declined", "King's Indian Attack", "King's Indian Defense", "King's Knight Opening",
    "King's Pawn Game", "Lasker Simul Special", "Latvian Gambit", "Lemming Defense", "Lion Defense",
    "London System", "Mexican Defense", "Mieses Opening", "Mikenas Defense", "Modern Defense",
    "Neo-Grünfeld Defense", "Nimzo-Indian Defense", "Nimzo-Larsen Attack", "Nimzowitsch Defense",
    "Old Benoni Defense", "Old Indian Defense", "Owen Defense", "Petrov's Defense", "Philidor Defense",
    "Pirc Defense", "Polish Defense", "Polish Opening", "Ponziani Opening", "Pseudo Queen's Indian Defense",
    "Pterodactyl Defense", "Queen's Gambit", "Queen's Gambit Accepted", "Queen's Gambit Declined",
    "Queen's Indian Accelerated", "Queen's Indian Defense", "Queen's Pawn Game", "Rat Defense",
    "Richter-Veresov Attack", "Ruy Lopez", "Réti Opening", "Saragossa Opening", "Scandinavian Defense",
    "Scotch Game", "Semi-Slav Defense", "Sicilian Defense", "Slav Defense", "Sodium Attack",
    "St. George Defense", "Tarrasch Defense", "Three Knights Opening", "Torre Attack",
    "Trompowsky Attack", "Valencia Opening", "Van Geet Opening", "Van't Kruijs Opening",
    "Vienna Game", "Vienna Gambit", "Wade Defense", "Ware Opening", "Yusupov-Rubinstein System",
    "Zukertort Opening",
)
# Chess.com spellings that differ by more than punctuation.
ALIASES = {
    "giuoco piano game": "Italian Game: Giuoco Piano",
    "two knights defense": "Italian Game: Two Knights Defense",
    "kings pawn opening": "King's Pawn Game", "queens pawn opening": "Queen's Pawn Game",
    "ruy lopez opening": "Ruy Lopez", "nimzowitsch larsen attack": "Nimzo-Larsen Attack",
    "nimzo larsen attack": "Nimzo-Larsen Attack", "petroffs defense": "Petrov's Defense",
    "petrovs defense": "Petrov's Defense", "reti opening": "Réti Opening", "birds opening": "Bird Opening",
    "scotch opening": "Scotch Game", "vienna opening": "Vienna Game", "owens defense": "Owen Defense",
    "alekhines defense": "Alekhine Defense", "philidors defense": "Philidor Defense",
    "grobs opening": "Grob Opening", "kings fianchetto opening": "Hungarian Opening",
    "englunds gambit": "Englund Gambit", "modern benoni": "Benoni Defense",
}
FAMILY_WORDS = {"Defense", "Opening", "Game", "Gambit", "Attack", "System", "Countergambit"}


def _plain(text):
    text = text.casefold().replace("defence", "defense").replace("ü", "u").replace("é", "e")
    return " ".join(re.sub(r"[^a-z0-9]+", " ", text.replace("'", "")).split())


_KNOWN = sorted(
    [(_plain(name), name) for name in FAMILIES] + list(ALIASES.items()),
    key=lambda pair: -len(pair[0]),
)


def opening_name(url):
    """"…/openings/Sicilian-Defense-Open-2...Nc6" → "Sicilian Defense: Open"."""
    if not isinstance(url, str) or "/openings/" not in url:
        return None
    words = []
    for word in url.rsplit("/openings/", 1)[1].split("?")[0].split("-"):
        if re.match(r"\d+(\.|$)", word):
            break
        if word:
            words.append(word)
    while words and words[-1].casefold() in ("with", "and"):
        words.pop()
    if not words or words[0].casefold() == "undefined":
        return None
    for plain, name in _KNOWN:
        size = len(plain.split())
        for count in range(min(len(words), size + 2), 0, -1):
            if _plain(" ".join(words[:count])) == plain:
                rest = " ".join(words[count:])
                if not rest:
                    return name
                return f"{name}{', ' if ':' in name else ': '}{rest}"
    for index, word in enumerate(words):
        if word in FAMILY_WORDS and index + 1 < len(words):
            return f"{' '.join(words[:index + 1])}: {' '.join(words[index + 1:])}"
    return " ".join(words)


def game_id(url):
    """"ccl…" for a live game, "ccd…" for a daily one: a page can rebuild its address."""
    match = GAME_URL.search(url) if isinstance(url, str) else None
    if not match:
        return None
    return ("ccl" if match[1] == "live" else "ccd") + match[2].replace("-", "").lower()


def split_pgn(text):
    tags, moves = {}, []
    for line in (text if isinstance(text, str) else "").splitlines():
        tag = TAG.fullmatch(line)
        if tag:
            tags[tag[1]] = tag[2]
        elif line.strip():
            moves.append(line)
    return tags, "\n".join(moves)


def convert_game(item):
    """One archive entry as a Lichess-shaped record, or None when it is not usable."""
    if not isinstance(item, dict) or item.get("rules") != "chess":
        return None
    speed = TIME_CLASS.get(item.get("time_class"))
    setup = item.get("initial_setup")
    if speed is None or (setup and not str(setup).startswith(STANDARD_PLACEMENT)):
        return None
    sides = {color: item.get(color) if isinstance(item.get(color), dict) else {} for color in COLORS}
    if any(not isinstance(side.get("username"), str) or not side["username"] for side in sides.values()):
        return None
    results = {color: sides[color].get("result") for color in COLORS}
    winner = next((color for color in COLORS if results[color] == "win"), None)
    if winner:
        status = LOSS.get(results["black" if winner == "white" else "white"])
    else:
        status = DRAW.get(results["white"]) if results["white"] == results["black"] else None
    if status is None:
        return None

    tags, movetext = split_pgn(item.get("pgn"))
    start, precise = _date(tags)
    ended = number(item.get("end_time"), 0, 8_640_000_000_000)
    begun = number(item.get("start_time"), 0, 8_640_000_000_000)
    if start is None or not precise:
        fallback = begun if begun is not None else ended
        start = int(fallback * 1000) if fallback is not None else None
    identifier = game_id(item.get("url"))
    if start is None or identifier is None:
        return None

    players = {}
    for color in COLORS:
        name = sides[color]["username"]
        players[color] = {"user": {"name": name, "id": name.casefold()}}
        rating = number(sides[color].get("rating"), 1, 5000)
        if rating is not None:
            players[color]["rating"] = rating
    record = {
        "id": identifier, "source": SOURCE, "variant": "standard", "speed": speed, "perf": speed,
        "rated": item.get("rated") is True, "status": status, "createdAt": start,
        "players": players, "ratingAfter": True,
    }
    if winner:
        record["winner"] = winner
    if ended is not None and ended * 1000 >= start:
        record["lastMoveAt"] = record["archivedAt"] = int(ended * 1000)
    opening = opening_name(item.get("eco") or tags.get("ECOUrl"))
    if opening or tags.get("ECO"):
        record["opening"] = {"name": opening, "eco": tags.get("ECO")}
    clock, _ = _clock_and_speed({"TimeControl": str(item.get("time_control", ""))})
    moves, clocks, _evals = _movetext(movetext)
    if moves:
        record["moves"] = " ".join(moves)
    if clock and speed != "correspondence":
        record["clock"] = clock
        if any(value is not None for value in clocks):
            record["clocks"] = clocks
    return record


def convert_month(data):
    games = data.get("games") if isinstance(data, dict) else None
    if not isinstance(games, list):
        raise AppError("corrupted", "Chess.com returned corrupted game data.")
    return [record for record in map(convert_game, games) if record is not None]


# ---- Profile -------------------------------------------------------------

def profile(player, stats):
    """The public profile and statistics in the shape of a Lichess profile."""
    if not isinstance(player, dict) or not isinstance(player.get("username"), str):
        raise AppError("badProfile", "Chess.com returned a profile in an unknown format.")
    status = str(player.get("status", ""))
    if status.startswith("closed"):
        raise AppError("closed", "This Chess.com account is closed.")
    username = player["username"]
    shown = str(player.get("url", "")).rstrip("/").rsplit("/", 1)[-1]
    if shown.casefold() == username.casefold():
        username = shown                              # keeps the player's capitals
    perfs = {}
    for key, speed in (("chess_bullet", "bullet"), ("chess_blitz", "blitz"),
                       ("chess_rapid", "rapid"), ("chess_daily", "correspondence")):
        entry = (stats or {}).get(key)
        if not isinstance(entry, dict):
            continue
        last = entry.get("last") if isinstance(entry.get("last"), dict) else {}
        record = entry.get("record") if isinstance(entry.get("record"), dict) else {}
        games = sum(number(record.get(k), 0, 1e9) or 0 for k in ("win", "loss", "draw"))
        rating = number(last.get("rating"), 1, 5000)
        if rating is not None:
            perfs[speed] = {"rating": rating, "games": games, "rd": number(last.get("rd"), 0, 1000)}
    result = {"id": username.casefold(), "username": username, "platform": SOURCE, "perfs": perfs}
    joined = timestamp(player.get("joined"))
    if joined:
        result["createdAt"] = joined * 1000
    if isinstance(player.get("title"), str):
        result["title"] = player["title"]
    return result


def months_of(archives):
    """"YYYY/MM" of every month with games, oldest first, from the archive list."""
    urls = archives.get("archives") if isinstance(archives, dict) else None
    if not isinstance(urls, list):
        raise AppError("badProfile", "Chess.com returned an unknown format.")
    found = set()
    for url in urls:
        match = re.search(r"/games/(\d{4}/\d{2})$", url) if isinstance(url, str) else None
        if match and MONTH.fullmatch(match[1]):
            found.add(match[1])
    return sorted(found)


# ---- Planner: the Chess.com counterpart of sync.plan / sync.ingest --------

def month_start(month):
    year, value = map(int, month.split("/"))
    return int(datetime(year, value, 1, tzinfo=timezone.utc).timestamp() * 1000)


def plan(store, user, scope, limit, now, months):
    """``{"month": "YYYY/MM"}`` to fetch next, or None when nothing is left to do."""
    if not months:
        return None
    segments = sync.coverage(store, user, "all")
    if not segments:
        return {"month": months[-1]}
    head = segments[0]
    if now - head["checked"] > sync.FRESH:
        started = [m for m in months if month_start(m) <= head["newest"]]
        return {"month": started[-1] if started else months[-1]}
    if sync.held(store, user, scope, segments) >= limit:
        return None
    earlier = [m for m in months if month_start(m) < head["oldest"]]
    if not earlier or len(months) - len(earlier) >= MAX_MONTHS:
        return None
    return {"month": earlier[-1]}


def ingest(store, user, scope, request, records, now, months):
    """Store one whole month. ``user`` is the store key, "chesscom:name".

    Returns ``(new games, records stored)``.
    """
    name = user.split(":", 1)[-1]
    rows = []
    for raw in records:
        game = normalize_game(raw, name)
        if game is not None and game.id is not None and raw.get("rated") is True:
            # Archives are by the month a game ended, so that orders them here.
            rows.append((game.id, raw.get("archivedAt") or game.start, game.speed, raw))
    month = request["month"]
    index = months.index(month)
    latest = index == len(months) - 1
    segment = {
        "oldest": month_start(month),
        # A clock that is behind must not put the end of the month before its start,
        # or the same month would be asked for again and again.
        "newest": max([int(now * 1000), month_start(month), *(row[1] for row in rows)])
                  if latest else month_start(months[index + 1]),
        "checked": now if latest else 0,
        "complete": now if index == 0 else 0,
    }
    segments = sync.merge(store.segments(user, "all") + [segment])
    added = store.save(user, "all", rows, segments)
    return added, [row[3] for row in rows]
