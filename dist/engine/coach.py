"""Up to three training priorities and a seven-day plan, from findings only.

Nothing here judges a move or predicts a rating. A priority exists only when one
of the rules used elsewhere in the report already found something: an opening
branch or family, results after losses or late in a session, losses on time,
one color, or games that reached an endgame. Every priority carries the numbers
it rests on and, where there are any, games to open.

For a saved plan the same measures are counted again on the games played since,
so the two can be put side by side. That comparison shows a difference, not its
cause.
"""

from math import sqrt
from statistics import fmean

from . import insights
from .analytics import _chronological_features, _openings, _rating_history
from .dna import _insights
from .features import game_moves, move_features, opening_family
from .schema import select_games
from .tree import opening_tree

MIN_GAMES = 30
RECENT = 500              # color and endgame use the DNA section's default window
LATE_GAME = 7             # position in a session
MIN_TIMEOUT_LOSSES = 30
TIMEOUT_SHARE = 0.25
MAX_PRIORITIES = 3
MAX_OPENING_PRIORITIES = 2
DAYS = 7
OPENING_KINDS = ("leak", "opening", "color")
RANK = {"clear": 0, "fact": 1, "possible": 2}
QUICK_PLIES = 10          # shorter games say little about a loss
ROUTINE_WINDOW = 100      # game-specific tasks come from the latest games
TOP_OPENINGS = 3
MAX_WATCH = 20
# Days that no finding and no particular game can fill. Each appears once at most.
GENERIC = ("play", "guess", "explorer", "puzzles")


def _latest(games, limit=3):
    return [g.id for g in reversed(games) if g.id][:limit]


def _finding(kind, subject, level, impact, ids, **data):
    return {"kind": kind, "key": f"{kind}:{subject}", "level": level,
            "impact": round(impact, 4), "ids": ids, **data}


def _leaks(tree, total):
    for leak in tree["leaks"]:
        yield _finding(
            "leak", f"{leak['color']}:{' '.join(leak['moves'])}", leak["level"],
            -leak["drop"] * leak["n"] / total, leak["lossIds"] or leak["ids"],
            color=leak["color"], moves=leak["moves"], name=leak["name"],
            n=leak["n"], score=leak["s"], drop=leak["drop"])


def _weak_openings(games, total, covered):
    for row in insights.assess_openings(_openings(games), games):
        if row["verdict"] not in ("weak", "maybeWeak") or (row["name"], row["color"]) in covered:
            continue
        lost = [g for g in games if g.color == row["color"] and g.result == "loss"
                and opening_family(g) == row["name"]]
        yield _finding(
            "opening", f"{row['color']}:{row['name']}", "clear" if row["verdict"] == "weak" else "possible",
            -row["gap"] * row["n"] / total, _latest(lost),
            color=row["color"], name=row["name"], n=row["n"], score=row["score"], drop=row["gap"])


def _after_losses(sessions, total):
    report = insights.post_loss(sessions)
    declined = [row for row in report["rows"] if row["verdict"] == "declined"]
    if not declined:
        return
    worst = min(declined, key=lambda row: row["gap"])
    again = [game for session in sessions for before, game in zip(session, session[1:])
             if before.result == "loss" and game.result == "loss"]
    yield _finding(
        "tilt", "loss", "clear", -worst["gap"] * worst["n"] / total, _latest(again),
        after=worst["key"], n=worst["n"], score=worst["score"], drop=worst["gap"],
        baseline=report["baselineScore"])


def _late_games(sessions, total):
    early, late = [], []
    for session in sessions:
        early += session[:LATE_GAME - 1]
        late += session[LATE_GAME - 1:]
    first, second = insights._residuals(early), insights._residuals(late)
    if len(first) < MIN_GAMES or len(second) < MIN_GAMES:
        return
    gap = fmean(second) - fmean(first)
    error = sqrt(insights._variance(first) + insights._variance(second))
    if gap > -insights.MIN_GAP or gap > -insights.Z95 * error:
        return
    yield _finding(
        "sessions", "long", "clear" if gap < -2.576 * error else "possible", -gap * len(late) / total,
        _latest([g for g in late if g.result == "loss"]),
        position=LATE_GAME, n=len(late), score=insights._score(late), drop=gap,
        baseline=insights._score(early))


