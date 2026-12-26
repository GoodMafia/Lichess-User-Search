"""Chess DNA: a transparent, rule-based profile of one sample of games.

Two groups that are never mixed: *style* (how the games look; higher is not
better) and *performance* (results in this sample). Every 0–100 value is a fixed
linear rescaling with hand-chosen bounds, not a percentile of any population.
Formulas, limits and examples: docs/CHESS_DNA_METHODOLOGY.md.
"""

from collections import Counter
from math import exp, log, sqrt
from statistics import fmean, stdev

from .analytics import _wilson, field_rows
from .features import (expected_score, game_moves, has_endgame_support, move_features, opening_family)
from .forecast import expected_win
from .schema import SPEEDS, mapping, select_games

WINDOWS = (100, 200, 300, 500)
MIN_GAMES = 30
MIN_ENDGAMES = 30
MIN_COLOR = 15            # games of one color
OWN_MOVES = 4             # opening choices: the player's first own moves
MIN_VISITS = 5            # a position must come up this often to show a choice
BLOCK = 20
MIN_BLOCKS = 5
MIN_DIFFERENCE = 0.04     # smaller gaps vs expectation are not worth reporting
Z95 = 1.96
INSIGHT_Z = 2.394         # two-sided 5 % shared by three subjects (Bonferroni)
PRONOUNCED = 55           # below this no style stands out
CLOSE_CALL = 5
TIMEOUT_SHARE = 0.25      # one loss in four or more on the clock is worth mentioning
TRAITS = ("diversity", "longGames", "endgameReach", "aggression")


def scale(value, low, high):
    """Map ``low``..``high`` to 0..100, clipped."""
    return max(0.0, min(100.0, 100 * (value - low) / (high - low)))


def _points(game):
    return {"win": 1.0, "draw": 0.5, "loss": 0.0}[game.result]

def _record(games):
    counts = Counter(game.result for game in games)
    total = len(games)
    paired = [(g, e) for g in games if (e := expected_score(g)) is not None]
    low, high = _wilson(counts["win"], total)
    return {
        "n": total, "wins": counts["win"], "draws": counts["draw"], "losses": counts["loss"],
        "winRate": counts["win"] / total if total else None,
        "score": (counts["win"] + counts["draw"] / 2) / total if total else None,
        "vsExpected": fmean(_points(g) - e for g, e in paired) if paired else None,
        "ratedN": len(paired), "low": low, "high": high,
    }


def _part(key, raw, low, high):
    return {"key": key, "raw": raw, "low": low, "high": high, "score": scale(raw, low, high)}


def _metric(key, group, n, min_n, parts=(), **extra):
    """The value is the mean of its part scores; None below ``min_n``."""
    parts = list(parts) if n >= min_n else []
    value = round(fmean(p["score"] for p in parts), 1) if parts else None
    parts = [{**p, "raw": round(p["raw"], 4), "score": round(p["score"], 1)} for p in parts]
    return {"key": key, "group": group, "value": value, "n": n, "minN": min_n, "parts": parts, **extra}


def _residuals(games):
    """Points minus rating expectation for every game where both ratings are known."""
    return [_points(g) - e for g in games if (e := expected_score(g)) is not None]


def _mean_error(values):
    """Mean and its standard error."""
    return fmean(values), stdev(values) / sqrt(len(values))


def _own_choices(games, side):
    """What the player did in each opening position: {moves so far: Counter of own moves}."""
    positions = {}
    for moves in games:
        for ply in range(side, min(len(moves), OWN_MOVES * 2), 2):
            positions.setdefault(" ".join(moves[:ply]), Counter())[moves[ply].rstrip("+#!?")] += 1
    return positions


def _diversity(games):
    """Effective number of moves the player chooses between in the same opening position.

    Opening names depend on the opponent as much as on the player, so only the
    player's own moves are compared, and only after identical moves before them.
    exp of the entropy averaged over positions, weighted by visits, with the
    Miller–Madow correction. One fixed repertoire gives 1.
    """
    values = []
    for side, color in enumerate(("white", "black")):
        played = [moves for g in games if g.color == color and (moves := game_moves(g))]
        if len(played) < MIN_COLOR:
            continue
        visits = weighted = 0
        for counts in _own_choices(played, side).values():
            seen = sum(counts.values())
            if seen < MIN_VISITS:
                continue
            entropy = -sum(c / seen * log(c / seen) for c in counts.values()) + (len(counts) - 1) / (2 * seen)
            weighted += seen * min(entropy, log(len(counts)))
            visits += seen
        if visits:
            values.append((exp(weighted / visits), len(played)))
    total = sum(n for _, n in values)
    return (sum(v * n for v, n in values) / total if values else None), total


