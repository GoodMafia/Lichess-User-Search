# ChessPixels

Turns a player's rated Lichess or Chess.com games into readable statistics: openings, results after losses, clock use and playing style.

**[Live demo](https://chesspixels.com)** · [Chess Lab](https://lab.chesspixels.com) · Author: **Daniil Makagonov**

![First screen: real games of a public account as squares of one piece](docs/screenshot.jpg)

The project grew out of Lichess User Search, a small profile search page I first committed in August 2023. That earlier code remains in the repository history.

This is an independent project. It is not affiliated with or endorsed by Lichess or Chess.com.

## Why I built this

I have played chess for several years. At first I only looked at rating,
wins and losses, but these numbers did not explain how I actually played.
I wanted to know why I did better in some openings, how my results changed
after consecutive losses, and whether playing style could be described
with data. I was learning Python and Data Science, so I combined the two.

I built it for myself, then added a simpler view for players without a
technical background. The most interesting part was turning raw games into
conclusions without making misleading claims.

## The hardest problem: loading many games

Large downloads from Lichess failed. All games came in one long request and were saved only at the end, so a stall or timeout could lose everything. Now games load in batches of up to 250, each batch is saved at once, and loading resumes from where it stopped. Details: [docs/GAME_LOADING.md](docs/GAME_LOADING.md).

## What surprised me

I expected losing streaks to hurt my next games. After one loss I scored
66.1% over 28 games, against 73.9% in the other 136. The gap matched my
assumption, but the sample was too small to show that losses caused it.

## Features

| Section | What it shows |
| --- | --- |
| **Overview** | Short insights (openings, losses, time control), profile, rating history, results by color, opponents and recent games |
| **Chess DNA** | Playing-style and performance metrics with ⓘ explanations, a rule-based archetype, and findings marked as confirmed, preliminary or descriptive, and how the style differs between two periods ([methodology](docs/CHESS_DNA_METHODOLOGY.md)) |
| **Results** | Results by time control, next-game outcome forecast and model comparison |
| **Openings** | Top openings by color, W/D/L, score against expectation, a cautious weakness detector ([rules](docs/ANALYTICS_V1_1.md)), and an opening tree with a board that flags branches scoring clearly lower than your other games of that color |
| **Time & Tilt** | Results after 1, 2 and 3+ losses, playing sessions, clock use by move number and exact time control, breaks, hours and saved games ([rules](docs/ANALYTICS_V1_1.md)) |
| **Training** | Up to three training priorities from your own findings and a seven-day plan, saved plans with a before and after comparison, export and import. Everything stays in this browser |
| **Compare** | Player comparison: two players in their shared time control over the same number of games, with ratings, styles, repertoires, common opening lines and every game Lichess lists between them |
| **Opponent** | Opponent Blueprint: what they usually play with each color and one line to prepare with a board and example games; in Detailed also the repertoire, older against newer games, and a downloadable report |
| **Matchup Predictor** | Part of Compare: Elo expected score, win/draw/loss when a draw rate can be measured, matches of 1, 3, 5 or 10 games ([model](docs/MATCHUP_PREDICTOR.md)) |
| **Recap** | Monthly, yearly or loaded-history recap as six cards, each downloaded or copied exactly as shown |

- **Lichess and Chess.com**: pick the site before searching; the page shows where the games came from, and two players from different sites can be compared (their ratings are not compared).
- **Chess Identity**: a card with a player's archetype, three traits, favorite openings, one fact and the sample behind it, in four layouts. **Identity VS** puts two players on one card. Both download as PNG and copy to the clipboard where the browser allows it.
- PNG share cards for Chess DNA, player comparison and Recap.
- English (default) and Russian interface; switching does not download games again.
- Player search, or import of a PGN/NDJSON file.
- UltraBullet is a separate time control everywhere.
- On static hosting, loaded games are saved in the browser (IndexedDB) and only missing ones are downloaded next time.
- Batched loading of up to 5,000 games with progress, cancel and resume.

The start page links to a saved example on real games of one public account. Everything else needs a loaded player or file; Compare and Opponent Scout also work without an analysis of your own.

The address always describes what is on screen: `?user=NAME&tab=dna`, `?compare=A,B`, `?scout=NAME` (optional `speed`, `games`, `view` for the time control shown in a section, `platform=chesscom`, and `vs` when the second player is on the other site). A link without `platform` means Lichess.

## Chess Lab

A lobby of eight games made of real games, with badges and a local history of results: guess whose move it was, walk through positions that split into different futures, find your own game among anonymous ones, solve a lost game like a case file, look for a chain of wins to a grandmaster, and run a quiz for a stream. How it works and where its limits are: [docs/CHESS_LAB.md](docs/CHESS_LAB.md).

## Research

**Do recent performance and breaks improve outcome predictions after accounting for rating difference and piece color?**

The experiment uses a sample of 614 rated blitz games of one public account (491 earlier games for training, 123 later games for testing) and compares logistic regression with Random Forest and CatBoost. In this sample, the recent-form features did not improve on the rating-and-color baseline. This is an exploratory result, not a general claim about chess. See [research/METHODS.md](research/METHODS.md).

`research/profile.json` and `dist/data/sample.json` contain public Lichess data of the account `DrNykterstein`, including opponent usernames. The raw game archive is not included.

## Development and contributions

**Daniil Makagonov** is the author of the project. He:

- initiated the project and defined its concept;
- defined the functional requirements and priorities;
- tested the application on real Lichess accounts;
- found errors in game loading, localization and the display of statistics;
- checked how the analytics metrics should be interpreted;
- took part in discussing architectural decisions, including caching and loading large samples.

AI-assisted coding tools were used for implementation and iterative improvement.

## Two levels of detail

- **Simple** (default): a few large numbers and pictures with one short thought each, one thing to work on when the games point to it.
- **Detailed**: every metric, table, chart, interval, sample size and method note.

The switch is in the top bar while a report is open. Switching is instant, downloads nothing and is remembered in the browser. The Features table lists what is available; several items appear only in Detailed.

## Themes

Dark (default) and Light, switched in the top bar and remembered in the browser. PNG cards use the theme of the page.

## Technologies

- **Server:** Python 3.11+, FastAPI, Uvicorn, HTTPX, SQLite.
- **Analytics:** standard library and [python-chess](https://github.com/niklasf/python-chess).
- **Interface:** HTML, CSS and JavaScript without a framework; PNG cards are drawn on a canvas.
- **External frontend components:** static mode downloads [Pyodide](https://pyodide.org) 0.28.0 from jsDelivr and installs python-chess 2.0.0 with `micropip`. The [Fira Sans](https://github.com/mozilla/Fira) font is bundled (`dist/fonts/OFL.txt`).
- **Research only:** scikit-learn and CatBoost (`research/requirements.txt`).

## Architecture

```
Browser (dist/index.html)
   │  server mode                          static mode (file:// or static hosting)
   ▼                                        ▼
FastAPI server (server/)              Web Worker + Pyodide
   │  one queued request per site           │
   ├─ SQLite response cache                 ├─ games saved in IndexedDB
   └─ SQLite game library                   │
   ▼                                        ▼
         Python analytics engine (dist/engine/)  ◄──  Lichess and Chess.com public APIs
```

- The same engine code computes statistics on the server and in the browser.
- The engine returns codes and numbers; all interface text lives in `dist/script/i18n.js`.
- `dist/index.html` is a single-file bundle generated by `tools/build.py`, together with `dist/version.json`, which lets a page kept in a browser cache notice an update. Do not edit either by hand.

| Path | Purpose |
| --- | --- |
| `dist/engine/` | Analytics and the browser data layer |
| `dist/script/`, `dist/style/`, `web/` | Interface sources |
| `dist/data/` | Bundled example |
| `server/` | API server, cache and game library |
| `tools/build.py` | Page bundler |
| `research/` | Experiment scripts, metrics and methodology |
| `docs/` | Technical documentation |
| `tests/` | Unit, API, translation, build and browser tests |
| `index.html` | Redirect for GitHub Pages |

## Visit statistics and privacy

Statistics are off until a Website ID is set in `dist/script/analytics.js`. With an ID, the published site (`chesspixels.com`) reports to [Umami Cloud](https://umami.is), which sets no cookies.

**Sent:** a page view; the events `analysis_started`, `analysis_completed`, `analysis_failed`, `comparison_completed`, `wrapped_exported`, `dna_exported`, `mode_changed`, `language_changed` and `theme_changed`; with them only fixed words (kind of analysis, error code, mode, language, theme), the page path without its query, the origin of the referring site, and the browser language and screen size.

**Never sent:** Lichess or Chess.com usernames, games, PGN, file names or addresses with `?user=` or `?compare=`.

Umami receives the IP address and browser name with every request, as any web server does. It derives a country from them and an anonymous visitor hash that changes every month; it does not store the IP address with the statistics. Nothing is counted for local copies, other hosts, automated browsers or browsers with Do Not Track.

## Run on Windows

1. Install [Python 3.11 or newer](https://www.python.org/downloads/).
2. Extract or clone the project.
3. Double-click `Start-Windows.cmd`.

The script creates `.venv`, installs the dependencies, starts the server on a free local port and opens the browser. Press `Ctrl+C` to stop.

## Run on Linux or macOS

```bash
python3 -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
python run.py
```

For a fixed port: `python -m uvicorn server.app:app --host 127.0.0.1 --port 8000`.

After updating the files, restart the server: the page reports an error if an older server process is still running.

`dist/index.html` also opens directly in a browser. It then needs an internet connection for Pyodide and python-chess, and calls Lichess or Chess.com from the browser.

## Usage

**In the browser**

1. Choose **Lichess** or **Chess.com**, enter a username and press **Analyze**. Time control and number of games are under **Settings**.
2. Move between the sections on the nine-square board; they all use the same download. Choose **Detailed** under the board for all numbers.
3. In **Compare**, enter a second username to see both players and the matchup estimate.
4. Pick a card layout in Chess DNA or Compare and press the PNG button; Recap cards download as shown.
5. In **Training**, save a plan, play, load the games again and see the comparison. **Export progress** keeps a copy outside the browser.

**Through the API** (server on port 8000)

```bash
curl "http://127.0.0.1:8000/api/health"
curl "http://127.0.0.1:8000/api/player/DrNykterstein?speed=blitz&max=100&view=summary"
```

One request downloads at most one batch; repeat it until the response has `"done": true`.

## Deployment

Any Python host with a single process (the Lichess request queue lives in memory):

- Build: `pip install -r requirements.txt`
- Start: `uvicorn server.app:app --host 0.0.0.0 --port $PORT` (also in `Procfile`)

| Variable | Purpose |
| --- | --- |
| `LICHESS_TOKEN` | Optional token without scopes, for faster export. Keep it in the host's secret settings, never in the repository. |
| `LDA_CACHE` | Response cache path. Default: `.cache/games.sqlite`. |
| `LDA_STORE` | Game library path. Default: `library.sqlite` next to the cache. |

The server limits request sizes, handles at most eight report or import requests at once, queues Lichess requests one at a time, keeps the 20 most recently used players for up to 30 days, and does not publish `/docs` pages. It has no per-client rate limiting; add that at a reverse proxy before a large public deployment. Loading details: [docs/GAME_LOADING.md](docs/GAME_LOADING.md).

For static hosting, publish the `dist/` folder.

## Testing

```bash
python -m unittest discover -s tests -v
```

- Tests use synthetic games and mocked Lichess and Chess.com; they do not check the real APIs. Unit, API and server-mode browser tests need no network.
- Static (GitHub Pages) browser tests run with `LDA_STATIC_TESTS=1`; Pyodide comes from the CDN, or from `LDA_PYODIDE_DIR`.
- Translation tests need Node.js. Browser tests need Playwright: `pip install playwright && playwright install chromium`. Both are skipped when unavailable.
- Six archive tests are skipped because `research/games.ndjson.gz` is not included.

After editing `web/`, `dist/script/`, `dist/style/` or `dist/engine/`, rebuild the page with `python tools/build.py`.

## Known limitations

- Only rated standard games are analyzed.
- Chess.com publishes less than Lichess: no computer analysis per move, no UltraBullet or Classical, and ratings after each game rather than before it, so the rating change of the oldest loaded game is unknown. Its Blitz and Rapid boundaries differ from Lichess's.
- Chess.com is read one month at a time, at most 60 months back. Games between two players are found only among loaded games.
- Saved training plans live in one browser; clearing site data removes them unless they were exported.
- A comparison of two periods shows a difference, not its cause.
- "All loaded history" means the latest 100–5,000 games; the page marks partial coverage.
- Lichess throttles exports, so loading 5,000 games takes several minutes.
- Opening, post-loss and session results are patterns, not causes. No engine judges any move.
- Clock stages are fixed move numbers (1–10, 11–30, 31+), not a reading of the position.
- The bundled example predates 1.1.0: it shows no new analytics, and its forecast keeps the 1.0.0 model label although that model scored slightly worse than the baseline.
- Texts address the reader as the player ("your", Russian "ты"), also on another player's profile.
- The Matchup Predictor is a formula, not machine learning, and is not validated against match results.
- Chess DNA scales are documented heuristics, not percentiles, and are not calibrated on a population of players.
- Sharpness counts captures and checks, not tactical accuracy; no chess engine is used.
- Time at the board needs start and end timestamps, which PGN files usually lack.
- Forecast, streak and opening views analyze one time control at a time.
- Some opening families have no Russian name and keep the English one.
- Games finished long after newer games were stored, and computer analysis added later, are picked up only after stored data expires (30 days).

## Roadmap

These items are **not implemented**.

- **V3:** Stockfish analysis, puzzle generator with a Training tab, style clustering, recommendations.
- **V4:** scope not decided yet.

## License

No license has been chosen yet, so no permission to reuse the project's own code is granted beyond what GitHub's terms allow (viewing and forking). Third-party components keep their own licenses; note that python-chess is distributed under GPL-3.0-or-later.

## Credits

Built on the [public Lichess API](https://lichess.org/api) and the [Chess.com Published-Data API](https://www.chess.com/news/view/published-data-api). Thanks to [Tevajs](https://github.com/Tevajs) for the inspiration behind the original search page.

## Third-party engine

The Detective in Chess Lab loads [stockfish.js](https://github.com/nmrugg/stockfish.js) 10.0.2 (GPL-3.0) from cdnjs when a case is opened. It is not bundled with this repository.
