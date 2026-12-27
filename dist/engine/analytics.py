"""Chronological player report from Lichess game objects."""

from collections import Counter, deque
from math import sqrt
from statistics import fmean, median

from . import insights
from .features import opening_family
from .forecast import expected_win, fit_model, predict, prepare_split
from .schema import COLORS, POINTS, RESULTS, mapping, number, select_games

MINUTE = 60_000
SESSION_MINUTES = 30
RECENT_LIMIT = 30
COMEBACK_CP = 150


def _rate(count, total):
    return count / total if total else None


def _average(values):
    return fmean(values) if values else None


def _wilson(wins, total):
    if not total:
        return None, None
    fraction = wins / total
    z = 1.959963984540054
    scale = 1 + z * z / total
    center = (fraction + z * z / (2 * total)) / scale
    radius = z * sqrt((fraction * (1 - fraction) + z * z / (4 * total)) / total) / scale
    return (0 if wins == 0 else max(0, center - radius),
            1 if wins == total else min(1, center + radius))


def _summary(games):
    counts = Counter(game.result for game in games)
    total = len(games)
    wins, draws, losses = (counts[outcome] for outcome in ("win", "draw", "loss"))
    return {
        "n": total, "wins": wins, "draws": draws, "losses": losses,
        "winRate": _rate(wins, total), "score": _rate(wins + draws / 2, total),
    }


def _row(games, **fields):
    return dict(fields, n=len(games), winRate=_rate(sum(game.result == "win" for game in games), len(games)))


def _paired_rating(game):
    return game.rating is not None and game.opponent_rating is not None


def _expectation(games):
    if not games or not all(map(_paired_rating, games)):
        return None
    return fmean(expected_win(game.rating, game.opponent_rating, game.color) for game in games)


def _rating_history(games):
    rated = sorted(
        (game for game in games if game.rating is not None and game.raw.get("rated") is not False),
        key=lambda game: game.end if game.end is not None else game.start,
    )
    history = [
        {
            "date": game.end if game.end is not None else game.start,
            "rating": game.rating + (game.rating_delta or 0),
            "before": game.rating,
            "id": game.id,
            "result": game.result,
        }
        for game in rated
    ]
    if not history:
        return history, None, None, None
    first_rating = rated[0].rating
    latest = history[-1]["rating"]
    peak = max([row["rating"] for row in history] + [game.rating for game in rated])
    return history, latest, latest - first_rating, peak


ENDINGS = {"mate": "mate", "resign": "resign", "outoftime": "time", "timeout": "time"}


MAX_LINE = 6  # half-moves


def _common_line(games):
    """The first moves that most games of one opening share."""
    line = []
    while len(line) < MAX_LINE:
        following = Counter(g[len(line)] for g in games if len(g) > len(line))
        if not following:
            break
        move, count = following.most_common(1)[0]
        # The first move is always named; later ones only while most games agree.
        if line and count * 2 <= len(games):
            break
        line.append(move)
        games = [g for g in games if len(g) >= len(line) and g[len(line) - 1] == move]
    return line


def field_rows(games):
    """Every game as one short row, for the field on which each game is a square.

    Columns: id, start (ms), result, color, opening index, opponent, opponent's rating,
    own rating, full moves, ending, whether the time of day is known.
    """
    names = {}
    played = []  # for each opening, the move lists of its games
    rows = []
    for game in games:
        family = opening_family(game)
        moves = game.raw.get("moves")
        moves = moves.split() if isinstance(moves, str) else []
        plies = len(moves)
        if family:
            if names.setdefault(family, len(names)) == len(played):
                played.append([])
            played[names[family]].append(moves[:MAX_LINE])
        rows.append([
            game.id, game.start, RESULTS.index(game.result), COLORS.index(game.color),
            names[family] if family else -1,
            game.opponent, game.opponent_rating, game.rating, (plies + 1) // 2 or None,
            "draw" if game.result == "draw" else ENDINGS.get(game.raw.get("status"), "other"),
            int(_precise_start(game)),
        ])
    return {"openings": list(names), "lines": [_common_line(g) for g in played], "rows": rows}


