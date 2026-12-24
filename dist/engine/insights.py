"""Opening weaknesses, post-loss results, sessions, clocks and time-control summary.

Every comparison is made on "points minus rating expectation" (win = 1, draw =
0.5), so the player's and the opponent's rating are already accounted for, and
inside one time control, because a report covers only one. Nothing here is a
trained model, and no difference is read as a cause. Rules:
docs/ANALYTICS_V1_1.md.
"""

from collections import Counter
from math import sqrt
from statistics import NormalDist, fmean, median, stdev

from .features import clock_initial, expected_score, game_moves, opening_family
from .schema import COLORS, POINTS, SPEEDS, mapping, number

MIN_OPENING = 10          # below: no assessment at all
MIN_CONFIRMED = 30        # below: at most a preliminary observation
MIN_GAP = 0.05            # smaller differences in score are not reported
MIN_SD = 0.30             # floor, so that a short one-sided run does not look certain
MIN_BASELINE = 30         # fewer other games: compare with the rating expectation
TOP_OPENINGS = 5
MIN_TILT = 20
TILT_Z = 2.394            # 5 % shared by three post-loss groups (Bonferroni)
MIN_SPEED = 30
MIN_CONTROL = 5
OPENING_MOVES = 10
LATE_MOVE = 31
Z95 = 1.959963984540054


def residual(game):
    expected = expected_score(game)
    return None if expected is None else POINTS[game.result] - expected


def _residuals(games):
    return [value for game in games if (value := residual(game)) is not None]


def _variance(values):
    spread = stdev(values) if len(values) > 1 else 0.0
    return max(spread, MIN_SD) ** 2 / len(values)


def _gap(group, baseline):
    """Mean residual of ``group`` minus that of ``baseline`` and its standard error.

    With a short baseline the group is compared with the rating expectation.
    """
    if len(baseline) >= MIN_BASELINE:
        return fmean(group) - fmean(baseline), sqrt(_variance(group) + _variance(baseline)), "own"
    return fmean(group), sqrt(_variance(group)), "rating"


def _score(games):
    return fmean(POINTS[g.result] for g in games) if games else None


def _mean(values):
    values = list(values)
    return fmean(values) if values else None


# -- openings ---------------------------------------------------------------

def _shares(counts):
    """Tenths of a percent that add up to exactly 1000 (largest remainder)."""
    total = sum(counts)
    raw = [c * 1000 / total for c in counts]
    parts = [int(r) for r in raw]
    order = sorted(range(len(counts)), key=lambda i: (parts[i] - raw[i], i))
    for index in order[:1000 - sum(parts)]:
        parts[index] += 1
    return [p / 1000 for p in parts]


def distribution(games):
    """Top openings and "other" for each color, over games with a known opening."""
    result = {}
    for color in COLORS:
        counts = Counter(name for g in games if g.color == color and (name := opening_family(g)))
        ranked = sorted(counts.items(), key=lambda item: (-item[1], item[0]))
        rows = [{"name": name, "n": n} for name, n in ranked[:TOP_OPENINGS]]
        other = sum(n for _, n in ranked[TOP_OPENINGS:])
        if other:
            rows.append({"name": None, "n": other})
        if rows:
            for row, share in zip(rows, _shares([r["n"] for r in rows])):
                row["share"] = share
        result[color] = {"n": sum(counts.values()), "rows": rows}
    return result


