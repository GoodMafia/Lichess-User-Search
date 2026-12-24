# Chess.com, cards, preparation and coach progress

## Chess.com data

Read from the [Published-Data API](https://www.chess.com/news/view/published-data-api): profile, statistics, the list of monthly archives and one month at a time, newest first, at most 60 months back. Only rated games of standard chess are kept. `dist/engine/chesscom.py` converts them to the shape Lichess games have, so no section has a second copy of its logic.

| Item | Chess.com | What the page does |
| --- | --- | --- |
| Time controls | bullet, blitz, rapid, daily | Uses the site's own category; daily is Correspondence. Boundaries differ from Lichess. |
| Rating in a game | value after the game | Change is derived from the previous game in the same control; unknown for the oldest one. |
| Opening | ECO code and a URL name | Family name is matched to the Lichess spelling where possible. |
| Clocks | in PGN comments | Used for clock statistics. |
| Computer analysis | game accuracy only, on some games | Not used; no move is judged. |

Each site has its own cache key (`chesscom:name`). Ratings from different sites are never subtracted or ranked against each other: a comparison across sites has no forecast and no rating gap.

## Cards

`dist/script/identity.js` builds Chess Identity (`poster`, `board`, `sheet`, `bars`) and Identity VS. Cards are 1080×1350 (VS: twice that), drawn on a canvas, with the sample size and period on them. Traits are labelled as style, not strength. The chosen layout is remembered in the browser.

## Opponent Blueprint

`dist/engine/scout.py`. A line to prepare follows the most frequent continuation from the start while at least 5 games and a tenth of that color's games (and at least 35% of those still on the line) go that way, up to 12 half-moves; it needs at least 4. With no such line the page says so. Older against newer openings needs 10 named games of a color in each half. The report downloads as a Markdown file with links to games.

## Coach progress

A plan is saved on the first tick or with **Save plan**, in `localStorage` under `lda-coach-history`, per player and site, at most 20 per player. It keeps the findings and their measures at that moment. Later games (started after the plan was saved) are counted with the same rules and shown beside them; under 10 games is marked as too few. The page does not claim the training caused a difference.

**Export progress** writes `coach-progress.json`; **Import progress** merges it, keeping ticks from both sides. Imported data is rebuilt field by field.

## Tests

| File | Covers |
| --- | --- |
| `tests/test_chesscom.py` | conversion, openings, derived rating change, both sites in one engine, month planner, server cache and errors |
| `tests/test_chesscom_browser.py` | search, links with site and time control, a comparison across sites, errors |
| `tests/test_identity.py` | the fact on the card, every layout in EN and RU, export size and clipping |
| `tests/test_scout.py` | counts, the line to prepare, repertoire shift, the report |
| `tests/test_coach.py` | priorities, the plan, progress on later games, import of saved progress |

Chess.com is faked by `tests/fake_chesscom.py`. No test calls the real sites.

## Check by hand after publishing

1. Search a real Chess.com account on the published page; reload and see that it opens from the cache.
2. Open a copied `?platform=chesscom` link in a private window.
3. Download and copy a Chess Identity card on a phone; send it in Telegram or Discord.
4. In Coach save a plan, export it, import it in another browser.
5. After a few new games, load the player again and check the comparison.