def _precise_start(game):
    return game.raw.get("startTimeKnown") is not False


def _availability(game):
    if game.end is not None:
        return game.end
    if _precise_start(game) and game.speed not in (None, "correspondence"):
        # Timed games imported from PGN generally lack an end timestamp.
        # Their order still establishes prior outcomes, but cannot measure rest.
        return game.start
    return None


def _advance_streak(current, result):
    if result == "win":
        return max(0, current) + 1
    if result == "loss":
        return min(0, current) - 1
    return 0


def _chronological_features(games):
    available = [(time, index) for index, game in enumerate(games) if (time := _availability(game)) is not None]
    available.sort()
    recent_points = deque(maxlen=10)
    contexts = []
    latest_end = None
    position_in_session = 0
    streak = 0
    previous_result = None
    cursor = 0
    previous_start = None

    for game in games:
        precise = _precise_start(game)
        while precise and cursor < len(available) and available[cursor][0] < game.start:
            _, index = available[cursor]
            finished = games[index]
            recent_points.append(POINTS[finished.result])
            previous_result = finished.result
            streak = _advance_streak(streak, finished.result)
            latest_end = finished.end
            cursor += 1

        rest = (game.start - latest_end) / MINUTE if precise and latest_end is not None else None
        same_batch = previous_start is not None and previous_start == game.start
        if not precise or not position_in_session or (not same_batch and (rest is None or rest >= SESSION_MINUTES)):
            position_in_session = 1
        elif not same_batch:
            position_in_session += 1

        contexts.append({
            "rating": game.rating, "opponentRating": game.opponent_rating, "color": game.color,
            "streak": streak if precise else 0, "session": position_in_session, "rest": rest,
            "form": fmean(recent_points) if precise and recent_points else 0.5,
            "previousResult": previous_result if precise else None, "hasStartTime": precise,
        })
        previous_start = game.start if precise else None

    # Defaults describe a future game and can use all known completed outcomes.
    suffix = sorted(range(len(games)), key=lambda i: (_availability(games[i]) or games[i].start, i))
    recent = [POINTS[games[i].result] for i in suffix[-10:]]
    last_streak = 0
    for i in suffix:
        last_streak = _advance_streak(last_streak, games[i].result)
    rests = [row["rest"] for row in contexts if row["rest"] is not None]
    return contexts, last_streak, _average(recent), median(rests) if rests else 30


def _group_context(games, contexts):
    by_streak = {value: [] for value in range(-3, 4)}
    by_break = [[], [], []]
    sessions = [[], [], [], []]
    exact_sessions = False

    for game, context in zip(games, contexts):
        rest = context["rest"]
        if rest is not None:
            exact_sessions = True
        if context["hasStartTime"]:
            sessions[min(context["session"], 4) - 1].append(game)
        if context["previousResult"] is not None:
            streak = max(-3, min(context["streak"], 3))
            by_streak[streak].append(game)
        if context["previousResult"] == "loss" and rest is not None:
            category = 0 if rest < 5 else (1 if rest < SESSION_MINUTES else 2)
            by_break[category].append(game)

    streak_keys = ("l3", "l2", "l1", "none", "w1", "w2", "w3")
    streaks = []
    for group, key in zip(by_streak.values(), streak_keys):
        row = _row(group, key=key)
        low, high = _wilson(sum(game.result == "win" for game in group), len(group))
        row.update(
            expected=_expectation(group), low=low, high=high,
            timeoutRate=_rate(sum(game.timed_loss for game in group), len(group)),
        )
        streaks.append(row)
    breaks = [_row(group, key=key) for group, key in zip(by_break, ("lt5", "5to29", "ge30"))]
    if not exact_sessions:
        sessions = [[], [], [], []]
    session_rows = [_row(group, key=key) for group, key in zip(sessions, ("s1", "s2", "s3", "s4"))]
    return streaks, breaks, session_rows


