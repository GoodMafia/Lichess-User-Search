"""Chess Lab: one index of positions, shared by every tool.

A *player* is ``{"id", "name", "rev", "games"}``: raw game records as downloaded.
Positions are compared by their transposition key (pieces, side to move, castling
rights and a legal en passant square), so different move orders meet in one place.
Nothing here judges a position: every "fact" is counted from real games, checked
with the rules of chess, or taken from Lichess computer analysis where it exists.
"""

from collections import Counter, OrderedDict
from datetime import datetime, timezone
from math import exp, sqrt
import random
from statistics import fmean, median, pvariance

from .analytics import _wilson
from .dna import chess_dna
from .features import expected_score, game_moves
from .schema import POINTS, AppError, select_games

try:
    import chess
except ImportError:  # pragma: no cover - exercised in minimal browser runtimes
    chess = None

MAX_PLY = 60           # half-moves of each game that enter the index
MAX_INDEXED = 1000     # newest games of one player
MAX_PLAYERS_CACHED = 12
MAX_STEPS = 250_000    # memory of (position, move) pairs already worked out
VALUES = {1: 1, 2: 3, 3: 3, 4: 5, 5: 9, 6: 0}

_INDEXES = OrderedDict()
_STEPS = {}


def _require():
    if chess is None:
        raise AppError("labNoChess", "The chess library could not be loaded.")


# ---- the index --------------------------------------------------------------

def _step(key, san, board_at):
    """Position after ``san``: (key, uci, board). The same pair is parsed only once."""
    hit = _STEPS.get((key, san))
    if hit is not None:
        return hit
    board = board_at()
    try:
        move = board.parse_san(san)
    except ValueError:
        return None
    if not move:          # a null move is not a move of a game
        return None
    board.push(move)
    hit = (board._transposition_key(), move.uci(), board)
    if len(_STEPS) >= MAX_STEPS:
        _STEPS.clear()
    _STEPS[(key, san)] = hit
    return hit


class Entry:
    __slots__ = ("game", "gid", "sans", "ucis", "keys")

    def __init__(self, game):
        self.game, self.gid = game, game.id
        moves = [m.rstrip("!?") for m in game_moves(game)]
        self.sans, self.ucis = moves, []
        board = chess.Board()
        key = board._transposition_key()
        self.keys = [key]
        for san in moves[:MAX_PLY]:
            step = _step(key, san, lambda b=board: b.copy(stack=False))
            if step is None:
                break
            key, uci, board = step
            self.ucis.append(uci)
            self.keys.append(key)


class Index:
    def __init__(self, player):
        self.id, self.name = player["id"], player["name"]
        games = select_games(player["games"], self.name.casefold(), all_speeds=True, limit=MAX_INDEXED)
        self.games = {}
        self.moves = {}       # key -> [(entry, ply)]: positions a move was played from
        for game in reversed(games):            # newest first
            if game.id is None or game.raw.get("initialFen") or not game_moves(game):
                continue
            entry = Entry(game)
            if not entry.ucis:
                continue
            self.games[entry.gid] = entry
            for ply in range(len(entry.ucis)):
                self.moves.setdefault(entry.keys[ply], []).append((entry, ply))

    def own(self, key):
        """Moves this player chose from a position: [(entry, ply)]."""
        return [(e, p) for e, p in self.moves.get(key, ()) if _turn(p) == e.game.color]


def _turn(ply):
    return "white" if ply % 2 == 0 else "black"


def _index(player):
    stamp = (player["id"], player.get("rev") or len(player["games"]))
    found = _INDEXES.get(stamp)
    if found is None:
        for old in [k for k in _INDEXES if k[0] == stamp[0]]:
            del _INDEXES[old]
        found = _INDEXES[stamp] = Index(player)
        while len(_INDEXES) > MAX_PLAYERS_CACHED:
            _INDEXES.popitem(last=False)
    _INDEXES.move_to_end(stamp)
    return found


# ---- small shared pieces ----------------------------------------------------

def _board(fen):
    try:
        return chess.Board(fen if len(fen.split()) > 4 else fen + " 0 1")
    except (ValueError, AttributeError) as error:
        raise AppError("labPosition", "Unknown position.") from error


def _fen4(entry, ply):
    board = chess.Board()
    for uci in entry.ucis[:ply]:
        board.push(chess.Move.from_uci(uci))
    return " ".join(board.fen().split()[:4])


def _san(fen, uci):
    board = _board(fen)
    return board.san(chess.Move.from_uci(uci))


def _result(game):
    """1 White won, 0 Black won, 0.5 draw."""
    points = POINTS[game.result]
    return points if game.color == "white" else 1 - points


def _card(index, entry):
    game = entry.game
    names = {game.color: index.name, "black" if game.color == "white" else "white": game.opponent or "?"}
    ratings = {game.color: game.rating, "black" if game.color == "white" else "white": game.opponent_rating}
    return {"p": index.id, "g": entry.gid, "white": names["white"], "black": names["black"],
            "whiteRating": ratings["white"], "blackRating": ratings["black"], "result": _result(game),
            "color": game.color, "speed": game.speed, "date": game.start,
            "opening": game.opening, "plies": len(entry.sans)}


def _replay(sans, limit=600):
    """Every position of a game: [{fen, uci, san}] with the start first."""
    board = chess.Board()
    out = [{"fen": board.fen().split()[0], "uci": None, "san": None}]
    for san in sans[:limit]:
        try:
            move = board.parse_san(san)
        except ValueError:
            break
        if not move:
            break
        text = board.san(move)
        board.push(move)
        out.append({"fen": board.board_fen(), "uci": move.uci(), "san": text})
    return out