def _style(games, by_game):
    """Metrics that describe how games look. Higher means more of it, not better."""
    features = [f for f in by_game if f]
    n = len(features)
    aggression, sharpness, long_games = [], [], []
    if n >= MIN_GAMES:
        own = max(1, sum(f["ownMoves"] for f in features))
        aggression = [
            _part("forcing", sum(f["ownForcing"] for f in features) / own, 0.15, 0.35),
            _part("checks", sum(f["ownChecks"] for f in features) / own, 0.02, 0.14),
            _part("opposite", sum(f["oppositeCastling"] for f in features) / n, 0.0, 0.2),
        ]
        density = sum(f["allForcing"] for f in features) / max(1, sum(f["allMoves"] for f in features))
        sharpness = [_part("density", density, 0.18, 0.34)]
        # The two game-shape scores are the shares themselves: no hand-chosen bounds.
        long_games = [_part("long", sum(f["fullMoves"] > 40 for f in features) / n, 0, 1)]
    effective, opened = _diversity(games)
    known = [f["endgame"] for f in features if f["endgame"] is not None]
    reach = ([_part("reach", sum(known) / len(known), 0, 1)]
             if len(known) >= MIN_GAMES and has_endgame_support() else [])
    return [
        _metric("aggression", "style", n, MIN_GAMES, aggression),
        _metric("tactical", "style", n, MIN_GAMES, sharpness),
        _metric("diversity", "style", opened, MIN_COLOR,
                [] if effective is None else [_part("effective", effective, 1, 3)]),
        _metric("longGames", "style", n, MIN_GAMES, long_games),
        _metric("endgameReach", "style", len(known), MIN_GAMES, reach,
                note=None if has_endgame_support() else "noChess"),
    ]


def _chi2(df, z):
    """Chi-square quantile (Wilson–Hilferty approximation; z is the normal quantile)."""
    return df * (1 - 2 / (9 * df) + z * sqrt(2 / (9 * df))) ** 3


def _consistency(games):
    """Do 20-game block results swing more than chance alone would explain?

    Returns ``(result or None, rated games used)``. The ratio of observed to
    chance variance is too noisy at these sample sizes to be a 0–100 score.
    """
    rows = [(g, e) for g in games if (e := expected_score(g)) is not None]
    # Complete blocks ending at the newest game; the oldest remainder is left out.
    blocks = [rows[i:i + BLOCK] for i in range(len(rows) % BLOCK, len(rows), BLOCK)]
    if len(blocks) < MIN_BLOCKS:
        return None, len(rows)
    means, chance = [], []
    for block in blocks:
        means.append(fmean(_points(g) - e for g, e in block))
        variance = 0.0
        for game, expected in block:
            win = expected_win(game.rating, game.opponent_rating, game.color)
            draw = max(0.0, 2 * (expected - win))
            variance += win + draw / 4 - expected * expected
        chance.append(variance / BLOCK ** 2)
    center = fmean(means)
    df = len(means) - 1
    observed = sum((m - center) ** 2 for m in means) / df
    ratio = observed / fmean(chance) if fmean(chance) > 0 else 1.0
    return {
        "verdict": "more" if ratio * df > _chi2(df, Z95) else "chance",
        "ratio": round(ratio, 2), "blocks": len(blocks),
        "low": round(ratio * df / _chi2(df, Z95), 2), "high": round(ratio * df / _chi2(df, -Z95), 2),
    }, len(blocks) * BLOCK


def _progression(games):
    """Rating change and least-squares slope, separately for each time control."""
    rows = []
    for speed in SPEEDS:
        rated = [g for g in games if g.speed == speed and g.rating is not None
                 and g.raw.get("rated") is not False]
        if len(rated) < 10:
            continue
        ratings = [g.rating + (g.rating_delta or 0) for g in rated]
        xs = range(len(ratings))
        mean_x, mean_y = fmean(xs), fmean(ratings)
        slope = (sum((x - mean_x) * (y - mean_y) for x, y in zip(xs, ratings))
                 / sum((x - mean_x) ** 2 for x in xs))
        rows.append({"speed": speed, "n": len(rated), "start": rated[0].rating, "end": ratings[-1],
                     "change": ratings[-1] - rated[0].rating, "per100": round(slope * 100, 1) if len(rated) >= MIN_GAMES else None})
    return rows


