# QA report — v1.1.0 final

Base: the attached v1.1.0 Community UX build. Date: 2026-12-23. Nothing was published or pushed.

## Run here
- `test_build`, `test_i18n`: 7 passed.
- `test_theme` (new, Chromium, bundled example): 1 passed. Dark by default, keyboard switch, choice after reload, no page scroll at 320/390/768/1366 px in EN/RU, no script errors. Overview only.
- Overview screenshots looked over in both themes at 900 px.
- `git apply --check` of the patch against the base: passed.

## Not run
The environment could not install FastAPI and python-chess, so most of the suite (analytics, API, server-mode and static browser tests) could not be imported or run. The 145-passed result in the v1.1.0 report does **not** apply to this build until you rerun `python -m unittest discover -s tests -v`.

## Not verified
- Other six tabs, Advanced view, tables, tooltips, loading and error states, Matchup Predictor in either theme.
- PNG export after the recolor; measured contrast ratios.
- Live Lichess API, GitHub Pages, real phones, Safari, Firefox.
- Full audit of Chess DNA, Wrapped, forecasts, loading/caching and RU/EN copy.