def _find(indexes, ref):
    index = indexes.get(ref.get("p"))
    entry = index and index.games.get(ref.get("g"))
    if entry is None:
        raise AppError("labGame", "This game is no longer loaded.")
    return index, entry


def _line(entry, ply):
    return " ".join((f"{i // 2 + 1}." if i % 2 == 0 else "") + san for i, san in enumerate(entry.sans[:ply]))


# ---- tools ------------------------------------------------------------------

def index_players(indexes, options):
    out = []
    for index in indexes.values():
        games = [e.game for e in index.games.values()]
        ratings = [g.rating for g in games if g.rating is not None]
        speeds = Counter(g.speed for g in games if g.speed)
        rating = median(ratings[:100]) if ratings else None
        # Recent opponents of about the same strength: candidates for "Recognize yourself".
        near = OrderedDict()
        for g in games:
            if g.opponent and g.opponent_rating and g.rating and abs(g.opponent_rating - g.rating) <= 150 \
                    and not g.opponent.startswith("Stockfish") and g.speed == (speeds.most_common(1) or [(None,)])[0][0]:
                near.setdefault(g.opponent, g.opponent_rating)
        out.append({"id": index.id, "name": index.name, "games": len(games), "positions": len(index.moves),
                    "rating": rating, "speeds": dict(speeds), "opponents": list(near)[:24]})
    return {"players": out}


def who(indexes, options):
    """Positions that at least two of the players had to solve; whose move is this?"""
    if len(indexes) < 2:
        raise AppError("labTwo", "Add at least two players.")
    seed = random.Random(options.get("seed", 1))
    holders = {}
    for index in indexes.values():
        for key in index.moves:
            if index.own(key):
                holders.setdefault(key, []).append(index)
    shared = [(key, who_) for key, who_ in holders.items() if len(who_) > 1]
    pool = {}
    for key, players in shared:
        choices = {p.id: {} for p in players}
        for player in players:
            for entry, ply in player.own(key):
                choices[player.id].setdefault(entry.ucis[ply], []).append((entry, ply))
        for player in players:
            for uci, found in choices[player.id].items():
                ply = found[0][1]
                if ply >= 4 and not any(uci in choices[o.id] for o in players if o is not player):
                    pool.setdefault(player.id, []).append((key, player, uci, found, choices, players))
    def habit(item):
        # Played more than once and more often than not from here: something to know,
        # not a coin toss between two single games.
        _, player, uci, found, choices, _ = item
        return len(found) > 1 and 2 * len(found) > sum(map(len, choices[player.id].values()))

    for items in pool.values():
        items.sort(key=lambda item: (item[3][0][1], item[3][0][0].gid))
        seed.shuffle(items)
        items.sort(key=lambda item: (not habit(item), item[3][0][1] < 8))  # habits, past the first moves
    rounds = max(1, min(50, int(options.get("rounds", 7))))
    used, questions = set(), []
    owners = sorted(pool)
    seed.shuffle(owners)
    turn = 0
    while len(questions) < rounds and any(pool.values()):
        owner = owners[turn % len(owners)]
        turn += 1
        if not pool.get(owner):
            continue
        key, player, uci, found, choices, players = pool[owner].pop(0)
        if key in used:
            continue
        used.add(key)
        entry, ply = found[0]
        fen = _fen4(entry, ply)
        names = [p.id for p in players]
        # Only players who have been in this position can be the answer.
        offer = [player.id] + [n for n in names if n != player.id][:3]
        seed.shuffle(offer)
        reveal = []
        for p in players:
            moves = sorted(choices[p.id].items(), key=lambda kv: -len(kv[1]))
            sample = choices[p.id].get(uci, moves[0][1])[0][0] if p is player else moves[0][1][0][0]
            reveal.append({"id": p.id, "moves": [{"san": _san(fen, m), "n": len(v)} for m, v in moves[:4]],
                           "game": _card(p, sample), "ply": ply})
        last = entry.ucis[ply - 1] if ply else None
        questions.append({"fen": fen, "ply": ply, "last": last, "uci": uci, "san": _san(fen, uci),
                          "times": len(found), "options": offer, "answer": player.id,
                          "reveal": reveal, "game": _card(player, entry)})
    return {"questions": questions, "shared": len(shared)}


