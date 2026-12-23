# Lichess Data Analyzer v1.1.0

Author: Daniil Makagonov · Project development started: October 18, 2026.

## Community interface
- **Simple** view by default, **Advanced** for every number; switching downloads nothing.
- Each tab answers a chess player's question in plain words.
- Shorter first screen, clearer loading, new PNG cards.

## New
- Opening weakness detector that accounts for both ratings, color, time control and sample size.
- Results after 1, 2 and 3+ losses, session statistics, and time management from PGN clocks.
- Short insights on the Overview tab.
- UltraBullet in the search form and rating list.
- GitHub Pages mode saves loaded games in the browser and downloads only missing ones.

## Changed
- Default sample: 300 games. Method notes are collapsed; warnings stay visible.

## Keep in mind
- Results are patterns, not causes; no engine judges moves.
- The bundled example shows none of the new analytics until a player is loaded.
- Tested with mocked Lichess responses only, not yet against the live API.

Full list: CHANGELOG.md. Rules: docs/ANALYTICS_V1_1.md.