def _timeouts(games, total):
    losses = [g for g in games if g.result == "loss"]
    timed = [g for g in losses if g.timed_loss]
    if len(losses) < MIN_TIMEOUT_LOSSES or len(timed) < TIMEOUT_SHARE * len(losses):
        return
    share = len(timed) / len(losses)
    yield _finding("timeouts", "clock", "fact", (share - 0.15) * len(losses) / total, _latest(timed),
                   share=share, count=len(timed), n=len(losses))


def _colors_and_endgames(games, total, leaking):
    recent = games[-RECENT:]
    reached = [g for g in recent if (f := move_features(g)) and f["endgame"]]
    by_color = {c: [g for g in recent if g.color == c] for c in ("white", "black")}
    found = _insights(by_color, reached, 0, 0)
    for row in found["weaknesses"] + found["observations"]:
        subject = row["subject"]
        if row.get("delta", 0) >= 0 or subject in leaking:
            continue
        group = reached if subject == "endgame" else by_color[subject]
        yield _finding(
            "endgame" if subject == "endgame" else "color", subject,
            "clear" if row["level"] == "confirmed" else "possible",
            -row["delta"] * row["n"] / max(total, 1), _latest([g for g in group if g.result == "loss"]),
            color=None if subject == "endgame" else subject, n=row["n"], drop=row["delta"],
            sample=len(recent))


def _choose(findings):
    chosen, openings = [], 0
    for item in sorted(findings, key=lambda x: (RANK[x["level"]], -x["impact"], x["key"])):
        if item["kind"] in OPENING_KINDS:
            if openings == MAX_OPENING_PRIORITIES:
                continue
            openings += 1
        chosen.append(item)
        if len(chosen) == MAX_PRIORITIES:
            break
    return chosen