def multiverse(indexes, options):
    """Positions reached in several games: forks, repeated errors, both colors winning."""
    kind = options.get("filter", "branches")
    low = max(4, int(options.get("minPly", 6)))
    positions = {}
    for index in indexes.values():
        for key, found in index.moves.items():
            for entry, ply in found:
                if low <= ply <= 40:
                    positions.setdefault(key, []).append((index, entry, ply))
    rows = []
    for key, found in positions.items():
        games = {}
        for index, entry, ply in found:
            games.setdefault(entry.gid, (index, entry, ply))
        if len(games) < 2:
            continue
        moves = {}
        for index, entry, ply in games.values():
            moves.setdefault(entry.ucis[ply], []).append((index, entry, ply))
        results = Counter(_result(e.game) for _, e, _ in games.values())
        players = sorted({i.id for i, _, _ in games.values()})
        mistake = None
        if kind == "branches":
            strong = [m for m, v in moves.items() if len(v) >= 2]
            if len(moves) < 2 or len(games) < 3:
                continue
            rank = (len(strong) > 1, len(games), len(moves))
        elif kind == "crossover":
            if len(players) < 2:
                continue
            rank = (len(players), len(moves) > 1, len(games))
        elif kind == "both":
            if not results[1] or not results[0]:
                continue
            rank = (min(results[1], results[0]), len(games))
        elif kind == "mistakes":
            worst = None
            for uci, v in moves.items():
                own = [(i, e, p) for i, e, p in v if _turn(p) == e.game.color]
                for pid in {i.id for i, _, _ in own}:
                    mine = [(i, e, p) for i, e, p in own if i.id == pid]
                    if len(mine) < 2:
                        continue
                    blunders = sum(_judgment(e, p) == "Blunder" for _, e, p in mine)
                    score = fmean(POINTS[e.game.result] for _, e, _ in mine)
                    if blunders >= 2 or (len(mine) >= 3 and score <= 0.34):
                        weight = (blunders >= 2, len(mine) * (1 - score))
                        if worst is None or weight > worst[0]:
                            worst = (weight, {"p": pid, "uci": uci, "n": len(mine), "score": score,
                                              "blunders": blunders})
            if worst is None:
                continue
            rank, mistake = worst
        else:
            raise AppError("labFilter", "Unknown filter.")
        rows.append((rank, key, games, moves, results, players, mistake))
    rows.sort(key=lambda row: (row[0], -next(iter(row[2].values()))[2]), reverse=True)
    out, seen = [], []
    for _, key, games, moves, results, players, mistake in rows:
        ids = frozenset(games)
        if any(ids == other or (len(ids & other) >= 0.9 * len(ids | other)) for other in seen):
            continue
        seen.append(ids)
        index, entry, ply = next(iter(games.values()))
        fen = _fen4(entry, ply)
        if mistake:
            mistake["san"] = _san(fen, mistake["uci"])
        side = _turn(ply)
        forks = []
        for uci, v in sorted(moves.items(), key=lambda kv: -len(kv[1])):
            points = [_result(e.game) if side == "white" else 1 - _result(e.game) for _, e, _ in v]
            forks.append({"uci": uci, "san": _san(fen, uci), "n": len(v), "score": fmean(points),
                          "players": sorted({i.id for i, _, _ in v}), "game": _card(v[0][0], v[0][1])})
        out.append({"fen": fen, "ply": ply, "n": len(games), "side": side, "players": players,
                    "results": {"white": results[1], "draw": results[0.5], "black": results[0]},
                    "line": _line(entry, ply), "moves": forks[:6], "mistake": mistake,
                    "games": [{**_card(i, e), "ply": p, "next": _san(fen, e.ucis[p])}
                              for i, e, p in list(games.values())[:40]]})
        if len(out) >= 30:
            break
    return {"positions": out, "found": len(rows)}


def branch(indexes, options):
    """The real futures of one position, as a tree a few moves deep."""
    board = _board(str(options.get("fen", "")))
    key = board._transposition_key()
    depth = max(2, min(6, int(options.get("depth", 4))))
    found = {}
    for index in indexes.values():
        for entry, ply in index.moves.get(key, ()):
            found.setdefault(entry.gid, (index, entry, ply))
    side = board.turn

    def node():
        return {"n": 0, "w": 0, "d": 0, "l": 0, "kids": OrderedDict(), "games": []}

    root = node()

    def count(at, item):
        index, entry, ply = item
        result = _result(entry.game)          # for White
        mine = result if side == chess.WHITE else 1 - result
        at["n"] += 1
        at["w" if mine == 1 else "d" if mine == 0.5 else "l"] += 1
        if len(at["games"]) < 4:
            at["games"].append({**_card(index, entry), "ply": ply})

    for item in found.values():
        _, entry, ply = item
        at = root
        count(at, item)
        for uci in entry.ucis[ply:ply + depth]:
            at = at["kids"].setdefault(uci, node())
            count(at, item)

    def out(at, board, uci=None, san=None, level=0):
        kids = sorted(at["kids"].items(), key=lambda kv: (-kv[1]["n"], kv[0]))
        limit = 5 if level == 0 else 3 if level == 1 else 2
        children = []
        for move_uci, kid in kids[:limit]:
            move = chess.Move.from_uci(move_uci)
            if move not in board.legal_moves:
                continue
            text = board.san(move)
            board.push(move)
            children.append(out(kid, board, move_uci, text, level + 1))
            board.pop()
        return {"uci": uci, "san": san, "fen": board.board_fen(), "n": at["n"], "w": at["w"], "d": at["d"],
                "l": at["l"], "games": at["games"], "hidden": sum(k["n"] for _, k in kids[limit:]),
                "children": children}

    if not root["n"]:
        raise AppError("labGame", "This game is no longer loaded.")
    return {"root": out(root, board), "side": "white" if side else "black", "ply": next(iter(found.values()))[2]}


def _judgment(entry, ply):
    analysis = entry.game.raw.get("analysis")
    if not isinstance(analysis, list) or ply >= len(analysis) or not isinstance(analysis[ply], dict):
        return None
    judgment = analysis[ply].get("judgment")
    return judgment.get("name") if isinstance(judgment, dict) else None


def replay(indexes, options):
    index, entry = _find(indexes, options.get("ref") or {})
    return {"game": _card(index, entry), "positions": _replay(entry.sans)}


