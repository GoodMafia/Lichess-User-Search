"""Lichess Wrapped: a period summary that states exactly what it covers."""

from collections import Counter
from datetime import datetime, timezone

from .dna import _record
from .features import clock_initial, duration_seconds, game_moves, opening_family
from .schema import SPEEDS, AppError, select_games

DAY = 86_400_000
MIN_MONTH_GAMES = 20


def _stamp(ms):
    return datetime.fromtimestamp(ms / 1000, timezone.utc)


def _period_bounds(period):
    """``all``, ``YYYY`` or ``YYYY-MM`` → (start, end) in UTC milliseconds."""
    if period == "all":
        return None, None
    try:
        year, month = (int(period[:4]), int(period[5:7])) if len(period) == 7 else (int(period), None)
        start = datetime(year, month or 1, 1, tzinfo=timezone.utc)
        end = datetime(year + (month in (None, 12)), 1 if month in (None, 12) else month + 1, 1,
                       tzinfo=timezone.utc)
    except (ValueError, TypeError) as error:
        raise AppError("period", "Period must be 'all', YYYY or YYYY-MM.") from error
    return int(start.timestamp() * 1000), int(end.timestamp() * 1000)


def _game_ref(game, **extra):
    return {"id": game.id, "date": game.start, "opponent": game.opponent,
            "opponentRating": game.opponent_rating, "speed": game.speed,
            "color": game.color, "result": game.result, **extra}


def _streaks(games):
    best, run, days_best, days_run, previous = [], [], 0, 0, None
    for game in games:
        run = run + [game] if game.result == "win" else []
        if len(run) > len(best):
            best = run
    for day in sorted({game.start // DAY for game in games}):
        days_run = days_run + 1 if previous == day - 1 else 1
        days_best, previous = max(days_best, days_run), day
    return best, days_best


def _months(games):
    groups = {}
    for game in games:
        groups.setdefault(_stamp(game.start).strftime("%Y-%m"), []).append(game)
    return [{"month": month, **_record(group)} for month, group in sorted(groups.items())]


def _best_month(months):
    for threshold in (MIN_MONTH_GAMES, 5):
        eligible = [m for m in months if m["n"] >= threshold]
        if eligible:
            best = max(eligible, key=lambda m: (m["score"], m["n"]))
            return {**best, "minGames": threshold}
    return None


def wrapped(games, username, period="all", speed=None, requested=None, truncated=False, source_speed=None):
    """Summarize one period.

    ``requested``/``truncated`` describe the download so that a truncated history
    is never presented as complete. ``source_speed`` is the download filter.
    """
    everything = select_games(games, username, speed=speed, all_speeds=True)
    start, end = _period_bounds(period)
    chosen = [g for g in everything if start is None or start <= g.start < end]
    available = sorted({_stamp(g.start).strftime("%Y-%m") for g in everything})

    oldest = min((g.start for g in select_games(games, username, all_speeds=True)), default=None)
    complete = not truncated or (start is not None and oldest is not None and oldest < start)
    coverage = {
        "complete": complete, "truncated": truncated, "oldest": oldest,
        "loaded": len(everything), "limit": requested,
        "speedFilter": speed or (source_speed if source_speed in SPEEDS else None),
    }
    base = {"period": period, "months": available, "coverage": coverage, "n": len(chosen)}
    if not chosen:
        return base

    durations = [(d, g) for g in chosen if (d := duration_seconds(g)) is not None]
    with_moves = [(len(game_moves(g)), g) for g in chosen if game_moves(g)]
    speeds = Counter(g.speed for g in chosen if g.speed)
    controls = Counter(
        f"{int(initial) // 60 if initial >= 60 else round(initial / 60, 2)}+{int(g.raw['clock'].get('increment') or 0)}"
        for g in chosen if (initial := clock_initial(g)) is not None
    )
    openings = {}
    for color in ("white", "black"):
        counts = Counter(n for g in chosen if g.color == color and (n := opening_family(g)))
        openings[color] = [{"name": n, "n": c} for n, c in counts.most_common(3)]
    best_streak, day_streak = _streaks(chosen)
    months = _months(chosen)

    ratings = {}
    for name in SPEEDS:
        rated = [g for g in chosen if g.speed == name and g.rating is not None and g.raw.get("rated") is not False]
        if rated:
            points = [{"date": g.start, "rating": g.rating + (g.rating_delta or 0)} for g in rated]
            ratings[name] = {
                "n": len(rated), "start": rated[0].rating, "end": points[-1]["rating"],
                "change": points[-1]["rating"] - rated[0].rating,
                "peak": max(p["rating"] for p in points),
                "history": points[:: max(1, len(points) // 150)] + ([points[-1]] if len(points) > 150 else []),
            }

    days = Counter(g.start // DAY for g in chosen)
    busiest_day, busiest_count = max(days.items(), key=lambda item: (item[1], item[0]))
    achievements = [
        {"key": "activeDays", "value": len(days)},
        {"key": "dailyStreak", "value": day_streak},
        {"key": "busiestDay", "value": busiest_count, "date": busiest_day * DAY},
    ]
    wins = [g for g in chosen if g.result == "win" and g.opponent_rating is not None]
    if wins:
        top = max(wins, key=lambda g: g.opponent_rating)
        achievements.append({"key": "topWin", "value": top.opponent_rating, "opponent": top.opponent, "id": top.id})
        upsets = [g for g in wins if g.rating is not None and g.opponent_rating > g.rating]
        if upsets:
            upset = max(upsets, key=lambda g: g.opponent_rating - g.rating)
            achievements.append({"key": "upset", "value": upset.opponent_rating - upset.rating,
                                 "opponent": upset.opponent, "id": upset.id})
    mates = [(n, g) for n, g in with_moves if g.result == "win" and g.raw.get("status") == "mate"]
    if mates:
        plies, fastest = min(mates, key=lambda item: item[0])
        achievements.append({"key": "fastestMate", "value": (plies + 1) // 2, "count": len(mates), "id": fastest.id})

    base.update(
        record=_record(chosen),
        colors={c: _record([g for g in chosen if g.color == c]) for c in ("white", "black")},
        time={
            # start-to-last-move times of real-time games that have both timestamps
            "seconds": sum(d for d, _ in durations), "measured": len(durations),
        },
        speeds=[{"speed": s, **_record([g for g in chosen if g.speed == s])} for s, _ in speeds.most_common()],
        favoriteControl={"label": controls.most_common(1)[0][0], "n": controls.most_common(1)[0][1]} if controls else None,
        openings=openings,
        winStreak={"length": len(best_streak), "from": best_streak[0].start if best_streak else None,
                   "to": best_streak[-1].start if best_streak else None},
        monthly=months, bestMonth=_best_month(months), ratings=ratings,
        longestGame=_game_ref(longest[1], moves=(longest[0] + 1) // 2)
        if (longest := max(with_moves, key=lambda item: item[0], default=None)) else None,
        longestDuration=_game_ref(slowest[1], seconds=slowest[0])
        if (slowest := max(durations, key=lambda item: item[0], default=None)) else None,
        achievements=achievements,
        first=chosen[0].start, last=chosen[-1].start,
    )
    return base
