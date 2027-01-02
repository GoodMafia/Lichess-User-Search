"""Matchup Predictor: Elo expected score, a measured draw model and exact series odds.

This is a statistical formula, not a trained model. Every assumption is listed
in docs/MATCHUP_PREDICTOR.md.
"""

from math import sqrt
from statistics import fmean, variance
import time

from .analytics import _wilson
from .schema import mapping, number

MATCH_SPEEDS = ("bullet", "blitz", "rapid", "classical")
FORMATS = (1, 3, 5, 10)
COLOR_CHOICES = ("white", "black", "random")
CLOSE_GAP = 100          # "similar ratings" for measuring how often games are drawn
MIN_CLOSE = 50           # fewer close games than this give no usable draw rate
MIN_PER_COLOR = 100      # per color, before a color effect is even tested
LARGE_GAP = 400
INACTIVE_DAYS = 90
DAY = 86_400_000


def elo_expected(rating_a, rating_b):
    """Expected score of A: win = 1, draw = 0.5, loss = 0."""
    return 1 / (1 + 10 ** ((rating_b - rating_a) / 400))


def _rated(games, speed):
    return [g for g in games if g.speed == speed and g.raw.get("rated") is not False]


def player_rating(perfs, games, speed):
    """The current rating for one time control, or ``rating: None``. Never a default.

    Lichess shows a placeholder 1500 for a time control with no rated games, so
    a profile entry with zero games is not a rating.
    """
    perf = mapping(mapping(perfs).get(speed))
    played = number(perf.get("games"), 0, 1e9)
    rating = number(perf.get("rating"), 1, 5000)
    loaded = [g for g in games if g.speed == speed]
    info = {"rating": None, "source": None, "provisional": False, "profileGames": played,
            "loaded": len(loaded), "lastGame": loaded[-1].start if loaded else None}
    if rating is not None and played != 0:
        return {**info, "rating": round(rating), "source": "profile",
                "provisional": perf.get("prov") is True}
    for game in reversed(_rated(games, speed)):
        if game.rating is not None:
            player = mapping(mapping(game.raw.get("players")).get(game.color))
            return {**info, "rating": round(game.rating + (game.rating_delta or 0)), "source": "games",
                    "provisional": player.get("provisional") is True}
    return info


def _pooled(games_a, games_b, speed):
    """Rated games of both players with both ratings; a shared game counts once."""
    seen, rows = set(), []
    for game in _rated(games_a, speed) + _rated(games_b, speed):
        if game.rating is None or game.opponent_rating is None:
            continue
        if game.id is not None:
            if game.id in seen:
                continue
            seen.add(game.id)
        rows.append(game)
    return rows


def draw_estimate(rows):
    """Share of drawn games between similarly rated opponents, with a 95% interval."""
    close = [g for g in rows if abs(g.rating - g.opponent_rating) <= CLOSE_GAP]
    n = len(close)
    info = {"n": n, "needed": MIN_CLOSE, "rate": None, "low": None, "high": None}
    if n < MIN_CLOSE:
        return info
    draws = sum(g.result == "draw" for g in close)
    low, high = _wilson(draws, n)
    return {**info, "rate": draws / n, "low": low, "high": high}


def color_estimate(rows):
    """Is White's advantage visible in these games?

    ``shift`` is half the difference between the mean "score minus Elo
    expectation" with White and with Black. It is applied only when its 95%
    interval excludes zero; otherwise no correction is made.
    """
    values = {"white": [], "black": []}
    for game in rows:
        points = {"win": 1.0, "draw": 0.5, "loss": 0.0}[game.result]
        values[game.color].append(points - elo_expected(game.rating, game.opponent_rating))
    white, black = values["white"], values["black"]
    info = {"applied": False, "shift": 0.0, "estimate": None, "low": None, "high": None,
            "nWhite": len(white), "nBlack": len(black), "needed": MIN_PER_COLOR}
    if min(len(white), len(black)) < MIN_PER_COLOR:
        return info
    shift = (fmean(white) - fmean(black)) / 2
    error = sqrt(variance(white) / len(white) + variance(black) / len(black)) / 2
    low, high = shift - 1.96 * error, shift + 1.96 * error
    applied = low > 0 or high < 0
    return {**info, "applied": applied, "shift": shift if applied else 0.0,
            "estimate": shift, "low": low, "high": high}


