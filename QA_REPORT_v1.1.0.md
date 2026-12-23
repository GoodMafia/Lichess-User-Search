# QA report — v1.1.0

Base: published v1.0.1 (commit 9183fa8). Date: 2026-12-23. Nothing was published or pushed.

## Automated tests: 145 passed, 6 skipped
| Kind | Covers |
| --- | --- |
| Unit | analytics rules on small and large samples, translations, build |
| API / integration | FastAPI server with mocked Lichess |
| Browser, server mode | existing end-to-end tests (run in Advanced) and `test_community_ux.py`: Simple by default, folded settings, keyboard switching without requests, choice after reload, 7 tabs × 2 views × EN/RU × 320/390/768/1366 px, small-sample openings, PNG export |
| Browser, static mode | Pyodide + IndexedDB, switching without downloads, 429 handling, page width |
| Live Lichess API | **none** |

The 6 skips need `research/games.ndjson.gz`, which is not in the repository.

Intentionally changed in existing tests: they now select the Advanced view and open the folded settings; after Tab from the game-count list, focus is no longer expected on Analyze (the settings follow it).

## Extra browser checks (static mode, mocked Lichess)
- All tabs in both views and languages at four widths after loading and comparing two players: no raw text keys, no sideways page scroll, no script errors (two expected 404s for `api/health`).
- Switching language, view and tab made no Lichess requests.
- Time-control switching during loading passed in Simple as well as Advanced.
- Screenshots and PNG cards were looked over at 390 and 1366 px.

## Timings (measured before the UX redesign; static mode, 2-core machine, mocked network)
| Games | First load | From saved games |
| --- | --- | --- |
| 100 | 0.3 s | 3.5 s |
| 300 | 4.3 s | 4.2 s |
| 1000 | 2.4 s | 4.6 s |
| 5000 | 22.1 s | 11.1 s |

The first 300-game load and the cached runs include starting Python after a page reload; the cold 100/1000/5000 runs did not. They are not comparable with each other, and real loads are limited by Lichess export speed.

## Not done or not verified
- Live Lichess API, including UltraBullet data and `Retry-After` visibility; the live GitHub Pages site (not published).
- Real phones, Safari, Firefox, screen readers.
- Whether real players understand the Simple view: no user testing.
- Detector thresholds are hand-chosen and checked on synthetic games only.

## Known issues
- The bundled example has no new analytics and labels its forecast "Extended model" though it scored slightly worse (0.5621 vs 0.5617).
- Texts address the reader as the player, also on another player's profile.
- Wide tables in Advanced scroll sideways on narrow screens.
- A screen with a focused field or open note waits for the next update before redrawing.