def _lengths(games, features_by_game):
    buckets = (("le20", 0, 20), ("21to40", 21, 40), ("41to60", 41, 60), ("gt60", 61, 10_000))
    rows = []
    for key, low, high in buckets:
        group = [g for g, f in zip(games, features_by_game) if f and low <= f["fullMoves"] <= high]
        rows.append({"key": key, **_record(group)})
    return rows


def _preferences(games):
    result = {}
    for color in ("white", "black"):
        groups = {}
        for game in games:
            name = opening_family(game)
            if game.color == color and name:
                groups.setdefault(name, []).append(game)
        total = sum(map(len, groups.values()))
        top = sorted(groups.items(), key=lambda item: (-len(item[1]), item[0]))[:3]
        result[color] = [{"name": name, "share": len(group) / total, **_record(group)}
                         for name, group in top]
    return result


def _performance(games, overall, reached, progression):
    """Results in this sample; each value carries its uncertainty where one is defined."""
    total = len(games)
    win_rate = _metric("winRate", "performance", total, MIN_GAMES,
                       [_part("wins", overall["winRate"], 0, 1)])
    if win_rate["value"] is not None:
        win_rate["ci"] = [round(100 * overall["low"], 1), round(100 * overall["high"], 1)]

    residuals = _residuals(reached)
    delta, error = _mean_error(residuals) if len(residuals) >= MIN_ENDGAMES else (None, None)
    endgame = _metric("endgame", "performance", len(residuals), MIN_ENDGAMES,
                      [] if delta is None else [_part("delta", delta, -0.2, 0.2)],
                      note=None if has_endgame_support() else "noChess")
    if delta is not None:
        low, high = delta - Z95 * error, delta + Z95 * error
        endgame["ci"] = [round(scale(low, -0.2, 0.2), 1), round(scale(high, -0.2, 0.2), 1)]
        endgame["verdict"] = "above" if low > 0 else "below" if high < 0 else "chance"

    main = max(progression, key=lambda row: row["n"], default=None)
    change = _metric("progression", "performance", main["n"] if main else 0, MIN_GAMES,
                     [_part("change", main["change"], -200, 200)] if main else [])
    if main:
        change["speed"] = main["speed"]

    result, used = _consistency(games)
    stability = _metric("consistency", "performance", used, BLOCK * MIN_BLOCKS)
    if result:
        stability.update(result)
    return [win_rate, endgame, change, stability]


def _archetype(values):
    """Pick the style whose inputs are highest. Rules only; results never count."""
    a, s = values.get("aggression"), values.get("tactical")
    long_games, reach = values.get("longGames"), values.get("endgameReach")
    diversity = values.get("diversity")
    if a is None or s is None:  # no move lists, so no style to speak of
        return None
    rules = {"tactician": (("aggression", False), ("tactical", False))}
    if long_games is not None:
        rules["strategist"] = (("aggression", True), ("tactical", True), ("longGames", False))
        if reach is not None:
            rules["marathon"] = (("longGames", False), ("endgameReach", False))
    if diversity is not None:
        rules["explorer"] = (("diversity", False),)
    scores = {key: fmean(100 - values[m] if inverted else values[m] for m, inverted in inputs)
              for key, inputs in rules.items()}
    ranked = sorted(scores.items(), key=lambda item: -item[1])
    best_key, best = ranked[0]
    pronounced = best >= PRONOUNCED
    second = ranked[1] if len(ranked) > 1 else None
    return {
        "key": best_key if pronounced else "balanced",
        "runnerUp": (second[0] if second else None) if pronounced else best_key,
        "closeCall": pronounced and second is not None and best - second[1] < CLOSE_CALL,
        "threshold": PRONOUNCED,
        "reasons": [{"metric": m, "value": values[m], "inverted": inverted}
                    for m, inverted in rules[best_key]] if pronounced else [],
        "scores": [{"key": k, "score": round(v, 1)} for k, v in ranked],
    }


