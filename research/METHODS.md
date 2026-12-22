# Predicting blitz outcomes from recent play

## Data and unit of analysis

One observation is one completed rated standard blitz game for a focal player. The frozen [profile](https://lichess.org/api/user/DrNykterstein) and [game export](https://lichess.org/api/games/user/DrNykterstein?max=1000&rated=true&perfType=blitz&opening=true&clocks=true&evals=true) were retrieved on 21 December 2026. The export was requested as application/x-ndjson using Lichess Data Analyzer as the client identifier. The archived data are games.ndjson.gz (not included in this repository) and a reduced profile.json. All 614 unique games matched the criteria, with 459 wins, 63 draws and 92 losses. The player had White in 305 games and Black in 309.

Each live report uses a single time category. The profile totals cover the whole account. The rating curve is indexed by completed games. Dates mark the actual dates of the displayed points, so the horizontal distance represents games played, not elapsed days. Chronological model features use start time. Observations whose results were still unknown at the train/test boundary are removed from training. For a timed PGN without an end timestamp, prior game start order approximates completion order. Exact breaks cannot be measured in that case.

## Models

The baseline is a three-class softmax model with an intercept, pregame rating difference divided by 400 (clipped to ±3), and a color indicator. The extended model adds four pregame features.

- Signed consecutive wins or losses, capped at five in magnitude. A draw resets the run. A run may span multiple sessions.
- Number of games in the current session including the upcoming game, capped at 25 and log-transformed. A gap of at least 30 minutes starts a new session.
- Log-transformed minutes between the last recorded move and the next start, capped at one day. The training median fills missing values, with 30 minutes as the fallback.
- Average score over up to ten available earlier games, centered and scaled to [−1, 1]. A draw gives half a point.

Both models use L2-regularized slopes with coefficient 0.025. A neutral pseudo-observation per class keeps the intercept finite. Training uses 491 earlier games and evaluation uses 123 later games. The test simulates successive one-game predictions, so an already finished earlier test game can inform the next game's features. Test outcomes never update the coefficients. A deterministic test changes the final outcome and verifies that the weights remain unchanged.

Random Forest and CatBoost use the same expanded features and split, with seed 52. The separate benchmark stores the parameters in benchmark.py. Log loss is the mean negative natural log probability of the observed class. The multiclass Brier score is the mean sum of squared errors across the three classes. Lower values are better.

The interactive model requires at least 60 eligible training games, 15 test games and five wins and losses apiece in training. Below this threshold an explicit rating-based heuristic provides three outcomes. This heuristic also supplies a common descriptive reference across opening and streak groups. It gives White a 25-point adjustment and assumes 7% draws at equal adjusted ratings. These are design choices. The heuristic is distinct from both fitted models and from Lichess's own rating system.

## Descriptive measures

Win rate counts draws as non-wins. The intervals are 95% Wilson intervals for the observed win rate. They do not incorporate uncertainty in the reference model or dependence between games. Opening names are grouped by family and color. A row shows its most frequent ECO code, and a code search matches all codes in that family. An observed gap above expectation does not establish that the opening caused it.

Clock pressure means that the player's clock after a move reached the smaller of 30 seconds and 10% of initial time. A recovery is a win or draw after the player's engine evaluation reached −150 centipawns or worse, or a forced mate against them, during plies 8–40. The example contains 104 recoveries in 149 qualifying games. Only stored evaluations and clocks are used. The site does not run a new engine analysis. Style summaries use directly observed opening moves, checks and castling.

## Limits and follow-up

One highly rated account is a convenience sample. In 524 games the opponent was more than 100 rating points lower. Event format, repeated opponents, changing skill, the choice to keep playing and selective engine analysis can all affect the results. A losing streak cannot diagnose tilt. To generalize, collect more players at several rating levels, compare within players and report uncertainty by session. Hold out entire players to assess generalization beyond the training cohort.

## Chess DNA (descriptive, rule-based)

Chess DNA is not a fitted model. Each metric linearly maps an observed rate from fixed reference bounds to 0–100 (formulas and sample sizes are shown in the interface and defined in `dist/engine/dna.py`). The bounds were chosen by judgment and have not been calibrated on a population of players, so values are not percentiles. The archetype is the highest of five fixed combinations of metrics; a margin under 5 points is reported as a close call. No profile is assigned below 30 games.

- **Expected score** uses the rating-based win/draw/loss prior described above.
- **Consistency** divides the variance of 20-game block residuals (score − expected) by the variance expected by chance if games were independent. It needs five blocks (100 rated games). Blocks are counted back from the newest game, so an incomplete remainder drops the oldest games.
- **Endgame** means at most six queens, rooks, bishops and knights remain.
- Findings cover three conditions (White, Black, games reaching an endgame) with 30 rated games each and a gap of at least 4 points per 100 games. A finding is "confirmed" only if the gap exceeds 2.394 standard errors (5 % shared over the three checks); otherwise it is preliminary. See `docs/CHESS_DNA_METHODOLOGY.md`.

Clustering of playing styles and calibration of these scales are not implemented.