def assess_openings(rows, games):
    """Add score, repertoire share and a cautious verdict to the opening rows."""
    groups, by_color = {}, {color: [] for color in COLORS}
    for game in games:
        family = opening_family(game)
        if family:
            groups.setdefault((family, game.color), []).append(game)
            by_color[game.color].append(game)
    tested = sum(len(group) >= MIN_OPENING for group in groups.values())
    family_z = NormalDist().inv_cdf(1 - 0.025 / max(1, tested))

    for row in rows:
        group = groups.get((row["name"], row["color"]), [])
        total = len(by_color[row["color"]])
        paired = [(g, e) for g in group if (e := expected_score(g)) is not None]
        values = [POINTS[g.result] - e for g, e in paired]
        row.update(
            share=len(group) / total if total else None,
            expectedScore=_mean(e for _, e in paired),
            avgOpponent=_mean(g.opponent_rating for g in group if g.opponent_rating is not None),
            gap=None, gapLow=None, gapHigh=None, baseline=None, verdict="insufficient",
        )
        if len(values) < MIN_OPENING:
            continue
        others = _residuals([g for g in by_color[row["color"]] if opening_family(g) != row["name"]])
        gap, error, baseline = _gap(values, others)
        row.update(gap=gap, gapLow=gap - Z95 * error, gapHigh=gap + Z95 * error, baseline=baseline)
        big = abs(gap) >= MIN_GAP
        side = "weak" if gap < 0 else "strong"
        if len(values) >= MIN_CONFIRMED and big and abs(gap) > family_z * error:
            row["verdict"] = side
        elif big and abs(gap) > Z95 * error:
            row["verdict"] = "maybe" + side.title()
        elif len(values) >= MIN_CONFIRMED:
            row["verdict"] = "typical"
        else:
            row["verdict"] = "unclear"
    return rows


# -- sessions and losses ----------------------------------------------------

def _sessions(games, contexts):
    """Split into sessions; a new one starts after a 30-minute break."""
    sessions = []
    for game, context in zip(games, contexts):
        if not context["hasStartTime"]:
            continue
        if context["session"] == 1 and not (sessions and sessions[-1][-1].start == game.start):
            sessions.append([])
        if not sessions:
            sessions.append([])
        sessions[-1].append(game)
    return sessions


def _finished(game):
    return game.end if game.end is not None else game.start


def after_loss_groups(sessions):
    """Games that started right after 1, 2 and 3+ losses in a row, and all the others."""
    groups = {"l1": [], "l2": [], "l3": []}
    baseline = []
    for session in sessions:
        done = []
        for game in session:
            run = 0
            # Only games that had finished before this one began can count.
            for earlier in reversed(done):
                if _finished(earlier) >= game.start:
                    continue
                if earlier.result != "loss":
                    break
                run += 1
            (groups[f"l{min(run, 3)}"] if run else baseline).append(game)
            done.append(game)
    return groups, baseline


def post_loss(sessions):
    """Results right after 1, 2 and 3+ losses in a row within one session."""
    groups, baseline = after_loss_groups(sessions)

    base = _residuals(baseline)
    rows = []
    for key, group in groups.items():
        values = _residuals(group)
        row = {"key": key, "n": len(group), "score": _score(group), "gap": None, "low": None,
               "high": None, "verdict": "insufficient"}
        if len(values) >= MIN_TILT and len(base) >= MIN_TILT:
            gap = fmean(values) - fmean(base)
            error = sqrt(_variance(values) + _variance(base))
            low, high = gap - TILT_Z * error, gap + TILT_Z * error
            row.update(gap=gap, low=low, high=high,
                       verdict="declined" if gap <= -MIN_GAP and high < 0 else "noClear")
        rows.append(row)
    verdicts = {row["verdict"] for row in rows}
    overall = "declined" if "declined" in verdicts else "noClear" if "noClear" in verdicts else "insufficient"
    return {"rows": rows, "verdict": overall, "baselineN": len(baseline), "baselineScore": _score(baseline),
            "minGames": MIN_TILT}


def session_report(sessions):
    buckets = (("p1", 1, 1), ("p2", 2, 3), ("p4", 4, 6), ("p7", 7, None))
    positions = {key: [] for key, _, _ in buckets}
    lengths, changes, win_run, loss_run = [], [], 0, 0
    best_win = best_loss = 0
    for session in sessions:
        lengths.append(len(session))
        deltas = [g.rating_delta for g in session if g.rating_delta is not None]
        if deltas:
            changes.append(sum(deltas))
        for index, game in enumerate(session, 1):
            for key, low, high in buckets:
                if index >= low and (high is None or index <= high):
                    positions[key].append(game)
            win_run = win_run + 1 if game.result == "win" else 0
            loss_run = loss_run + 1 if game.result == "loss" else 0
            best_win, best_loss = max(best_win, win_run), max(best_loss, loss_run)
    rows = []
    for key, group in positions.items():
        values = _residuals(group)
        rows.append({
            "key": key, "n": len(group), "score": _score(group), "vsExpected": _mean(values),
            "ratingPerGame": _mean(g.rating_delta for g in group if g.rating_delta is not None),
        })
    return {
        "n": len(sessions), "medianGames": median(lengths) if lengths else None,
        "longestGames": max(lengths, default=None), "avgRatingChange": _mean(changes),
        "positiveShare": sum(c > 0 for c in changes) / len(changes) if changes else None,
        "winStreak": best_win, "lossStreak": best_loss, "positions": rows, "breakMinutes": 30,
    }