def _slice(index, part):
    games = sorted(index.games.values(), key=lambda e: e.game.start)
    if part == "early":
        games = games[: len(games) // 2]
    elif part == "late":
        games = games[len(games) // 2:]
    return {e.gid for e in games}, (games[0].game.start, games[-1].game.start) if games else None


def _decisions(player, allowed, board):
    """What a player really did here: [(uci, [entries])], most frequent first."""
    counts = {}
    for e, p in player.own(board._transposition_key()):
        if e.gid in allowed:
            counts.setdefault(e.ucis[p], []).append(e)
    return sorted(counts.items(), key=lambda kv: (-len(kv[1]), kv[0]))


def _longest(sides, sets, start=None, start_ply=0, budget=20_000):
    """The longest line in which every move was once played by its side from that position."""
    memo, budget = {}, [budget]

    def best(board, ply):
        key = board._transposition_key()
        if key in memo:
            return memo[key]
        memo[key] = []            # a repetition ends the line
        color = _turn(ply)
        line = []
        if ply < MAX_PLY and budget[0] > 0:
            for uci, found in _decisions(sides[color], sets[color][0], board):
                budget[0] -= 1
                move = chess.Move.from_uci(uci)
                if move not in board.legal_moves:
                    continue
                board.push(move)
                rest = best(board, ply + 1)
                board.pop()
                if len(rest) + 1 > len(line):
                    line = [uci, *rest]
        memo[key] = line
        return line

    return best(start.copy(stack=False) if start else chess.Board(), start_ply)


# ---- imitation: a small model of how one player chooses ------------------------
# A conditional logit over the legal moves, trained on the player's own decisions.
# It knows what was chosen and simple facts about a move; it does not calculate
# variations, and its hit rate is measured on games it never saw.

ML_PLY = 80
ML_TRAIN = 1400        # decisions to learn from
ML_TEST = 300          # decisions, from other games, to check the model on
_MODELS = OrderedDict()


def _features(board, move, last_to):
    """Facts about a move as sparse (name, value) pairs, from the mover's side."""
    mover = board.turn
    piece = board.piece_type_at(move.from_square)
    flip = 0 if mover == chess.WHITE else 56
    to, frm = move.to_square ^ flip, move.from_square ^ flip
    value = VALUES[piece] / 9 if piece != 6 else 0.5
    out = [("sq%d:%d" % (piece, to), 1.0), ("piece%d" % piece, 1.0),
           ("forward", ((to >> 3) - (frm >> 3)) / 7),
           ("centre", 1 - (abs((to & 7) - 3.5) + abs((to >> 3) - 3.5)) / 7)]
    if board.is_capture(move):
        taken = board.piece_type_at(move.to_square) or 1          # en passant takes a pawn
        out.append(("capture", 1.0))
        out.append(("gain", VALUES[taken] / 9))
        if move.to_square == last_to:
            out.append(("recapture", 1.0))
    if board.is_attacked_by(not mover, move.from_square):
        out.append(("escape", value))
    if board.is_castling(move):
        out.append(("castle", 1.0))
    if move.promotion:
        out.append(("promotion", 1.0))
    if piece in (2, 3) and frm < 8:
        out.append(("develop", 1.0))
    board.push(move)
    if board.is_check():
        out.append(("check", 1.0))
        if board.is_checkmate():
            out.append(("mate", 1.0))
    if board.is_attacked_by(not mover, move.to_square):
        guarded = board.is_attacked_by(mover, move.to_square)
        out.append(("risk_guarded" if guarded else "risk", value))
    board.pop()
    return out


def _decisions_of(entry, limit=ML_PLY):
    """(options, chosen) for every decision of the player in one game."""
    board, last_to = chess.Board(), None
    parity = 0 if entry.game.color == "white" else 1
    for ply, san in enumerate(entry.sans[:limit]):
        try:
            move = board.parse_san(san)
        except ValueError:
            return
        if not move:
            return
        if ply % 2 == parity:
            legal = list(board.legal_moves)
            if len(legal) > 1:
                yield [_features(board, m, last_to) for m in legal], legal.index(move)
        board.push(move)
        last_to = move.to_square


def _probabilities(weights, options, temperature=1.0):
    scores = [sum(weights.get(name, 0.0) * v for name, v in f) / temperature for f in options]
    top = max(scores)
    raw = [exp(x - top) for x in scores]
    total = sum(raw)
    return [x / total for x in raw]


def _model(index, allowed, stamp):
    found = _MODELS.get(stamp)
    if found is not None:
        return found
    rng = random.Random(7)
    games = sorted((index.games[g] for g in allowed), key=lambda e: e.gid)
    rng.shuffle(games)
    # Whole games are held out, so that the check is on games never seen.
    held = games[::6]
    seen = [e for i, e in enumerate(games) if i % 6]

    def collect(source, wanted):
        out = []
        for entry in source:
            out.extend(_decisions_of(entry))
            if len(out) >= wanted:
                break
        return out[:wanted]

    train, test = collect(seen, ML_TRAIN), collect(held, ML_TEST)
    weights = {}
    for epoch in range(3):
        rate = 0.25 / (1 + epoch)
        rng.shuffle(train)
        for options, chosen in train:
            probs = _probabilities(weights, options)
            for i, (f, p) in enumerate(zip(options, probs)):
                error = (1.0 if i == chosen else 0.0) - p
                if abs(error) < 0.005:
                    continue
                for name, v in f:
                    old = weights.get(name, 0.0)
                    weights[name] = old + rate * (error * v - 0.002 * old)
    top1 = top3 = chance = 0.0
    for options, chosen in test:
        probs = _probabilities(weights, options)
        order = sorted(range(len(probs)), key=lambda i: -probs[i])
        top1 += order[0] == chosen
        top3 += chosen in order[:3]
        chance += 1 / len(options)
    n = len(test)
    found = {"weights": weights, "trained": len(train), "tested": n,
             "top1": top1 / n if n else None, "top3": top3 / n if n else None,
             "chance": chance / n if n else None}
    _MODELS[stamp] = found
    while len(_MODELS) > 6:
        _MODELS.popitem(last=False)
    return found


def _imitate(model, board, rng, last_to, visited):
    """A move the model would choose: one of its likeliest, weighted."""
    legal = list(board.legal_moves)
    probs = _probabilities(model["weights"], [_features(board, m, last_to) for m in legal], 0.8)
    ranked = sorted(zip(probs, range(len(legal))), reverse=True)[:5]
    # Not into a third repetition while something else is possible.
    fresh = []
    for p, i in ranked:
        board.push(legal[i])
        if visited[board._transposition_key()] < 2:
            fresh.append((p, i))
        board.pop()
    ranked = fresh or ranked
    p, i = rng.choices(ranked, [p * p for p, _ in ranked])[0]
    return legal[i], p, [(board.san(legal[j]), q) for q, j in ranked[:4]]


def _sides(indexes, options):
    a, b = indexes.get(options.get("a")), indexes.get(options.get("b"))
    if a is None or b is None:
        raise AppError("labTwo", "Choose two players.")
    parts = {"white": options.get("aPart", "all"), "black": options.get("bPart", "all")}
    if a is b and parts["white"] == parts["black"]:
        raise AppError("labSame", "Choose two different periods of the same player.")
    sides = {"white": a, "black": b}
    return sides, parts, {color: _slice(sides[color], parts[color]) for color in sides}


def tree(indexes, options):
    """One step of the tree of real moves: what was played here, and how far each way goes."""
    sides, _, sets = _sides(indexes, options)
    board, path = chess.Board(), [{"fen": chess.STARTING_BOARD_FEN, "uci": None, "san": None}]
    for uci in list(options.get("line") or [])[:MAX_PLY]:
        try:
            move = chess.Move.from_uci(uci)
        except (ValueError, TypeError):
            break
        if move not in board.legal_moves:
            break
        san = board.san(move)
        board.push(move)
        path.append({"fen": board.board_fen(), "uci": uci, "san": san})
    ply = len(path) - 1
    color = _turn(ply)
    ranked = _decisions(sides[color], sets[color][0], board) if ply < MAX_PLY else []
    total = sum(len(v) for _, v in ranked)
    moves = []
    for uci, found in ranked[:8]:
        move = chess.Move.from_uci(uci)
        if move not in board.legal_moves:
            continue
        san = board.san(move)
        board.push(move)
        depth = len(_longest(sides, sets, board, ply + 1, budget=2500))
        fen = board.board_fen()
        board.pop()
        moves.append({"uci": uci, "san": san, "n": len(found), "of": total, "depth": depth, "fen": fen,
                      "game": _card(sides[color], found[0])})
    return {"ply": ply, "color": color, "by": sides[color].id, "path": path, "moves": moves,
            "over": board.outcome(claim_draw=False) is not None}


def never(indexes, options):
    """A game assembled move by move from what each side really played in that position.

    Mode ``ml`` goes on when the real moves run out: a model of each player picks,
    and every such move is marked as the model's.
    """
    sides, parts, sets = _sides(indexes, options)
    rng = random.Random(options.get("seed", 1))
    mode = options.get("mode") if options.get("mode") in ("top", "long", "ml") else "sample"
    path = _longest(sides, sets) if mode == "long" else []
    board = chess.Board()
    moves, reason, visited = [], "data", Counter()
    visited[board._transposition_key()] += 1
    last_real = []
    models = {}
    if mode == "ml":
        for color, index in sides.items():
            stamp = (index.id, frozenset(sets[color][0]).__hash__())
            models[color] = _model(index, sets[color][0], stamp)
            if not models[color]["trained"]:
                raise AppError("labFew", "Not enough games.")
    cap = 160 if mode == "ml" else MAX_PLY
    last_to = None
    while True:
        ply = len(moves)
        outcome = board.outcome(claim_draw=False)
        if outcome is not None or visited[board._transposition_key()] >= 3:
            reason = "over"
            break
        if ply >= cap:
            reason = "cap"
            break
        color = _turn(ply)
        player, allowed = sides[color], sets[color][0]
        ranked = _decisions(player, allowed, board) if ply < MAX_PLY else []
        if not ranked and mode == "ml":
            move, p, likely = _imitate(models[color], board, rng, last_to, visited)
            san = board.san(move)
            board.push(move)
            last_to = move.to_square
            visited[board._transposition_key()] += 1
            moves.append({"fen": board.board_fen(), "uci": move.uci(), "san": san, "by": player.id,
                          "color": color, "model": True, "p": p, "n": 0, "of": 0,
                          "alternatives": [{"san": x, "p": q} for x, q in likely]})
            continue
        if not ranked or (mode == "long" and ply >= len(path)):
            break
        counts = dict(ranked)
        uci = (ranked[0][0] if mode == "top" else path[ply] if mode == "long"
               else rng.choices([m for m, _ in ranked], [len(v) for _, v in ranked])[0])
        move = chess.Move.from_uci(uci)
        if move not in board.legal_moves:
            break
        total = sum(len(v) for v in counts.values())
        alternatives = [{"san": board.san(chess.Move.from_uci(m)), "n": len(v)} for m, v in ranked[:4]]
        san = board.san(move)
        board.push(move)
        last_to = move.to_square
        visited[board._transposition_key()] += 1
        last_real = [_card(player, e) for e in counts[uci][:3]]
        moves.append({"fen": board.board_fen(), "uci": uci, "san": san, "by": player.id, "color": color,
                      "n": len(counts[uci]), "of": total, "alternatives": alternatives})
    outcome = board.outcome(claim_draw=False)
    real = next((i for i, m in enumerate(moves) if m.get("model")), len(moves))
    thinnest = next((i for i, m in enumerate(moves[:real]) if m["of"] < 3), None)
    return {"moves": moves, "reason": reason, "mode": mode, "start": chess.STARTING_BOARD_FEN,
            "result": outcome.result() if outcome else None, "thinFrom": thinnest,
            "sources": last_real, "real": real,
            "models": {c: {k: m[k] for k in ("trained", "tested", "top1", "top3", "chance")}
                       for c, m in models.items()},
            "sides": {c: {"p": sides[c].id, "part": parts[c], "games": len(sets[c][0]), "span": sets[c][1]}
                      for c in sides}}


def recognize(indexes, options):
    """Five games without names; one of them is the player's own."""
    me = indexes.get(options.get("target"))
    if me is None:
        raise AppError("labTarget", "Choose whose game is hidden.")
    others = [i for i in indexes.values() if i is not me and i.name.casefold() != me.name.casefold()]
    rng = random.Random(options.get("seed", 1))
    speeds = Counter(e.game.speed for e in me.games.values() if e.game.speed)
    if not speeds:
        raise AppError("labFew", "Not enough games.")
    speed = options.get("speed") if speeds.get(options.get("speed")) else speeds.most_common(1)[0][0]

    def usable(index, color=None):
        return [e for e in index.games.values()
                if e.game.speed == speed and len(e.sans) >= 30 and (color is None or e.game.color == color)
                and (index is me or (e.game.opponent or "").casefold() != me.name.casefold())]

    def profile(index):
        report = chess_dna([e.game.raw for e in index.games.values() if e.game.speed == speed], index.name.casefold())
        values = {m["key"]: m["value"] for m in report.get("metrics", ()) if m.get("group") == "style"}
        if not values:
            values = {m["key"]: m.get("value") for m in report.get("metrics", ())}
        ratings = [e.game.rating for e in usable(index) if e.game.rating is not None]
        return values, median(ratings) if ratings else None

    mine, my_rating = profile(me)
    ranked = []
    for other in others:
        if len(usable(other)) < 3:
            continue
        values, rating = profile(other)
        common = [k for k, v in values.items() if v is not None and mine.get(k) is not None]
        style = fmean(abs(values[k] - mine[k]) for k in common) if common else 100.0
        gap = abs(rating - my_rating) if rating is not None and my_rating is not None else 400
        ranked.append((style + gap / 8, style, gap, other))
    ranked.sort(key=lambda row: (row[0], row[3].id))
    if len(ranked) < 4:
        raise AppError("labRivals", "Four other players with games are needed.", have=len(ranked))
    pool = ranked[:6]
    rounds, used = [], set()
    for number_ in range(max(1, min(8, int(options.get("rounds", 5))))):
        color = ("white", "black")[rng.randrange(2)]
        own = [e for e in usable(me, color) if e.gid not in used]
        if not own:
            color = "black" if color == "white" else "white"
            own = [e for e in usable(me, color) if e.gid not in used]
        if not own:
            break
        true = rng.choice(own)
        chosen = [(me, true)]
        rivals = rng.sample(pool, len(pool))
        for _, _, _, rival in rivals:
            games = [e for e in usable(rival, color) if e.gid not in used and e.gid != true.gid]
            if not games:
                continue
            games.sort(key=lambda e: (abs(len(e.sans) - len(true.sans)), e.gid))
            chosen.append((rival, rng.choice(games[:5])))
            if len(chosen) == 5:
                break
        if len(chosen) < 5:
            break
        used.update(e.gid for _, e in chosen)
        rng.shuffle(chosen)
        rounds.append({"color": color,
                       "answer": next(i for i, (owner, _) in enumerate(chosen) if owner is me),
                       "cards": [{"positions": _replay(e.sans, 120), "game": _card(owner, e)} for owner, e in chosen]})
    if not rounds:
        raise AppError("labFew", "Not enough games.")
    return {"rounds": rounds, "speed": speed,
            "rivals": [{"id": r.id, "name": r.name, "styleGap": round(style), "ratingGap": round(gap)}
                       for _, style, gap, r in pool]}


def _material(board, color):
    total = 0
    for piece in board.piece_map().values():
        total += VALUES[piece.piece_type] * (1 if piece.color == color else -1)
    return total


def _takes(board, depth=6):
    """How many pawns of material the side to move can win by captures alone."""
    best = 0
    if depth:
        for move in list(board.generate_legal_captures()):
            value = VALUES[board.piece_type_at(move.to_square) or chess.PAWN]
            board.push(move)
            best = max(best, value - _takes(board, depth - 1))
            board.pop()
    return best


def _gives_away(boards, moves, i):
    """Did this very move leave a piece, or more, to be taken?"""
    got = 0
    if boards[i].is_capture(moves[i]):
        got = VALUES[boards[i].piece_type_at(moves[i].to_square) or chess.PAWN]
    return _takes(boards[i + 1].copy(stack=False)) - got >= 3


def _allows_mate(board):
    """Can the side to move mate at once?"""
    for move in list(board.legal_moves):
        if board.gives_check(move):
            board.push(move)
            mate = board.is_checkmate()
            board.pop()
            if mate:
                return True
    return False


def _swing(analysis, ply):
    def value(item):
        if not isinstance(item, dict):
            return None
        if "mate" in item:
            return 10_000 if item["mate"] > 0 else -10_000
        return item.get("eval")
    before = value(analysis[ply - 1]) if ply else 20
    after = value(analysis[ply])
    return None if before is None or after is None else (before - after) * (1 if ply % 2 == 0 else -1)


def _case(entry):
    """One lost game as a case, or None when no single fact explains it."""
    game, sans = entry.game, entry.sans
    if game.result != "loss" or len(sans) < 20:
        return None
    color = chess.WHITE if game.color == "white" else chess.BLACK
    parity = 0 if color == chess.WHITE else 1
    board = chess.Board()
    moves, balance, boards = [], [0], [board.copy(stack=False)]
    for san in sans[:300]:
        try:
            move = board.parse_san(san)
        except ValueError:
            return None
        moves.append(move)
        board.push(move)
        balance.append(_material(board, color))
        boards.append(board.copy(stack=False))
    status = game.raw.get("status")
    mine = [i for i in range(parity, len(moves)) if i % 2 == parity]
    if not mine:
        return None
    crime, kind, best, swing = None, None, None, None
    analysis = game.raw.get("analysis")
    if isinstance(analysis, list):
        worst = []
        for i in mine:
            if i < len(analysis) and i >= 8 and _judgment(entry, i) == "Blunder":
                value = _swing(analysis, i)
                if value is not None and value > 0:
                    # Losing a won or level game counts for more than digging deeper.
                    before = analysis[i - 1].get("eval") if isinstance(analysis[i - 1], dict) else None
                    sign = 1 if color == chess.WHITE else -1
                    lost_already = before is not None and before * sign < -500
                    worst.append((not lost_already, min(value, 3000), -i))
        if worst:
            _, swing, i = max(worst)
            crime, kind = -i, "engine"
            tip = analysis[crime].get("best")
            if isinstance(tip, str):
                try:
                    best = boards[crime].san(chess.Move.from_uci(tip))
                except (ValueError, AssertionError):
                    best = None
    mated = status == "mate" and boards[-1].is_checkmate() and boards[-1].turn == color
    if crime is None and mated and len(moves) >= 2 and (len(moves) - 2) % 2 == parity:
        before = boards[-3].copy()
        for move in list(before.legal_moves):
            before.push(move)
            safe = not _allows_mate(before)
            before.pop()
            if safe:
                crime, kind = len(moves) - 2, "mate"
                break
    if crime is None:
        for i in mine:
            if i < 8 or i + 4 > len(moves):
                continue
            was = balance[i]
            # Gone three plies after the reply and never won back.
            if was - balance[i + 4] >= 3 and max(balance[i + 4:]) <= was - 3:
                crime, kind = i, "material"
                # The window also sees a blunder made one move later, after a fair exchange.
                if (i + 2 < len(moves) and balance[i + 2] >= was and not _gives_away(boards, moves, i)
                        and _gives_away(boards, moves, i + 2)):
                    crime = i + 2
                break
    if mated:
        death = "mate"
    elif status in ("outoftime", "timeout"):
        death = "time"
    else:
        death = None
    if crime is None:
        if death != "time":
            return None
        kind = "time"
    lost = None
    if crime is not None:
        taken = []
        for i in range(crime + 1, min(len(moves), crime + 6), 2):
            before = boards[i]
            if before.is_capture(moves[i]):
                piece = before.piece_at(moves[i].to_square)
                if piece is not None:
                    taken.append(VALUES[piece.piece_type])
        lost = max(taken, default=0)
    if death is None:
        death = {9: "queen", 5: "rook", 3: "piece"}.get(lost, "position")
    story = None
    if crime is not None:
        after = boards[crime + 1]
        replies, victims = [], []
        for i in range(crime + 1, min(len(moves), crime + 6)):
            before = boards[i]
            replies.append(before.san(moves[i]))
            if i % 2 != parity and before.is_capture(moves[i]):
                piece = before.piece_type_at(moves[i].to_square)
                if piece:
                    victims.append({"piece": piece, "square": chess.square_name(moves[i].to_square),
                                    "value": VALUES[piece], "move": before.san(moves[i]), "ply": i})
        victim = max(victims, key=lambda v: v["value"], default=None)
        moved = boards[crime].piece_type_at(moves[crime].from_square)
        # What stood attacked and unguarded right after the fateful move.
        hanging = [{"piece": p.piece_type, "square": chess.square_name(sq)}
                   for sq, p in after.piece_map().items()
                   if p.color == color and p.piece_type != chess.KING
                   and after.is_attacked_by(not color, sq) and not after.is_attacked_by(color, sq)]
        story = {"moved": moved, "victim": victim, "replies": replies, "hanging": hanging[:4],
                 "lost": balance[crime] - min(balance[crime + 1:crime + 6] or [balance[crime]])}
    return {"kind": kind, "crime": crime, "death": death, "best": best, "swing": swing,
            "balance": balance, "story": story}


def crimes(indexes, options):
    index = indexes.get(options.get("suspect"))
    if index is None:
        raise AppError("labTarget", "Choose a player.")
    rng = random.Random(options.get("seed", 1))
    games = [e for e in index.games.values() if e.game.result == "loss" and len(e.sans) >= 20]
    games.sort(key=lambda e: e.gid)
    rng.shuffle(games)
    wanted = max(1, min(8, int(options.get("count", 5))))
    cases, spare = [], []
    for entry in games[:80]:
        case = _case(entry)
        if case is None:
            continue
        # A variety of crimes reads better than five of one kind.
        (cases if sum(c[1]["kind"] == case["kind"] for c in cases) < 2 else spare).append((entry, case))
        if len(cases) >= wanted:
            break
    cases += spare[: wanted - len(cases)]
    out = []
    for entry, case in cases:
        positions = _replay(entry.sans, 300)
        crime, total = case["crime"], len(positions) - 1
        parity = 0 if entry.game.color == "white" else 1
        scene = total if crime is None else min(total, crime + 5)
        suspects, answer = [], None
        if crime is not None:
            others = [i for i in range(parity, scene, 2) if i != crime and i >= max(0, crime - 12)]
            suspects = sorted(rng.sample(others, min(3, len(others))) + [crime])
            answer = suspects.index(crime)
        out.append({"game": _card(index, entry), "positions": positions, "color": entry.game.color,
                    "kind": case["kind"], "death": case["death"], "scene": scene, "crime": crime,
                    "suspects": suspects, "answer": answer, "best": case["best"], "swing": case["swing"],
                    "story": case["story"],
                    "material": case["balance"][: total + 1]})
    return {"cases": out, "losses": len(games)}


def butterfly(indexes, options):
    """One position, two habits, different results. Observed, not proven."""
    index = indexes.get(options.get("player"))
    if index is None:
        raise AppError("labTarget", "Choose a player.")
    color = options.get("color")
    least, rows, tested = max(3, int(options.get("min", 4))), [], 0
    for key, found in index.moves.items():
        own = [(e, p) for e, p in found if _turn(p) == e.game.color and p < 30
               and (color not in ("white", "black") or e.game.color == color)]
        if len(own) < 2 * least + 2:
            continue
        moves = {}
        for e, p in own:
            expected = expected_score(e.game)
            if expected is not None:
                moves.setdefault(e.ucis[p], []).append((e, p, POINTS[e.game.result] - expected))
        branches = [(uci, v) for uci, v in moves.items() if len(v) >= least]
        if len(branches) < 2:
            continue
        tested += 1
        branches.sort(key=lambda kv: fmean(r for _, _, r in kv[1]))
        worse, better = branches[0], branches[-1]
        a, b = [r for _, _, r in better[1]], [r for _, _, r in worse[1]]
        diff = fmean(a) - fmean(b)
        # A floor under the variance keeps a run of equal results from looking certain.
        se = sqrt(max(pvariance(a), 0.06) / len(a) + max(pvariance(b), 0.06) / len(b))
        if diff < 0.12:
            continue
        rows.append((diff / se, len(a) + len(b), diff, se, key, own, better, worse))
    rows.sort(key=lambda row: (row[0], row[1], row[4].__repr__()), reverse=True)
    out, seen = [], []
    for z, total, diff, se, key, own, better, worse in rows:
        ids = {e.gid for e, _ in own}
        if any(len(ids & other) >= 0.8 * min(len(ids), len(other)) for other in seen):
            continue
        seen.append(ids)
        entry, ply = better[1][0][:2]
        fen = _fen4(entry, ply)

        def replies(games):
            """What happened next: the opponent's answers, with the results after each."""
            after = {}
            for e, p, _ in games:
                if p + 1 < len(e.ucis):
                    after.setdefault(e.ucis[p + 1], []).append(e)
            out = []
            for uci, found in sorted(after.items(), key=lambda kv: (-len(kv[1]), kv[0]))[:4]:
                board = _board(fen)
                board.push(chess.Move.from_uci(games[0][0].ucis[games[0][1]]))
                move = chess.Move.from_uci(uci)
                own = {e.gid for e in found}
                first = next((e, p) for e, p, _ in games if e.gid in own)
                board = _board(fen)
                board.push(chess.Move.from_uci(first[0].ucis[first[1]]))
                if move not in board.legal_moves:
                    continue
                out.append({"san": board.san(move), "uci": uci, "n": len(found),
                            "score": fmean(POINTS[e.game.result] for e in found)})
            return out

        def endings(games):
            """How the lost games of this branch ended."""
            return dict(Counter(e.game.raw.get("status") or "other"
                                for e, _, _ in games if e.game.result == "loss"))

        def side_of(item):
            uci, games = item
            points = [POINTS[e.game.result] for e, _, _ in games]
            score = fmean(points)
            low, high = _wilson(sum(points), len(points))
            board = _board(fen)
            move = chess.Move.from_uci(uci)
            san = board.san(move)
            board.push(move)
            opponents = [e.game.opponent_rating for e, _, _ in games if e.game.opponent_rating is not None]
            wins, draws = points.count(1.0), points.count(0.5)
            return {"uci": uci, "san": san, "after": board.board_fen(), "n": len(points), "score": score,
                    "w": wins, "d": draws, "l": len(points) - wins - draws, "low": low, "high": high,
                    "expected": score - fmean(r for _, _, r in games),
                    "opponents": round(fmean(opponents)) if opponents else None,
                    "replies": replies(games), "endings": endings(games),
                    "games": [_card(index, e) for e, _, _ in games[:5]]}

        out.append({"fen": fen, "ply": ply, "side": _turn(ply), "line": _line(entry, ply),
                    "better": side_of(better), "worse": side_of(worse), "diff": diff,
                    "low": diff - 1.96 * se, "high": diff + 1.96 * se,
                    "level": "clear" if z >= 2.576 else "maybe" if z >= 1.645 else "noise"})
        if len(out) >= 8:
            break
    return {"branches": out, "tested": tested, "games": len(index.games)}


TOOLS = {"index": index_players, "who": who, "multiverse": multiverse, "replay": replay, "tree": tree, "branch": branch, "never": never,
         "recognize": recognize, "crimes": crimes, "butterfly": butterfly}


def run(tool, players, options=None):
    """``players``: [{"id", "name", "rev", "games"}]."""
    _require()
    if tool not in TOOLS:
        raise AppError("labTool", "Unknown tool.")
    if not isinstance(players, list) or not 1 <= len(players) <= MAX_PLAYERS_CACHED:
        raise AppError("labPlayers", "Add players first.")
    indexes = OrderedDict((p["id"], _index(p)) for p in players)
    return TOOLS[tool](indexes, options if isinstance(options, dict) else {})
