"""A Chess.com stand-in: the public API's shapes, filled with synthetic games. No network.

Field names and result codes follow real answers of api.chess.com/pub; the games
themselves are invented (see tests/synthetic.py).
"""

from datetime import datetime, timezone
import json

from tests.synthetic import make_games

URL = "https://api.chess.com/pub/player/"
SLUGS = {
    "Sicilian Defense: Najdorf": "Sicilian-Defense-Open-Najdorf-Variation",
    "French Defense": "French-Defense-Advance-Variation-3...c5-4.c3",
    "Italian Game": "Italian-Game",
    "Queen's Gambit Declined": "Queens-Gambit-Declined-3.Nc3",
    "Caro-Kann Defense": "Caro-Kann-Defense",
    "London System": "London-System",
}
LOSS = {"resign": "resigned", "mate": "checkmated", "outoftime": "timeout"}


def _clock(centiseconds):
    seconds = centiseconds / 100
    return f"{int(seconds // 3600)}:{int(seconds % 3600 // 60):02d}:{seconds % 60:04.1f}"


def convert(game, number, ratings):
    """A synthetic Lichess-shaped game as a Chess.com archive entry."""
    sides = {color: game["players"][color] for color in ("white", "black")}
    winner = game.get("winner")
    loser = None if winner is None else ("black" if winner == "white" else "white")
    time_control = f"{game['clock']['initial']}" + (f"+{game['clock']['increment']}" if game["clock"]["increment"] else "")
    start = datetime.fromtimestamp(game["createdAt"] / 1000, timezone.utc)
    slug = SLUGS[game["opening"]["name"]]
    moves = " ".join(
        f"{i // 2 + 1}{'.' if i % 2 == 0 else '...'} {move} {{[%clk {_clock(game['clocks'][i])}]}}"
        for i, move in enumerate(game["moves"].split()))
    result = "1/2-1/2" if winner is None else ("1-0" if winner == "white" else "0-1")
    tags = {"Event": "Live Chess", "Site": "Chess.com", "Date": start.strftime("%Y.%m.%d"),
            "White": sides["white"]["user"]["name"], "Black": sides["black"]["user"]["name"], "Result": result,
            "ECO": game["opening"]["eco"], "ECOUrl": f"https://www.chess.com/openings/{slug}",
            "UTCDate": start.strftime("%Y.%m.%d"), "UTCTime": start.strftime("%H:%M:%S"),
            "TimeControl": time_control, "Link": f"https://www.chess.com/game/live/{number}"}
    pgn = "".join(f'[{key} "{value}"]\n' for key, value in tags.items()) + f"\n{moves} {result}\n"
    entry = {
        "url": f"https://www.chess.com/game/live/{number}", "pgn": pgn, "time_control": time_control,
        "end_time": game["lastMoveAt"] // 1000, "rated": True, "rules": "chess",
        "time_class": game["speed"], "uuid": f"uuid-{number}",
        "initial_setup": "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
        "eco": f"https://www.chess.com/openings/{slug}",
    }
    for color, player in sides.items():
        name = player["user"]["name"]
        after = player["rating"] + player.get("ratingDiff", 0)
        code = "win" if color == winner else ("agreed" if winner is None else LOSS[game["status"]])
        entry[color] = {"username": name, "rating": after, "result": code,
                        "@id": URL + name.lower(), "uuid": f"player-{name}"}
    return entry


class ChessCom:
    """``players``: lower-case name -> username as written. Games come from synthetic.py."""

    def __init__(self, players=("Gamma",), count=260, speeds=("blitz", "blitz", "rapid", "bullet"), seed=5, start=None):
        self.dates = {"start": start} if start else {}
        self.calls = []
        self.status = 200
        self.players = {}
        for index, name in enumerate(players):
            # Two games a day or so: a few hundred games span several months.
            games = make_games(name, count, seed=seed + index, speeds=speeds, **self.dates)
            entries = [convert(g, 100_000_000_000 + index * 1_000_000 + i, {}) for i, g in enumerate(games)]
            months = {}
            for entry in entries:
                key = datetime.fromtimestamp(entry["end_time"], timezone.utc).strftime("%Y/%m")
                months.setdefault(key, []).append(entry)
            self.players[name.lower()] = {"name": name, "months": months, "entries": entries}

    def answer(self, path):
        """``path`` is what follows /pub/player/. Returns (status, body)."""
        self.calls.append(path)
        if self.status != 200:
            return self.status, {"message": "error"}
        name, _, rest = path.partition("/")
        player = self.players.get(name.lower())
        if player is None:
            return 404, {"code": 0, "message": f'User "{name}" not found.'}
        base = URL + name.lower()
        if not rest:
            return 200, {"username": name.lower(), "url": "https://www.chess.com/member/" + player["name"],
                         "status": "basic", "joined": 1_600_000_000, "player_id": 1}
        if rest == "stats":
            stats = {}
            for speed in ("bullet", "blitz", "rapid"):
                own = [e for e in player["entries"] if e["time_class"] == speed]
                if not own:
                    continue
                last = own[-1]
                color = "white" if last["white"]["username"] == player["name"] else "black"
                stats["chess_" + speed] = {"last": {"rating": last[color]["rating"], "rd": 40},
                                           "record": {"win": len(own), "loss": 0, "draw": 0}}
            return 200, stats
        if rest == "games/archives":
            return 200, {"archives": [f"{base}/games/{month}" for month in sorted(player["months"])]}
        month = rest.removeprefix("games/")
        return (200, {"games": player["months"][month]}) if month in player["months"] else (404, {})

    def __call__(self, route):
        """A Playwright route handler for https://api.chess.com/**."""
        status, body = self.answer(route.request.url.split("/pub/player/", 1)[1])
        route.fulfill(status=status, body=json.dumps(body), content_type="application/json",
                      headers={"Access-Control-Allow-Origin": "*"})