# -- clocks -----------------------------------------------------------------

def _own_clocks(game):
    """Own remaining seconds after each own move, or an empty list."""
    clocks = game.raw.get("clocks")
    if not isinstance(clocks, list):
        return []
    moves = game_moves(game)
    values = (clocks[:len(moves)] if moves else clocks)[0 if game.color == "white" else 1::2]
    return [v / 100 if number(v, 0, 86_400 * 100) is not None else None for v in values]


def control_label(game):
    initial = clock_initial(game)
    if initial is None:
        return None
    increment = number(mapping(game.raw.get("clock")).get("increment"), 0, 600) or 0
    minutes = int(initial // 60) if initial % 60 == 0 else round(initial / 60, 2)
    return f"{minutes}+{int(increment)}"


def clock_report(games):
    """Clock use from the PGN clock values. Stages are move numbers, not an engine's view."""
    left, share_left = [], []
    stages = {"opening": [], "middle": [], "late": []}
    with_clock = 0
    for game in games:
        own = _own_clocks(game)
        known = [v for v in own if v is not None]
        if not known:
            continue
        with_clock += 1
        left.append(known[-1])
        initial = clock_initial(game)
        if initial:
            share_left.append(min(1.0, known[-1] / initial))
        increment = number(mapping(game.raw.get("clock")).get("increment"), 0, 600)
        if increment is None:
            continue
        # The first move has no earlier value to subtract from.
        for index in range(1, len(own)):
            before, after = own[index - 1], own[index]
            if before is None or after is None:
                continue
            move = index + 1
            stage = "opening" if move <= OPENING_MOVES else "late" if move >= LATE_MOVE else "middle"
            stages[stage].append(max(0.0, before + increment - after))

    controls = {}
    for game in games:
        label = control_label(game)
        if label:
            controls.setdefault(label, []).append(game)
    control_rows = [
        {"key": label, "n": len(group), "score": _score(group), "vsExpected": _mean(_residuals(group)),
         "timeoutShare": sum(g.timed_loss for g in group) / len(group)}
        for label, group in sorted(controls.items(), key=lambda item: (-len(item[1]), item[0]))[:6]
        if len(group) >= MIN_CONTROL
    ]
    total_seconds = sum(map(sum, stages.values()))
    losses = [g for g in games if g.result == "loss"]
    return {
        "n": with_clock, "games": len(games),
        "avgSecondsLeft": _mean(left), "avgShareLeft": _mean(share_left),
        "lossN": len(losses),
        "timeoutLossShare": sum(g.timed_loss for g in losses) / len(losses) if losses else None,
        "stages": [
            {"key": key, "moves": len(values), "secondsPerMove": _mean(values),
             "share": sum(values) / total_seconds if total_seconds else None}
            for key, values in stages.items()
        ],
        "controls": control_rows,
    }


# -- time controls ----------------------------------------------------------

def speed_summary(games):
    """Result against expectation per time control, over every loaded game."""
    rows = []
    for speed in SPEEDS:
        group = [g for g in games if g.speed == speed]
        if not group:
            continue
        values = _residuals(group)
        row = {"speed": speed, "n": len(group), "score": _score(group), "vsExpected": _mean(values),
               "low": None, "high": None}
        if len(values) >= MIN_SPEED:
            error = sqrt(_variance(values))
            row.update(low=row["vsExpected"] - Z95 * error, high=row["vsExpected"] + Z95 * error)
        rows.append(row)
    return rows


def build(games, contexts):
    sessions = _sessions(games, contexts)
    return {
        "openingShares": distribution(games),
        "tilt": post_loss(sessions),
        "sessionStats": session_report(sessions),
        "clock": clock_report(games),
    }
