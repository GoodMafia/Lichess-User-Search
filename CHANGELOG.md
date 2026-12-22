# Changelog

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
