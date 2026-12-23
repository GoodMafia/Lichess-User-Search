# Changelog

## [1.2.0] - Development preview

### Added
- Opponent Scout: openings, first moves, results by color, recent games and style of one opponent, with links to example games. Works from its own tab, from the first screen, or from a `?scout=NAME` link.

### Changed
- All tabs are visible on phones; "Performance" is now "Results"; the Analyze button is solid; the search field no longer holds the example's username.
- Simple view: fewer empty or repeated cards, small samples marked, numbers behind a fold, expected points explained.

No formulas of earlier reports changed and no dependencies were added.

## [1.1.1] - Community Sharing Update

### Added
- Player links (`?user=NAME`, optional `speed` and `tab`) and comparison links (`?compare=A,B`). A link fills in the names and waits for a button press before anything is requested from Lichess.
- Chess DNA challenge: a `?compare=NAME` link asks a friend for their username and shows both styles side by side. No winner is declared.
- Copy link and Share buttons on the overview, Chess DNA and comparison views.

### Changed
- The redirect from the site root keeps the query string.

Links open a new analysis; they are not saved copies of earlier results. No formulas changed and no dependencies were added.

## [1.1.0]

### Community UX
- Simple (default) and Advanced views, switched instantly and remembered.
- Plain-language versions of all seven tabs; the detailed tables and method notes stay in Advanced.
- First screen: short description, username and Analyze; other settings are folded.
- Loading shows three steps: loading games, analyzing, results ready.
- Redrawn Wrapped and Chess DNA PNG cards with larger figures.
- Plainer RU/EN wording; Russian addresses the reader as "ты".

### Added
- Opening weakness detector: score against rating expectation, compared with the same color and time control, with sample-size and multiple-testing rules. Top 5 openings and "other" per color.
- Results after 1, 2 and 3+ losses within a session; session length, rating change and streaks.
- Time management: average time left, losses on time, time per move by move number, results by exact time control.
- Short insights on Overview with expandable explanations.
- Static hosting: loaded games are saved in IndexedDB, with a button to clear them.
- UltraBullet in the search form and the profile rating list.

### Changed
- The default sample is 300 games (was 500).
- Model check and method notes are collapsed; warnings stay visible.
- After HTTP 429 the browser honours `Retry-After` when readable and waits longer on repeats.

### Fixed
- Popovers could leave the window when there was no room on either side.
- Russian number agreement in several sentences; "-0" in tables.
- The selected tab stays visible after a window resize.
- Results from fewer than 10 games are grayed out.
- The opening counter follows the filters; Chess DNA says when its time-control filter differs from the profile card.

The bundled example keeps its 1.0.0 statistics.

## [1.0.1]

### Fixed
- Choosing another time control in the profile card while games were still loading removed the progress panel, discarded the rest of the download and left the Analyze button disabled. The download now continues and the chosen time control applies to every later update.
- A focused profile dropdown no longer blocks screen updates, and a finished recalculation no longer closes a list you have just opened.
- Forecast: form and streak features are used only when they lower the holdout error; otherwise the ratings-and-color model is used and labelled, and the unused sliders are disabled.
- Chess DNA: the trend per 100 games is no longer extrapolated from fewer than 30 games.
- Consistency: "swings more than chance" is shown only when the whole 95% interval is above 1.
- Matchup Predictor: near-certain forecasts are no longer shown as "1 : 0" or as a rounded-up 1%.
- The findings note now states the assumed White bonus behind color gaps.
- Narrow screens: the selected tab stays visible; the loading panel keeps keyboard focus on its button.
- Russian Wrapped heading starts with a capital letter.

The bundled example keeps its 1.0.0 statistics.

## [1.0.0]

First tagged release of Lichess Data Analyzer. It replaces the earlier single-page Lichess User Search.

### Added
- Overview, Performance, Openings and Time & Tilt views over a player's rated games.
- Chess DNA: style and performance metrics with explanations, rule-based archetype, three levels of findings.
- Compare with a Matchup Predictor (Elo expected score, measured draw rate, short matches).
- Wrapped recap and PNG share cards.
- English and Russian interface.
- PGN/NDJSON import.
- Batched, resumable loading of up to 5,000 games with a SQLite game library.
- FastAPI server with response cache and a static in-browser mode (Pyodide).
- Next-game forecast experiment with a Random Forest and CatBoost benchmark.
- Themed, keyboard-accessible dropdowns.
- Automated tests and technical documentation.

### Security
- Limits on request size, request duration and simultaneous heavy requests.
- Fixed-size keys for cached reports.
- Generated API documentation pages disabled; `nosniff` header added.