def _stability(games, by_game, key):
    """Does the older and the newer half of the sample give the same archetype?"""
    half = len(games) // 2
    if half < MIN_GAMES:
        return None
    keys = []
    for part, rows in ((games[:half], by_game[:half]), (games[half:], by_game[half:])):
        found = _archetype({m["key"]: m["value"] for m in _style(part, rows)})
        if found is None:
            return None
        keys.append(found["key"])
    return {"older": keys[0], "newer": keys[1], "same": keys == [key, key]}


def _insights(colors, reached, timeout_rate, losses):
    """Gaps vs rating expectation for conditions with enough games.

    Each finding has a ``level``. ``confirmed`` (in ``strengths``/``weaknesses``)
    means chance alone is an unlikely explanation; ``preliminary`` (in
    ``observations``) is a noticeable gap whose interval includes zero.
    ``checks`` lists every condition that was tested, noticeable or not. Game
    length is not used: it is a result of how a game went, not a condition.
    """
    strengths, weaknesses, observations, checks = [], [], [], []
    for subject, games in (("white", colors["white"]), ("black", colors["black"]), ("endgame", reached)):
        residuals = _residuals(games)
        if len(residuals) < MIN_GAMES:
            continue
        delta, error = _mean_error(residuals)
        certain = abs(delta) >= MIN_DIFFERENCE and abs(delta) > INSIGHT_Z * error
        item = {"subject": subject, "delta": delta, "n": len(residuals),
                "low": delta - INSIGHT_Z * error, "high": delta + INSIGHT_Z * error,
                "certain": certain}
        checks.append(item)
        if abs(delta) < MIN_DIFFERENCE:
            continue
        item = {**item, "level": "confirmed" if certain else "preliminary"}
        (observations if not certain else strengths if delta > 0 else weaknesses).append(item)
    if losses >= MIN_GAMES and timeout_rate >= TIMEOUT_SHARE:
        observations.append({"subject": "timeLosses", "rate": timeout_rate, "n": losses,
                             "level": "descriptive"})
    return {"strengths": strengths, "weaknesses": weaknesses, "observations": observations,
            "checks": checks, "testable": len(checks)}


def _traits(style):
    """Plain facts about how the games look. They are not strengths or weaknesses."""
    rows = []
    for metric in style:
        if metric["value"] is None or metric["key"] not in TRAITS:
            continue
        part = metric["parts"][0]
        rows.append({"key": metric["key"], "level": "descriptive", "raw": part["raw"],
                     "score": metric["value"], "n": metric["n"]})
    return sorted(rows, key=lambda row: TRAITS.index(row["key"]))


FACT_STREAK, FACT_MATE, FACT_LONG = 5, 20, 80


