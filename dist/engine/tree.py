"""Opening tree and leak detection from the move lists of loaded games.

A branch is a sequence of moves, never an opening name. A branch is flagged when
it scores clearly worse than the same player's other games of that color, after
allowing for the opponents' ratings. That says where results are low, not that a
move is bad: no engine judges any position here.
"""

from collections import Counter
from math import sqrt

from .features import expected_score, game_moves, opening_family
from .schema import POINTS, select_games

try:  # Optional: only the board needs positions.
    import chess
except ImportError:  # pragma: no cover - exercised in minimal browser runtimes
    chess = None

DEPTH = 16            # plies: the first eight moves of each side
MIN_NODE = 3          # games before a continuation is shown
MIN_LEAK = 15         # rated games before a branch can be flagged
MIN_REST = 15         # games outside the branch to compare with
MIN_DROP = 0.10       # points per game below the player's own other games
MIN_BELOW = 0.03      # and below what the ratings expect
CLEAR_Z = 2.576       # 99%: many branches are checked at once
POSSIBLE_Z = 1.645
MAX_LEAKS = 8


def _score_row(games):
    wins = sum(g.result == "win" for g in games)
    draws = sum(g.result == "draw" for g in games)
    n = len(games)
    return {"n": n, "w": wins, "d": draws, "l": n - wins - draws, "s": (wins + draws / 2) / n}


def _moments(values):
    n = len(values)
    mean = sum(values) / n
    return n, mean, sum((v - mean) ** 2 for v in values) / (n - 1)


class _Color:
    """The tree of one color."""

    def __init__(self, color, games):
        self.color = color
        self.lines = []
        self.residual = {}
        for index, game in enumerate(games):
            if game.raw.get("initialFen"):
                continue
            moves = [move.rstrip("!?") for move in game_moves(game)[:DEPTH]]
            if not moves:
                continue
            key = len(self.lines)
            expected = expected_score(game)
            if expected is not None:
                self.residual[key] = POINTS[game.result] - expected
            self.lines.append((game, moves))
        self.total = sum(self.residual.values())
        self.squares = sum(v * v for v in self.residual.values())
        self.leaks = []

    def _rest(self, inside):
        """Mean and variance of the rated games outside a branch."""
        n = len(self.residual) - len(inside)
        if n < MIN_REST:
            return None
        total = self.total - sum(inside)
        squares = self.squares - sum(v * v for v in inside)
        mean = total / n
        return n, mean, max(0.0, (squares - n * mean * mean) / (n - 1))

    def _judge(self, keys):
        inside = [self.residual[k] for k in keys if k in self.residual]
        if len(inside) < MIN_LEAK or (rest := self._rest(inside)) is None:
            return None
        n, mean, variance = _moments(inside)
        rest_n, rest_mean, rest_variance = rest
        drop = mean - rest_mean
        # A branch of identical results has no spread of its own; borrow the others'.
        error = sqrt(max(variance, rest_variance) / n + rest_variance / rest_n)
        if drop > -MIN_DROP or mean > -MIN_BELOW or error == 0 or drop / error > -POSSIBLE_Z:
            return None
        return {"level": "clear" if drop / error <= -CLEAR_Z else "possible", "z": drop / error,
                "drop": drop, "low": drop - 1.96 * error, "high": min(0.0, drop + 1.96 * error), "rated": n}

    def _name(self, keys):
        def full(game):
            # Where the moves say more than the name (a London that Lichess did not name), use that.
            family = opening_family(game)
            return game.opening if family and family in game.opening else family

        for pick in (full, opening_family):
            names = Counter(filter(None, (pick(self.lines[k][0]) for k in keys)))
            if names:
                name, count = names.most_common(1)[0]
                if count >= 0.6 * len(keys):
                    return name
        return None

    def node(self, keys, path, board):
        """The continuations of the games ``keys``, which all began with ``path``."""
        groups = {}
        depth = len(path)
        for key in keys:
            moves = self.lines[key][1]
            if len(moves) > depth:
                groups.setdefault(moves[depth], []).append(key)
        children = []
        for move, members in sorted(groups.items(), key=lambda item: (-len(item[1]), item[0])):
            if len(members) < MIN_NODE:
                continue
            child_board, squares, fen = None, None, None
            if board is not None:
                child_board = board.copy(stack=False)
                try:
                    squares = child_board.push_san(move).uci()[:4]
                except ValueError:  # an illegal move in an imported file ends the branch
                    continue
                fen = child_board.board_fen()
            line = path + [move]
            games = [self.lines[k][0] for k in members]
            expected = [e for g in games if (e := expected_score(g)) is not None]
            opponents = [g.opponent_rating for g in games if g.opponent_rating is not None]
            row = {
                "m": move, **_score_row(games),
                "exp": sum(expected) / len(expected) if expected else None,
                "opp": round(sum(opponents) / len(opponents)) if opponents else None,
                "fen": fen, "sq": squares, "name": self._name(members),
                "ids": [g.id for g in reversed(games) if g.id][:3],
                "c": self.node(members, line, child_board),
            }
            # A branch needs a move of the player in it.
            if depth >= (0 if self.color == "white" else 1) and (flag := self._judge(members)):
                row["flag"] = flag["level"]
                lost = [g for g in reversed(games) if g.result == "loss" and g.id]
                self.leaks.append({
                    **flag, "color": self.color, "moves": line, "name": row["name"],
                    **{k: row[k] for k in ("n", "w", "d", "l", "s", "exp", "opp")},
                    "lossIds": [g.id for g in lost][:3], "ids": row["ids"], "keys": set(members),
                })
            children.append(row)
        return children


def _strongest(leaks):
    """One flag per line: a branch and its own sub-branches are the same games."""
    chosen = []
    for leak in sorted(leaks, key=lambda x: (x["z"], -len(x["moves"]))):
        moves = leak["moves"]
        nested = any(moves[:len(c["moves"])] == c["moves"] or c["moves"][:len(moves)] == moves for c in chosen)
        # Different move orders that hold mostly the same games are one finding too.
        same = any(len(leak["keys"] & c["keys"]) > 0.8 * len(leak["keys"]) and c["color"] == leak["color"] for c in chosen)
        if not nested and not same:
            chosen.append(leak)
    return chosen


def opening_tree(games, username, speed=None):
    """Both colors of one time control, or of all loaded games when ``speed`` is None."""
    selected = select_games(games, username, speed=speed, all_speeds=True)
    result = {"speed": speed, "board": chess is not None, "depth": DEPTH, "minNode": MIN_NODE,
              "minLeak": MIN_LEAK, "colors": {}}
    leaks = []
    for color in ("white", "black"):
        mine = [g for g in selected if g.color == color]
        tree = _Color(color, mine)
        children = tree.node(range(len(tree.lines)), [], chess.Board() if chess else None)
        result["colors"][color] = {"n": len(tree.lines), "noMoves": len(mine) - len(tree.lines),
                                   "rated": len(tree.residual), "c": children}
        leaks += _strongest(tree.leaks)
    leaks.sort(key=lambda x: (x["level"] != "clear", x["z"]))
    for leak in leaks:
        del leak["keys"]
    result["leaks"] = leaks[:MAX_LEAKS]
    result["from"] = selected[0].start if selected else None
    result["to"] = selected[-1].start if selected else None
    return result
