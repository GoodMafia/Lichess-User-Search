# Chess DNA methodology

Chess DNA is a **rule-based, heuristic** description of one sample of games. It uses no chess engine and no machine learning. Code: `dist/engine/dna.py`, per-game features: `dist/engine/features.py`.

## Data and sample

- Source: the Lichess game export (moves, players, ratings, result, status, opening name, speed) or an imported PGN/NDJSON file. Only rated standard games are analyzed.
- Sample: the latest 100 / 200 / 300 / 500 / 5000 games, optionally one time control.
- The 0–100 values are linear rescalings, clipped: `score = clip(100 × (raw − low) / (high − low))`.
- **They are not percentiles** of Lichess players and are not calibrated on a player population. The bounds were chosen by hand.
- A metric below its minimum sample has no value.

Two groups are kept apart. **Playing style** says how much of a trait the games show; more is not better. **Performance** describes results in this sample. The overall archetype uses style only.

## Rating expectation

With ratings `r`, `ro`, color `c` (+1 White, −1 Black):

```
d = clip((r − ro) / 400, −3, 3)
s = ln(10) × (d + c × 25/400) / 2
w = 2 × 0.07 / (1 − 0.07)
(win, draw, loss) = softmax(s, ln w, −s)
```

The expected score `E` is the win probability plus half of what remains, using both players' win probabilities. A **residual** is `points − E` (win 1, draw 0.5, loss 0).

Examples: 1500 vs 1500 with White gives `E = 0.533`; 1500 vs 1600 with Black gives `E = 0.339`.

This is an Elo-style model, not Glicko-2: it ignores rating deviation, so provisional ratings and large rating gaps are less reliable.

## Playing style

| Metric | Raw features | Bounds (0 → 100) | Minimum | Time control | Opponent strength |
| --- | --- | --- | --- | --- | --- |
| Aggression | own captures or checks ÷ own moves; own checks ÷ own moves; share of games with opposite-side castling | 0.15–0.35; 0.02–0.14; 0–0.20; then averaged | 30 games with moves | affects it; not adjusted | affects it; not adjusted |
| Sharpness | captures or checks ÷ plies, both sides | 0.18–0.34 | 30 games with moves | same | same |
| Opening Diversity | effective number of own moves in the same opening position | 1–3 | 15 games of one color | repertoires differ by control | they decide which positions come up, not the value itself |
| Long Games | share of games longer than 40 moves | 0–1 (score = share) | 30 games with moves | strong effect | affects it |
| Endgame Reach | share of games where a capture leaves ≤ 6 queens, rooks, bishops and knights | 0–1 (score = share) | 30 games with moves | strong effect | affects it |

Only the first 60 plies count for Aggression and Sharpness.

**Opening Diversity.** Opening names depend on both players, so they are not used: someone who always plays 1.e4 meets the Sicilian, the French, the Caro-Kann and many more. Only the player's own first four moves are looked at, and two moves are compared only if all moves before them were the same. For each color with at least 15 games, over positions `p` reached `n_p ≥ 5` times, with own move `i` played with share `q_i` and `k` different moves:

```
H_p = min(−Σ q_i ln q_i + (k − 1) / (2 n_p), ln k)     (Miller–Madow correction)
effective = exp( Σ n_p H_p / Σ n_p )
```

The two colors are averaged, weighted by games. A fixed repertoire gives 1 (score 0). Another move order counts as another position. The upper bound 3 was chosen after looking at 819 accounts with 100+ games in January 2015: the median was 1.46 and 95 % were below 3.11.

**Limits.** Aggression counts recaptures, and checks enter it twice (in both move rates). Aggression and Sharpness overlap and are not independent evidence. Neither measures tactical accuracy.

### Examples

- Aggression: rates 0.25, 0.06 and 0.05 give scores 50, 33.3 and 25, so the value is **36.1**.
- Sharpness: 25 % capturing or checking plies gives `(0.25 − 0.18) / 0.16 =` **43.8**.
- Diversity: 1.e4 in 18 games and 1.d4 in 2, with nothing else repeated: `H = 0.325 + 1/40 = 0.350`, `exp(H) = 1.42`, value **21.0**.
- Long Games: 175 of 500 games longer than 40 moves gives **35**.

## Performance

| Metric | Formula | Uncertainty | Minimum | Opponent strength |
| --- | --- | --- | --- | --- |
| Win Rate | wins ÷ games, ×100 | 95 % Wilson interval | 30 games | not adjusted |
| Endgame Results | mean residual in games reaching an endgame, −0.2…+0.2 → 0…100 | mean ± 1.96 SE | 30 rated endgame games | adjusted through `E` |
| Rating Momentum | last − first rating in the most played time control, −200…+200 → 0…100 | none defined | 30 games of that control | reflected in rating updates |
| Consistency | verdict, no score (below) | 95 % interval of the ratio | 100 rated games | adjusted through `E` |

All four depend on the time controls in the sample. Endgame Results is **not** a measure of endgame technique: the advantage may have been won earlier, and games decided before an endgame are excluded.

**Consistency.** Rated games are cut into blocks of 20, counted back from the newest game. With `m` blocks:

