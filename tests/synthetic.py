"""Seeded synthetic games for tests and local UI demos. Not real chess data."""

import random

import chess

OPENINGS = [("Sicilian Defense: Najdorf", "B90"), ("French Defense", "C00"), ("Italian Game", "C50"),
            ("Queen's Gambit Declined", "D30"), ("Caro-Kann Defense", "B10"), ("London System", "D02")]


def _moves(rng, plies):
    board, sans = chess.Board(), []
    while len(sans) < plies and not board.is_game_over():
        legal = list(board.legal_moves)
        captures = [m for m in legal if board.is_capture(m)]
        move = rng.choice(captures if captures and rng.random() < 0.45 else legal)
        sans.append(board.san(move))
        board.push(move)
    return sans, board


def make_games(username, count, seed=1, speeds=("blitz", "blitz", "rapid", "bullet"),
               start=1_735_689_600_000, rival="rival"):
    rng = random.Random(seed)
    games, time, ratings = [], start, {}
    for index in range(count):
        speed = rng.choice(speeds)
        initial, increment = {"bullet": (60, 0), "blitz": (180, 2), "rapid": (600, 5)}[speed]
        color = rng.choice(("white", "black"))
        other = "black" if color == "white" else "white"
        rating = ratings.get(speed, 1500)
        opponent = rating + rng.randint(-150, 150)
        moves, board = _moves(rng, rng.randint(20, 160))
        result = rng.choices(("win", "draw", "loss"), (48, 8, 44))[0]
        winner = None if result == "draw" else (color if result == "win" else other)
        status = "draw" if result == "draw" else rng.choice(("resign", "resign", "mate", "outoftime"))
        diff = {"win": rng.randint(4, 9), "draw": 0, "loss": -rng.randint(4, 9)}[result]
        time += rng.choice((10, 12, 45, 600, 1500)) * 60_000
        opening, eco = rng.choice(OPENINGS)
        name = rival if index % 17 == 0 else f"player{rng.randint(1, 60)}"
        game = {
            "id": f"{username[:3]}{index:05d}"[:8], "rated": True, "variant": "standard",
            "speed": speed, "perf": speed, "createdAt": time,
            "lastMoveAt": time + rng.randint(30, initial * 2) * 1000, "status": status,
            "moves": " ".join(moves), "opening": {"name": opening, "eco": eco},
            "clock": {"initial": initial, "increment": increment},
            "clocks": [max(100, initial * 100 - i * 90) for i in range(len(moves))],
            "players": {
                color: {"user": {"id": username.lower(), "name": username}, "rating": rating, "ratingDiff": diff},
                other: {"user": {"id": name.lower(), "name": name}, "rating": opponent},
            },
        }
        if winner:
            game["winner"] = winner
        ratings[speed] = rating + diff
        games.append(game)
    return games
