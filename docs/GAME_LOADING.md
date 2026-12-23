# Game loading

Code: `dist/engine/sync.py` (planning, shared by server and browser), `server/store.py` (SQLite), `server/app.py`, `dist/engine/index.js` (retries), `dist/script/script.js` (progress panel).

## Why it changed

Up to 5,000 games used to come from one streamed export. Games were held in memory and saved only after the last one, and the whole request had a fixed time limit, so a stall or timeout late in the download lost everything. Which limit fired against the real Lichess was not measured (the development environment cannot reach it); the design now does not depend on it.

## Batches

- The first request asks for 100 games, later ones for up to 250, newest first (`sort=dateDesc`), one request at a time.
- Older games are requested with `until` = oldest stored `createdAt` + 1. The boundary game is repeated on purpose; games are keyed by Lichess ID, so nothing is duplicated or skipped.
- One page request (`GET /api/player/{name}`) loads at most one batch and returns `count`, `done` and `rev` (revision of the stored data). The page calls again until `done`.
- Several small requests were preferred to one long stream: each has its own time limit, the browser never holds a long connection, and cancel and resume need no background jobs.

## Storage

- Server: `library.sqlite` next to the response cache (`.cache/` by default, or `LDA_STORE`). Each batch and the time range it covers are written in one transaction. Games received before a broken stream are kept.
- A player's data is dropped after 30 days; only the 20 most recently used players are kept.
- Coverage is a list of time ranges ("segments") per time control. Ranges stored for all time controls also serve a single one.
- The response cache (`games.sqlite`, 15 minutes) holds only profiles and head-to-head scores.
- Static hosting and `file://`: the same planner runs in the browser. Games and their time ranges are saved in IndexedDB (`dist/engine/cache.js`): public game records only, at most 4 players and about 15,000 games (the current player is always kept), 30 days. **Clear saved games** removes them. If the browser refuses storage, games stay in page memory.
- In the browser a 429 blocks requests for at least 60 s, then 120 s and 240 s if it repeats.

## Refresh

- Stored data is used without contacting Lichess for 5 minutes.
- After that, only games since the newest stored one (minus 3 hours) are requested. If there are more than 100 new games, further batches fill the gap before the load is reported complete.
- "No older games exist" is trusted for 24 hours.

## Errors

| Situation | Behaviour |
| --- | --- |
| Timeout, dropped connection, 500/503, corrupted line | Stored games stay; automatic retries after 3, 10 and 30 s (at most 10 per load) |
| 429 | No request until `Retry-After` (at least 60 s) has passed; waits up to 180 s by itself, otherwise pauses |
| Retries exhausted | "Loading paused" with **Continue loading**; statistics of the stored games are shown and marked incomplete |
| Cancel | Same, without retries |

Limits: 30 s of silence inside an export, 150 s per batch.

## Progressive analytics

Statistics appear after the first batch and are recalculated when the sample grows by at least 250 games and by half, then once at the end. Until then they are labelled preliminary with their real game count.

## Lichess limits

Lichess throttles exports (documented base rates: 25 games/s anonymous, 30 with a token, less in practice), so 5,000 games take at least 3–4 minutes. `LICHESS_TOKEN` (no scopes) helps a little. See the [API specification](https://github.com/lichess-org/api/blob/master/doc/specs/tags/games/api-games-user-username.yaml).

## Diagnosing

The server console prints one line per batch: time range requested, whether the stream finished, `exportMs`, `saveMs`, games received and added. The same numbers are in the response field `timing`, with `profileMs`.

Measured here on 5,000 synthetic games: storing about 0.25 s, reading 0.15 s, overview analysis 3 s, Chess DNA 0.3 s.

## Known limitations

- A game that finishes more than 3 hours after newer games were stored (mostly correspondence) is missed until the player's data expires.
- Computer analysis added on Lichess after a game was stored is not picked up until then.
- The server has one queue for all visitors, one Lichess request at a time.