def game_odds(expected, color, shift=0.0, draw_rate=None):
    """One game for player A. ``color`` is +1 (White) or -1 (Black).

    Returns ``(expected score, (win, draw, loss) or None)``. The factor
    ``4E(1-E)`` is 1 for equal players and fades out for very unequal ones, so
    every probability stays between 0 and 1.
    """
    shift = max(-0.25, min(0.25, shift))  # a larger one could push a probability past 0 or 1
    expected = expected + color * shift * 4 * expected * (1 - expected)
    if draw_rate is None:
        return expected, None
    draw = min(draw_rate, 0.5) * 4 * expected * (1 - expected)
    return expected, (expected - draw / 2, draw, 1 - expected - draw / 2)


def series_odds(games):
    """Match result odds for a list of per-game ``(win, draw, loss)`` triples.

    Exact convolution over half-points, assuming independent games. No tiebreak:
    an equal score is a drawn match.
    """
    scores = {0: 1.0}          # half-points of player A -> probability
    for win, draw, loss in games:
        following = {}
        for half, probability in scores.items():
            for add, chance in ((2, win), (1, draw), (0, loss)):
                following[half + add] = following.get(half + add, 0.0) + probability * chance
        scores = following
    n = len(games)
    return {
        "win": sum(p for half, p in scores.items() if half > n),
        "draw": scores.get(n, 0.0),
        "loss": sum(p for half, p in scores.items() if half < n),
    }


def forecast(expected, color, games, shift=0.0, draw_rate=None):
    """A match of ``games`` games. Colors alternate, starting with ``color``.

    ``random`` means a coin toss for the first game, i.e. the average of both
    starting colors.
    """
    starts = {"white": (1,), "black": (-1,), "random": (1, -1)}[color]
    options = []
    for start in starts:
        odds = [game_odds(expected, start if i % 2 == 0 else -start, shift, draw_rate)
                for i in range(games)]
        row = {"expected": sum(e for e, _ in odds)}
        if draw_rate is not None:
            row.update(series_odds([triple for _, triple in odds]))
        options.append(row)
    return {key: fmean(row[key] for row in options) for key in options[0]}


def _speed_report(speed, sides, now, comparable=True):
    players = []
    for username, games, perfs in sides:
        info = player_rating(perfs, games, speed)
        info["inactive"] = bool(info["lastGame"]) and now - info["lastGame"] > INACTIVE_DAYS * DAY
        players.append({"username": username, **info})
    rows = _pooled(sides[0][1], sides[1][1], speed)
    report = {"players": players, "draw": draw_estimate(rows), "color": color_estimate(rows),
              "expected": None, "results": None}
    a, b = (p["rating"] for p in players)
    if a is None or b is None or not comparable:
        return report
    expected = elo_expected(a, b)
    shift, rate = report["color"]["shift"], report["draw"]["rate"]
    report.update(
        expected=expected, gap=a - b, largeGap=abs(a - b) > LARGE_GAP,
        results={color: {str(n): forecast(expected, color, n, shift, rate) for n in FORMATS}
                 for color in COLOR_CHOICES},
    )
    return report


def matchup(games_a, user_a, games_b, user_b, profiles=None, now=None, comparable=True):
    """Forecasts for every time control, color choice and match length."""
    now = time.time() * 1000 if now is None else now
    profiles = mapping(profiles)
    sides = ((user_a, games_a, mapping(profiles.get("a"))), (user_b, games_b, mapping(profiles.get("b"))))
    return {
        "speeds": {speed: _speed_report(speed, sides, now, comparable) for speed in MATCH_SPEEDS},
        "formats": list(FORMATS),
        "closeGap": CLOSE_GAP, "inactiveDays": INACTIVE_DAYS, "largeGap": LARGE_GAP,
    }
