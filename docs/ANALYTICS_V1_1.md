# Analytics added in v1.1.0

Code: `dist/engine/insights.py`. All of it is descriptive statistics, not machine learning.

## Common rules

- Each game scores win = 1, draw = 0.5, loss = 0.
- **Expectation** comes from both ratings, with +25 for White and a 7% draw prior (the same formula as the forecast baseline). The **residual** is score minus expectation. Games without both ratings are left out of residuals.
- A report covers one time control.
- The spread used for intervals is never taken below 0.30, so a short one-sided run does not look certain.

## Opening weakness detector

Openings are grouped by family and color. The gap is the mean residual of the opening minus the mean residual of the player's other games with that color. With fewer than 30 other games it is compared with the rating expectation instead.

| Games | Condition | Verdict |
| --- | --- | --- |
| under 10 | — | Not enough games |
| 30 or more | gap ≥ 5 points and beyond a Bonferroni-corrected 95% bound | Below expectation / Consistently strong |
| 10 or more | gap ≥ 5 points and beyond the plain 95% bound | Preliminary observation |
| 30 or more | otherwise | Close to usual |
| 10–29 | otherwise | No clear difference yet |

The correction counts every opening and color with at least 10 games.

## After losses

A new session starts after 30 minutes without a game. For games following 1, 2 or 3+ losses in a row in the same session, the mean residual is compared with all other games. "Results dropped" needs 20 games in the group, a gap of at least 5 points and an interval (z = 2.394, three groups) entirely below zero.

## Sessions

Sessions, games per session, rating change, longest streaks, and results by position (1st, 2nd–3rd, 4th–6th, 7th+). Position rows are not a controlled comparison: the player decides when to stop.

## Clocks

Lichess gives remaining time after each move. Time on a move = previous reading + increment − current reading, not below zero; the first move is skipped. Stages are move numbers: 1–10, 11–30, 31+. Without clock data the card says "Data unavailable".

## Most challenging time control

Mean residual per time control over all loaded games, for controls with 30 rated games. It is called below expectation only when the 95% interval is below zero.

## Limitations

- A pattern is not a cause. Nothing here describes the player's feelings or judges a move.
- Ratings move over time and games within a session are not independent, so intervals are approximate.
- Several different analyses are shown at once; some preliminary observations will be chance.
- The thresholds are chosen by hand and were checked only on synthetic games.
