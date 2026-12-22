# Matchup Predictor

The card inside **Compare** that estimates a match between two players. It is a statistical formula. Nothing is trained and no model was validated on match outcomes. Code: `dist/engine/matchup.py`; tests: `tests/test_matchup.py`.

## Data

| Input | Source |
| --- | --- |
| Rating per time control | `perfs.<speed>.rating` from `GET /api/user/{username}`, as of loading. For imported files: the rating after the last loaded rated game. |
| Draw share and color effect | Loaded rated games of both players in that time control (`GET /api/games/user/{username}`). A game between the two players counts once. All loaded games are used, not only the equal-sized comparison samples. |

A missing rating is never replaced. Lichess shows 1500 for a time control with no rated games; an entry with `games: 0` is treated as missing. Closed accounts and API errors stop the comparison with a message. Provisional ratings, players with fewer than 30 loaded games, no loaded game for over 90 days, and rating gaps over 400 are flagged. The 90-day flag describes the loaded games only.

## Model

### Expected score

```
E(A) = 1 / (1 + 10^((R_B − R_A) / 400))
```

`E` is expected points (win 1, draw 0.5), **not** the probability of winning.

### Draw chance

`d` is the share of draws among rated games whose two ratings differ by at most 100 points. At least **50** such games are required (with 50 games and a 10 % draw share, the 95 % interval is already about ±8 points). It is shown with its Wilson interval and capped at 0.5.

```
D = d · 4E(1−E)        W = E − D/2        L = 1 − E − D/2
```

The factor `4E(1−E)` is **an assumption**: it equals 1 for equal players and goes to 0 as the gap grows, and it keeps `W`, `D`, `L` between 0 and 1. It was not fitted.

Below 50 games, only expected points are shown.

### Color

Elo has no color term, and no fixed White bonus is added. The effect is measured in the loaded games:

```
r = points − E(rating, opponent rating)
h = (mean r as White − mean r as Black) / 2
SE = sqrt(var_W / n_W + var_B / n_B) / 2
```

It is applied only with at least 100 games of each color and when `h ± 1.96·SE` excludes zero; then `E_color = E ± h · 4E(1−E)`. Otherwise there is no correction, the card says so, and the color setting does not change the numbers. The effect is usually a few points per 100 games, so it often stays undetected. Testing first and then applying tends to overstate a detected effect.

### Match of 1, 3, 5 or 10 games

The per-game `(W, D, L)` are combined by exact convolution over half-points. The match is won with more than half of the points and drawn with exactly half; there is no tiebreak. Colors alternate from the chosen first color. **Random** is a coin toss for the first color (the average of both orders).

Assumption: games are independent, with the same ratings throughout. Form, fatigue, preparation and tilt are ignored.

## Worked examples

Draw share `d = 0.08`, no color effect.

| Ratings | `E` | 1 game W / D / L | 3 games | 10 games |
| --- | --- | --- | --- | --- |
| 1500 vs 1500 | 0.500 | 46.0 / 8.0 / 46.0 % | 44.9 / 10.2 / 44.9 % | 42.6 / 14.9 / 42.6 % |
| 1600 vs 1500 | 0.640 | 60.3 / 7.4 / 32.3 % | 66.2 / 8.7 / 25.1 % | 77.7 / 9.6 / 12.6 % |
| 1900 vs 1500 | 0.909 | 89.6 / 2.6 / 7.8 % | 97.2 / 1.1 / 1.7 % | 99.9 / 0.0 / 0.0 % |

With `h = 0.02`, equal players, A as White: `E = 0.52`, `W / D / L = 48 / 8 / 44 %`.

The page rounds to whole percents that add up to 100 and writes `<1%` or `>99%` at the ends.

## Limitations

- Lichess ratings are Glicko-2; the Elo formula ignores rating deviation and volatility.
- The draw share comes from games against many opponents, not from games between these two.
- Ratings of different time controls are never mixed.
- Head-to-head history does not change the forecast.
- Accuracy has not been measured. Do not use the numbers for betting.
- Lichess has no profile pictures, so initials are shown.

## A possible ML extension

1. Collect many rated games with both pre-game ratings, outcomes and time control, split by date.
2. Fit a three-class model (rating difference, rating level, color, deviation, recent form) and compare it with this formula by log loss and calibration on later games.
3. Replace the formula only if the held-out results are better, and publish them. The experiment in `research/` found no gain from recent-form features on its small blitz sample.