def _routine(games):
    """Tasks tied to particular games, for days without a finding of their own."""
    tasks = []
    recent = games[-ROUTINE_WINDOW:]
    lost = _latest([g for g in games if g.result == "loss"])
    if lost:
        tasks.append({"type": "losses", "key": "losses:" + lost[0], "ids": lost})
    for color in ("white", "black"):
        groups = {}
        for game in games:
            if game.color == color and (name := opening_family(game)):
                groups.setdefault(name, []).append(game)
        if groups:
            name, rows = max(groups.items(), key=lambda item: (len(item[1]), item[0]))
            tasks.append({"type": "repertoire", "key": f"repertoire:{color}:{name}", "color": color,
                          "name": name, "n": len(rows), "ids": _latest(rows)})
    upsets = [g for g in games if g.result == "win" and g.id and g.rating is not None
              and g.opponent_rating is not None and g.opponent_rating > g.rating]
    if upsets:
        best = max(upsets, key=lambda g: (g.opponent_rating - g.rating, g.start))
        tasks.append({"type": "upset", "key": "upset:" + best.id, "ids": [best.id],
                      "rating": best.opponent_rating})

    def one(type_, game, **data):
        tasks.append({"type": type_, "key": f"{type_}:{game.id}", "ids": [game.id], **data})

    lengths = {g.id: len(game_moves(g)) for g in recent if g.id}
    quick = [g for g in recent if g.result == "loss" and lengths.get(g.id, 0) >= QUICK_PLIES]
    if quick:
        game = min(quick, key=lambda g: (lengths[g.id], -g.start))
        one("quick", game, fullMoves=(lengths[game.id] + 1) // 2)
    timed = [g for g in recent if g.result == "loss" and g.timed_loss and g.id]
    if timed:
        one("timeout", timed[-1])
    long = [g for g in recent if lengths.get(g.id, 0) >= QUICK_PLIES]
    if long:
        game = max(long, key=lambda g: (lengths[g.id], g.start))
        one("long", game, fullMoves=(lengths[game.id] + 1) // 2)
    for type_, result in (("draw", "draw"), ("win", "win")):
        found = [g for g in recent if g.result == result and g.id]
        if found:
            one(type_, found[-1])
    return tasks


def _plan(priorities, routine, games):
    if not games:
        return []
    tasks = []
    for index, item in enumerate(priorities):
        for type_ in ("review", "practice"):
            tasks.append({"type": type_, "key": f"{type_}:{item['key']}", "ref": index,
                          "ids": item["ids"] if type_ == "review" else []})
    tasks = tasks[:DAYS - 1]
    tasks += routine[:DAYS - 1 - len(tasks)]
    tasks += [{"type": type_, "key": f"{type_}:{games[-1].id}", "ids": []}
              for type_ in GENERIC[:DAYS - 1 - len(tasks)]]
    tasks.append({"type": "check", "key": "check:" + str(games[-1].id), "ids": []})
    return [{"day": day, **task} for day, task in enumerate(tasks, 1)]


def _watched(item):
    """One saved measure to count again, or None if it is not a shape written here."""
    if not isinstance(item, dict):
        return None
    kind, color, moves = item.get("kind"), item.get("color"), item.get("moves")
    if kind == "leak":
        ok = color in ("white", "black") and isinstance(moves, list) and all(isinstance(m, str) for m in moves)
    elif kind == "opening":
        ok = color in ("white", "black") and isinstance(item.get("name"), str)
    elif kind == "color":
        ok = color in ("white", "black")
    elif kind == "tilt":
        ok = item.get("after") in ("l1", "l2", "l3")
    else:
        ok = kind in ("sessions", "timeouts", "endgame")
    return item if ok else None


def _measures(games, items):
    """How each finding's own group of games did in ``games``."""
    if not items:
        return []
    contexts, _, _, _ = _chronological_features(games)
    sessions = insights._sessions(games, contexts)

    def rows(item):
        kind = item["kind"]
        if kind == "leak":
            moves = item["moves"]
            return [g for g in games if g.color == item["color"]
                    and [m.rstrip("!?") for m in game_moves(g)[:len(moves)]] == moves]
        if kind == "opening":
            return [g for g in games if g.color == item["color"] and opening_family(g) == item["name"]]
        if kind == "color":
            return [g for g in games if g.color == item["color"]]
        if kind == "endgame":
            return [g for g in games if (f := move_features(g)) and f["endgame"]]
        if kind == "tilt":
            return insights.after_loss_groups(sessions)[0][item["after"]]
        return [g for session in sessions for g in session[LATE_GAME - 1:]]

    out = []
    for item in items:
        if item is None:
            out.append(None)
        elif item["kind"] == "timeouts":
            losses = [g for g in games if g.result == "loss"]
            out.append({"n": len(losses),
                        "share": sum(g.timed_loss for g in losses) / len(losses) if losses else None})
        else:
            found = rows(item)
            out.append({"n": len(found), "score": insights._score(found)})
    return out


def _top_openings(games):
    out = []
    for color in ("white", "black"):
        groups = {}
        for game in games:
            if game.color == color and (name := opening_family(game)):
                groups.setdefault(name, []).append(game)
        for name, rows in sorted(groups.items(), key=lambda item: (-len(item[1]), item[0]))[:TOP_OPENINGS]:
            out.append({"kind": "opening", "color": color, "name": name, "n": len(rows),
                        "score": insights._score(rows)})
    return out


def coach(games, username, speed=None, since=None, watch=None):
    """Priorities for one time control (the most played one by default).

    With ``since`` (a saved plan's time, ms) the result also carries ``progress``:
    the games that started later, and the ``watch`` measures counted on them.
    """
    selected = select_games(games, username, speed=speed)
    total = len(selected)
    if not total:
        return {"n": 0, "minGames": MIN_GAMES, "priorities": [], "plan": [], "speed": speed}
    speed = speed or selected[-1].speed
    findings = []
    if total >= MIN_GAMES:
        contexts, _, _, _ = _chronological_features(selected)
        sessions = insights._sessions(selected, contexts)
        tree = opening_tree(games, username, speed)
        findings += _leaks(tree, total)
        covered = {(leak["name"].split(":")[0].split(",")[0].strip(), leak["color"])
                   for leak in tree["leaks"] if leak["name"]}
        findings += _weak_openings(selected, total, covered)
        findings += _after_losses(sessions, total)
        findings += _late_games(sessions, total)
        findings += _timeouts(selected, total)
        findings += _colors_and_endgames(selected, total, {leak["color"] for leak in tree["leaks"]})
    priorities = _choose(findings)
    for item, measure in zip(priorities, _measures(selected, priorities)):
        item["measure"] = measure
    _, rating, change, _ = _rating_history(selected)
    progress = None
    if since is not None:
        after = [g for g in selected if g.start > since]
        items = [_watched(item) for item in (watch or [])[:MAX_WATCH]]
        progress = {"n": len(after), "score": insights._score(after),
                    "rating": _rating_history(after)[1], "measures": _measures(after, items)}
    return {
        "score": insights._score(selected), "openings": _top_openings(selected), "progress": progress,
        "n": total, "minGames": MIN_GAMES, "speed": speed,
        "from": selected[0].start, "to": selected[-1].start,
        "rating": rating, "ratingChange": change,
        "priorities": priorities, "others": len(findings) - len(priorities),
        "plan": _plan(priorities, _routine(selected), selected),
    }