def _fact(games):
    """One thing that happened in these games, for the profile card: counted, never estimated.

    A long run of wins, else a quick mate, else a very long game; each with the
    game that shows it. None when the sample has no move lists and no run of wins.
    """
    best, run = [], []
    for game in games:
        run = run + [game] if game.result == "win" else []
        if len(run) > len(best):
            best = run
    plies = [(len(game_moves(g)), g) for g in games if game_moves(g)]
    mates = [(n, g) for n, g in plies if g.result == "win" and g.raw.get("status") == "mate" and n >= 3]
    found = []
    if len(best) >= 2:
        found.append(("streak", len(best), best[-1], len(best) >= FACT_STREAK))
    if mates:
        n, game = min(mates, key=lambda item: item[0])
        found.append(("mate", (n + 1) // 2, game, (n + 1) // 2 <= FACT_MATE))
    if plies:
        n, game = max(plies, key=lambda item: item[0])
        found.append(("long", (n + 1) // 2, game, (n + 1) // 2 >= FACT_LONG))
    if not found:
        return None
    key, value, game, _ = next((item for item in found if item[3]), found[-1])
    return {"key": key, "value": value, "id": game.id, "date": game.start}


def chess_dna(games, username, speed=None, window=500):
    """Profile the latest ``window`` games, optionally for one time control."""
    selected = select_games(games, username, speed=speed, limit=window, all_speeds=True)
    total = len(selected)
    if not total:
        return {"n": 0, "enough": False, "minGames": MIN_GAMES}
    by_game = [move_features(g) for g in selected]
    reached = [g for g, f in zip(selected, by_game) if f and f["endgame"]]
    known_endgame = sum(f["endgame"] is not None for f in by_game if f)
    overall = _record(selected)
    progression = _progression(selected)
    style = _style(selected, by_game)
    metrics = style + _performance(selected, overall, reached, progression)
    by_color = {c: [g for g in selected if g.color == c] for c in ("white", "black")}
    losses = overall["losses"]
    enough = total >= MIN_GAMES
    archetype = _archetype({m["key"]: m["value"] for m in style}) if enough else None
    if archetype:
        archetype["stability"] = _stability(selected, by_game, archetype["key"])
    return {
        "n": total, "enough": enough, "minGames": MIN_GAMES,
        "withMoves": sum(f is not None for f in by_game),
        "from": selected[0].start, "to": selected[-1].start,
        "speeds": dict(Counter(g.speed for g in selected if g.speed)),
        "provisional": sum(bool(mapping(mapping(g.raw.get("players")).get(g.color)).get("provisional"))
                           for g in selected),
        "archetype": archetype, "metrics": metrics, "record": overall, "field": field_rows(selected),
        "colors": {c: _record(rows) for c, rows in by_color.items()},
        "lengths": _lengths(selected, by_game), "openings": _preferences(selected),
        "progression": progression, "traits": _traits(style), "fact": _fact(selected),
        "endgames": {**_record(reached), "reached": len(reached), "known": known_endgame},
        **_insights(by_color, reached,
                    sum(g.timed_loss for g in selected) / losses if losses else 0, losses),
    }


# -- evolution ---------------------------------------------------------------

RECENT_BLOCK = 100        # latest games against the same number before them
JACKKNIFE = 10            # blocks left out in turn to estimate the usual swing
MIN_CHANGE = 5            # points on the 0–100 scale; less is not worth naming
EVOLUTION_CAP = 2000      # halves of the latest games; replaying 5000 takes too long in a browser


def _values(games, by_game):
    return {m["key"]: m["value"] for m in _style(games, by_game)}


def _swing(games, by_game):
    """Standard error of each style value: leave one block of games out at a time."""
    n = len(games)
    runs = []
    for block in range(JACKKNIFE):
        keep = [i for i in range(n) if i * JACKKNIFE // n != block]
        runs.append(_values([games[i] for i in keep], [by_game[i] for i in keep]))
    errors = {}
    for key in runs[0]:
        values = [run[key] for run in runs if run[key] is not None]
        if len(values) == JACKKNIFE:
            mean = fmean(values)
            errors[key] = sqrt((JACKKNIFE - 1) / JACKKNIFE * sum((v - mean) ** 2 for v in values))
    return errors


def _period(games, by_game):
    values = _values(games, by_game)
    found = _archetype(values) if len(games) >= MIN_GAMES else None
    return {"n": len(games), "from": games[0].start, "to": games[-1].start,
            "speeds": dict(Counter(g.speed for g in games if g.speed)),
            "archetype": found["key"] if found else None}, values, _swing(games, by_game)


def _compare_periods(older, newer):
    first, before, first_error = _period(*older)
    second, after, second_error = _period(*newer)
    traits = []
    for key, a in before.items():
        b = after[key]
        known = a is not None and b is not None and key in first_error and key in second_error
        delta = round(b - a, 1) if a is not None and b is not None else None
        clear = bool(known and abs(delta) >= MIN_CHANGE
                     and abs(delta) > Z95 * sqrt(first_error[key] ** 2 + second_error[key] ** 2))
        traits.append({"key": key, "before": a, "after": b, "delta": delta, "clear": clear})
    return {"older": first, "newer": second, "traits": traits}


def dna_evolution(games, username, speed=None):
    """How the five style values differ between two periods. Style only, never results."""
    selected = select_games(games, username, speed=speed, all_speeds=True)
    loaded = len(selected)
    selected = selected[-EVOLUTION_CAP:]
    total = len(selected)
    by_game = [move_features(g) for g in selected]

    def part(start, end):
        return selected[start:end], by_game[start:end]

    half = total // 2
    return {
        "n": total, "loaded": loaded,
        "recent": _compare_periods(part(total - 2 * RECENT_BLOCK, total - RECENT_BLOCK),
                                   part(total - RECENT_BLOCK, total))
        if total >= 2 * RECENT_BLOCK else {"need": 2 * RECENT_BLOCK},
        "halves": _compare_periods(part(0, half), part(total - half, total))
        if half >= MIN_GAMES else {"need": 2 * MIN_GAMES},
    }