def _openings(games):
    groups = {}
    for game in games:
        if game.opening:
            family = opening_family(game)
            groups.setdefault((family, game.color), []).append(game)

    results = []
    for (name, color), group in groups.items():
        row = _summary(group)
        low, high = _wilson(row["wins"], row["n"])
        expected = _expectation(group)
        ecos = Counter(game.eco for game in group if game.eco is not None)
        row.update(
            name=name, color=color, eco=ecos.most_common(1)[0][0] if ecos else None,
            expected=expected, delta=row["winRate"] - expected if expected is not None else None,
            low=low, high=high, ecos=sorted(ecos), ids=[game.id for game in group if game.id is not None],
        )
        results.append(row)
    return sorted(results, key=lambda row: (-row["n"], row["name"], row["color"]))


def _clock_patterns(game, moves):
    clocks = game.raw.get("clocks")
    initial = number(mapping(game.raw.get("clock")).get("initial"), 0, 86_400)
    if not isinstance(clocks, list):
        return None, None
    parity = 0 if game.color == "white" else 1
    candidates = (clocks[:len(moves)] if moves else clocks)[parity::2]
    own_clocks = [value / 100 for value in candidates if number(value, 0, 86_400 * 100) is not None]
    if not own_clocks:
        return None, None
    threshold = min(initial * 0.10, 30) if initial is not None and initial > 0 else None
    pressure = min(own_clocks) <= threshold if threshold is not None else None
    return own_clocks[-1], pressure


def _was_worse(game):
    analyses = game.raw.get("analysis")
    if not isinstance(analyses, list):
        return None
    sign = 1 if game.color == "white" else -1
    evaluated = False
    for entry in analyses[7:40]:
        entry = mapping(entry)
        centipawns = number(entry.get("eval"), -100_000, 100_000)
        mate = number(entry.get("mate"), -1000, 1000)
        if centipawns is None and mate is None:
            continue
        evaluated = True
        if mate is not None and mate != 0:
            if mate * sign < 0:
                return True
        elif centipawns is not None and centipawns * sign <= -COMEBACK_CP:
            return True
    return False if evaluated else None


def _playing_patterns(games):
    clock_left = []
    pressures = []
    recoveries = []
    evaluated = 0
    own_openings = []

    for game in games:
        moves_value = game.raw.get("moves")
        moves = moves_value.split() if isinstance(moves_value, str) else []
        own_moves = moves[(0 if game.color == "white" else 1):24:2]
        if len(own_moves) == 12:
            own_openings.append(own_moves)
        seconds_left, pressured = _clock_patterns(game, moves)
        if seconds_left is not None:
            clock_left.append(seconds_left)
        if pressured is not None:
            pressures.append(pressured)
        worse = _was_worse(game)
        if worse is not None:
            evaluated += 1
            if worse:
                recoveries.append(game)

    time = {
        "n": len(clock_left), "pressureN": len(pressures),
        "pressureRate": _rate(sum(pressures), len(pressures)),
        "medianSecondsLeft": median(clock_left) if clock_left else None,
    }
    comeback = _summary(recoveries)
    saved = comeback["wins"] + comeback["draws"]
    low, high = _wilson(saved, comeback["n"])
    comeback.update(evaluated=evaluated, rate=_rate(saved, comeback["n"]), low=low, high=high, thresholdCp=COMEBACK_CP)

    n_opening = len(own_openings)
    active = sum(sum("x" in move or "+" in move or "#" in move for move in row) >= 3 for row in own_openings)
    early_checks = sum(any("+" in move or "#" in move for move in row) for row in own_openings)
    castling = sum(any(move.startswith("O-O") or move.startswith("0-0") for move in row) for row in own_openings)
    active_rate = _rate(active, n_opening)
    castling_rate = _rate(castling, n_opening)
    key = "decision"
    if n_opening < 10:
        key = "notEnough"
    elif active_rate >= 0.6:
        key = "active"
    elif castling_rate >= 0.7:
        key = "castling"

    style = {
        "key": key,
        "metrics": [
            {"key": "forcing", "value": active_rate, "n": n_opening},
            {"key": "check", "value": _rate(early_checks, n_opening), "n": n_opening},
            {"key": "castled", "value": castling_rate, "n": n_opening},
            {"key": "timeTrouble", "value": time["pressureRate"], "n": len(pressures)},
            {"key": "saved", "value": comeback["rate"], "n": comeback["n"]},
        ],
    }
    return style, time, comeback