```
observed = sample variance of block mean residuals   (m − 1 degrees of freedom)
chance   = mean variance of a block mean if games were independent
ratio    = observed / chance
verdict  = "swings more than chance" if ratio × (m − 1) exceeds the 97.5 % chi-square quantile (the 95 % interval lies above 1),
           otherwise "within chance"
```

Chi-square quantiles use the Wilson–Hilferty approximation. "Within chance" does not prove consistency: with 5 blocks, pure chance alone gives ratios from about 0.1 to 2.8.

### Examples

- Win Rate: 50 wins in 100 games: **50**, interval 40–60.
- Endgame results: mean residual +0.05, SD 0.45, 100 games: SE 0.045, value **62.5**, interval 40–85. The interval includes 50, so it is reported as not distinguishable from expectation.
- Rating Momentum: +13 points gives `(13 + 200) / 400 =` **53**.
- Stability: ratio 0.70 with 25 blocks: `0.70 × 24 = 16.8 < 36.4`, **within chance**.

## Playing characteristics and areas to explore

Three conditions are checked: White, Black, and games reaching an endgame (30 rated games each). For each, `delta` = mean residual and `SE` = its standard error. Every finding has one of three levels.

| Level | Rule | Shown as |
| --- | --- | --- |
| Confirmed | `|delta| ≥ 0.04` and `|delta| > 2.394 × SE` (two-sided 5 % shared over three checks) | a finding with its interval and `n` |
| Preliminary | `|delta| ≥ 0.04`, interval includes zero | a hypothesis, never as proven |
| Description | a fact about the games, not compared with an expectation | forcing moves, opening variety, long games, reaching endgames; losses on time |

- **Playing Characteristics** holds results above expectation and the descriptions. A description is not a strength.
- **Areas to Explore** holds only results below expectation and, if 25 % or more of 30+ losses were on time, that share. If nothing qualifies, the card says so and lists what was checked. Nothing is added to fill it.
- 0.04 (4 points per 100 games) is a chosen minimum size worth mentioning; 25 % (one loss in four) is a chosen level for mentioning clock losses. Neither was derived from data.

Game length is **not** tested against results: it is a result of how a game went. The overlap between color and endgame samples means the checks are not independent. Games within a sample are also not fully independent. A gap says nothing about its cause.

Example: White, 100 games, `delta = +0.12`, `SE = 0.045`: `0.12 > 0.108`, confirmed; interval +1.2 to +22.8 points per 100 games.

## Archetypes

| Archetype | Score |
| --- | --- |
| The Tactical Hunter | mean(Aggression, Sharpness) |
| The Quiet Strategist | mean(100 − Aggression, 100 − Sharpness, Long Games) |
| The Long-Game Player | mean(Long Games, Endgame Reach) |
| The Opening Explorer | Opening Diversity |

1. The highest score wins. If it is below **55**, the result is **No Dominant Style**.
2. If the second score is within 5 points, a close call is shown.
3. Stability: the older and newer halves (30+ games each) are classified separately; the page says whether both agree with the full sample. Smaller samples are marked as unchecked.
4. Without move lists, or below 30 games, there is no archetype. Results never affect it.

Scores built from one value can reach extremes more easily than averages of three, and the underlying bounds are uncalibrated. The label is a summary of these rules, not a classification learned from data.

Example: Aggression 66, Sharpness 76, Long Games 35, Endgame Reach 45, Diversity 40 give 71, 31, 40 and 40: **The Tactical Hunter**.

## Comparing players

Style values describe games against each player's own opposition, time controls and level. A higher value for one player does not mean stronger play: a lower-rated account can easily show more captures, checks or endgame games than a world-class one.

## Changes from the earlier V1 formulas

| Change | Reason |
| --- | --- |
| Tactical Tendency → Sharpness; mate share and short-game share removed | They follow resignation habits and mistakes, so they reflected level more than style |
| Consistency score → verdict with interval | The 0–100 value was mostly noise and often showed 100 by chance |
| Endgame Performance renamed; minimum 20 → 30; interval added | It measures results, not technique, and is very uncertain in small samples |
| Long Games and Endgame Reach shown as metrics; score = share | They drive archetypes; the old bounds saturated easily |
| Diversity: Miller–Madow correction | The plain estimate depends on sample size |
| Diversity (2.0.1): own moves in the same position instead of opening names | Names follow the opponent, so a one-opening player could score 100 |
| Rating Change: minimum 10 → 30 | Too noisy in very short samples |
| Archetypes use style only; "Consistent Grinder" removed; "No Dominant Style" added | Style and results are separated; no forced label |
| Insights: significance rule; game-length groups removed | Random differences were listed as strengths |

## Display

Names on screen: Aggression, Sharpness, Opening Diversity, Long Games, Endgame Reach; Win Rate, Endgame Results, Rating Momentum (rating change over the sample), Consistency (the stability verdict). Numeric metrics show `value/100` with a bar; the bar is the score itself, not a percentile. Missing data is shown as n/a with an empty bar, never as 0. The redesign changed no formula. The page shows the same calculation with the player's own numbers under “How it is calculated”; `tests/test_refinement.py` repeats it on a board without the engine.