def analyze(games, username, speed=None):
    """Build one report and its forecast model from raw finished games.

    Without ``speed`` the most frequent time control is analyzed.
    """
    selected = select_games(games, username, speed=speed)
    summary = _summary(selected)
    summary["total"] = summary.pop("n")
    history, rating, change, peak = _rating_history(selected)
    contexts, streak, form, typical_rest = _chronological_features(selected)
    streaks, breaks, sessions = _group_context(selected, contexts)
    style, time, comebacks = _playing_patterns(selected)

    hours = [[] for _ in range(24)]
    opponents = [[], [], []]
    for game in selected:
        if _precise_start(game):
            # Unix timestamps advance in UTC without a timezone conversion.
            hours[(game.start // (60 * MINUTE)) % 24].append(game)
        if _paired_rating(game):
            gap = game.opponent_rating - game.rating
            opponents[0 if gap < -100 else (2 if gap > 100 else 1)].append(game)

    opponent_ratings = [game.opponent_rating for game in selected if game.opponent_rating is not None]
    ratings = [game.rating for game in selected if game.rating is not None]
    default_rating = rating if rating is not None else (ratings[-1] if ratings else 1500)
    defaults = {
        "rating": default_rating, "opponentRating": round(median(opponent_ratings)) if opponent_ratings else default_rating,
        "color": "white", "streak": streak, "session": 1, "rest": typical_rest,
        "form": form if form is not None else 0.5,
    }
    colors = []
    for color in COLORS:
        by_color = _summary([game for game in selected if game.color == color])
        colors.append({"color": color, "n": by_color["n"], "winRate": by_color["winRate"], "score": by_color["score"]})
    recent = [
        {"id": game.id, "date": game.start, "color": game.color, "opponent": game.opponent,
         "opponentRating": game.opponent_rating, "opening": game.opening,
         "result": game.result, "ratingDelta": game.rating_delta}
        for game in reversed(selected[-RECENT_LIMIT:])
    ]
    summary.update(
        rating=rating, ratingChange=change, peak=peak, avgOpponent=_average(opponent_ratings),
        timeoutRate=_rate(sum(game.timed_loss for game in selected), len(selected)),
        field=field_rows(selected), history=history, colors=colors, hours=[_row(group, hour=hour) for hour, group in enumerate(hours)],
        opponents=[_row(group, key=key) for group, key in zip(opponents, ("weaker", "equal", "stronger"))],
        sessions=sessions, recent=recent, style=style, streaks=streaks, breaks=breaks,
        openings=insights.assess_openings(_openings(selected), selected),
        openingsUnknown=sum(not game.opening for game in selected), timeManagement=time, comebacks=comebacks,
        model=fit_model(selected, contexts, defaults),
        speedSummary=insights.speed_summary(select_games(games, username, all_speeds=True)),
        **insights.build(selected, contexts),
    )
    return summary



def benchmark_split(games, username):
    """Expose the exact logistic-regression split for optional research models."""
    selected = select_games(games, username)
    contexts, _, _, _ = _chronological_features(selected)
    return prepare_split(selected, contexts)
