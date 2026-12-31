# Changelog

## 4.0.0
- Fix your blunder (Chess Lab): positions from your own games, checked by Stockfish in the browser, with a challenge link for a friend.
- The report offers to solve your blunders and to send the same positions to a friend.
- Since your last visit: new games, results and rating change, remembered only in this browser.

## Full play-through of Chess Lab
- The starting position is named as such, not after the rewind button.
- Detective: says when a game with a blunder ended on time; no leftover lines after a mate.
- Softer wording for a weak butterfly result, a clearer chat leader line and a hint when Spot Yourself needs more players.
- Spacing before "Next" and the game menu on narrow phones.

## Loading
- A player whose counter stands still says it is waiting for the site.

## Butterfly Effect
- The verdict no longer says the same thing twice.

## Side by side
- A game that ends first no longer replays its last move while the other one goes on.

## Unplayed game removed
- The mode is gone from Chess Lab. Pixel Survival is now one of the eight cards.

## Detective judged by Stockfish
- The fateful move is the one that lost the most winning chance by Stockfish, not by material count. If the engine cannot load, the old count is used.

## Unplayed game and waiting
- When real moves run out, the game can be finished by a model in one click; the screen explains why they ran out.
- Lab tools show what is being downloaded instead of a silent “Working…”.

## Pixel Survival limit text
- The verdict showed a 20% limit while the rule was 10%. It now reads the rule.

## Pixel Survival wording
- The line about the real game now says who played the move.

## Site name for search
- The main page now states the site name (ChessPixels) in its structured data.

## Where to find what
- The overview now lists every section with the question it answers.

## Pixel Survival is harder
- A move may now lose 10 points of winning chances instead of 20. Plain recaptures and positions where many moves will do are skipped.

## A louder legend
- Win, Draw and Loss under the player's piece are larger and bolder.

## No jump on hover
- Pointing at a square of the player's piece no longer moves the text and the button below it.

## Detective: the right fatal move
- A fair exchange just before a blunder is no longer named as the fatal move; the move that actually left the piece to be taken is.

## Settings drawer
- Settings now slide out from the side (from the bottom on a phone) instead of opening as a window. With reduced motion turned on they only fade.

## Menu while loading
- The section menu no longer disappears while a report opened by its address is loading, for example on the way back from Chess Lab.

## Colour sets
- Five colour sets in the settings (the navy one stays the default), each in dark and light; exported cards follow. Chess Lab keeps its own colours.

## Settings window
- A gear in the sidebar opens the settings: dark, light or system theme, and the starting time control and number of games.
- The filters next to the search button are now called "Filters".

## Banner and settings
- The one-line advice in Chess DNA is laid out as a banner; the search settings look like a button.

## Stream chat answers
- Pixel Survival reads many more ways of writing a move: Russian names and letters in any case, Cyrillic files, ":" captures, castling in words, a move followed by an emote.

## Less repetition
- Chess DNA and Openings point to the training plan instead of repeating it; the two views are captioned; long charts of Overview start closed on a phone.

## First-visit wording
- Confidence labels say what they mean ("not chance"); bare percentages have a unit; example links and the mistakes notice are clearer.

## Moves and tactics
- Opening rows link to the line itself (analysis board) and, separately, to tactics puzzles.
- The game count says why only part of the loaded games is analyzed.

## Openings
- Every opening row leads to Lichess puzzles (or its analysis board); rows have more room and the numbers no longer overlap the squares.

## Feedback pass
- Game squares are explained above the chart; captions carry units; a single month falls back to results.
- Sidebar: one board with two named strips, a larger Chess Lab block under it.
- Front page: a full-width site switch, the size of the example stated, centred on wide screens.
- Chess Lab: the game menu has its own row and is never clipped; the lobby blocks share one width.
- Opponent mistakes: clearer headings, counts for lost pieces, quieter example links.
- Head-to-head openings: by name first, by first moves behind a fold.

## [Unreleased]

### Changed
- A clearer first screen: what the site does, one search button and a real conclusion from the example.
- Every section starts with its conclusion and one action; the squares, charts and tables follow.
- Overview, Training, Openings and Chess DNA name the same weak spot, by the opening's name and moves,
  with a link to Lichess puzzles from that opening.
- The board of sections is in two groups: "My games" and "Opponents and cards". "Performance" is now
  "Rating" and "Wrapped" is "Recap".
- "No Clear Type" is now "All-rounder": it says which type is nearest and which trait stands out.
- One scale of confidence everywhere (sure, likely, too few games) and one unit for differences in
  results: points per 100 games.
- Chess DNA follows the time control in the header, unless another one is picked in the section.
- Chess Lab's lobby is split into games to play at once, games on your players and tools to explore.
  Each game has one name on every screen; "The Game That Never Happened" is "The Unplayed Game" and
  "Crime Scene" is "Detective".
- Phones: the search is folded while a report is open, and the Lab's games are behind one button.
- All interface text on both sites was rewritten in Russian and English: shorter, without literal
  translation, and neutral in findings, since the analysed account may be somebody else's.
- Renamed: Coach is now Training; Chess Rivalry is Player comparison. Chess Lab games "Кто это
  сыграл?", "Шахматная мультивселенная" and "Шахматный заговор" are now "Чей это ход?", "Развилки"
  and "Цепочка побед" (Whose Move?, Crossroads, Chain of Wins).
- New link preview pictures for both sites.
### Fixed
- The report could stay on the first 100 games after all of them had loaded, if a field was focused or a note was open.
- Conclusions no longer change while games load: they wait for 300 games (or all of them) and say so.
- The language and the theme are kept between chesspixels.com and lab.chesspixels.com, and the Lab leads
  back to the report it was opened from. On a first visit the browser's language is used.
- Hours, days, months and streaks are counted by the reader's clock, not in UTC.
- "Hardest time control" no longer names a control with good results.
- A name that is not found can be looked up on the other site with one press.
- A file is imported with a username field of its own.
- The Russian page had the Lab's description in its metadata.
- The section board no longer loses its dark square after returning from Chess Lab.
- Openings: the London System and other named setups are no longer counted as "Queen's Pawn Game".
- A London reached through an early c3, which Lichess leaves unnamed, is now recognised from the moves.
- Chess DNA says why a time control has too few games and can load that control alone.
- Chess Lab's start page says "pick a game" instead of "pick a door".
- A long player type no longer runs over the piece on the Overview card.
- In Russian, an opening variation without its own name is shown by the opening, not in English.

### Added
- Recent opponents under the Compare and Opponent forms, and "Download all" for the recap cards.
- Pixel Survival frames the strongest move on the board.
- The opening view of the games field shows the first moves under each name.
- Opponent: "Where they go wrong" — mistakes by game phase, what gets taken, and a likely reason
  (low clock, haste or phase) when the difference is clear. Uses Lichess computer analysis when at
  least 10 games have it, and otherwise counts lost material from the moves. Also in the downloaded report.

## [3.0.1] - 2026-12-27

- Pictures and links made on a local copy now lead to chesspixels.com instead of the old GitHub Pages address.
- **Who Played It?** offers only players who have been in the position, and asks about habits (a move played more often than not) before single games.
- Chess Lab says whose games it is loading and how many have arrived.
- Phones: the grandmaster challenges come first when no players are chosen, and a round with its answer buttons fits the screen.

## [3.0.0] - 2026-12-27

- Renamed the app to **ChessPixels**. Sharper outline on board pieces.

- **Chess Lab**: a separate space with eight tools built from real games: Who Played It?, Chess Multiverse, Recognize Yourself, The Game That Never Happened, Chess Crime Scene, Chess Conspiracy, Streamer Mode (rooms by link or Twitch chat votes) and Butterfly Effect. PNG cards, direct links, RU/EN, both themes. See `docs/CHESS_LAB.md`.
  - A lobby with eight animated cards, badges and a local history of results; full-width layout with large boards.
  - Modes play as games: timer, streaks and grandmaster challenges; a tree of real continuations; hints and ranks for cases; a clickable web of players; rounds and a podium for streams; a drawing of each fork.
  - Experimental style imitation in The Game That Never Happened, with its accuracy on unseen games shown next to it.

## [2.0.1] - 2026-12-25

- Fixed: **Opening Diversity** could show 100 for a player with one opening, because it counted opening names, which follow the opponent too. It now counts only your own moves in the same position. Values are much lower than before and are not comparable with 2.0.0.
- The bundled example no longer shows the old diversity value (its games are not stored, so it cannot be recalculated).

### A new design
- **Every game is a square.** One field above the sections holds all games of the report and rearranges the same squares by month, result, opponent, opening, length, hour, weekday, ending or color. Point at a square, or use the arrow keys, to see the game and open it.
- **Every player is a piece.** Five style traits shape a turned chess piece, built from exactly as many squares as there are games. It stands on the first screen, in Chess DNA, Overview, Compare, Opponent and on the pictures.
- Sections are a board of nine squares. On a phone it opens from the bottom of the screen.
- New colors from a tournament scoresheet (blue ink, the yellow and the pink copy), Fira Sans, no rounded corners.
- Overview is laid out as three copies: yellow for your style, white for what stands out, pink for what to work on.
- PNG cards are redrawn in the same style.
- **Refinement.** The field is exactly as high as its squares; groups are blocks as wide as their number of games. Every section opens with its name and the question it answers. Menu squares have pixel icons and a hint. Small text is larger and follows the browser's font size. Blocks of analysis are tones instead of ruled lines.
- **How it is calculated** in Chess DNA, in both views: what was counted in your games, its place on the scale, the points, and the rule that gave the type.
- **Story format** (1080×1920) for Wrapped, Chess Identity and Identity VS next to the 4:5 post.
- Fixed: the detailed opening tree made the page scroll sideways in windows of 1101–1250 px; a rate limit was called a connection problem and showed two different countdowns; the evolution legend had one color for both periods; the diversity row was labelled with opening families although it counts moves.
- Reports carry one short row per game for the field (`field` in the engine's output).

## [2.0.0] - 2026-12-24

### Chess.com and sharing
- **Chess.com** next to Lichess: search, profile, ratings and rated standard games through the public API, converted to the same format, so every section uses one engine. Separate cache per site. Comparison across sites without comparing ratings.
- **Chess Identity**: four card layouts with preview, PNG download and copy. **Identity VS**: one card for two players with three differences.
- **Opponent Blueprint**: three conclusions before a game, a line to prepare with a board, repertoire then and now, and a report to download.
- **Coach progress**: saved plans, ticks, comparison of the same measures on later games, export and import. Plan days no longer repeat one task.
- Links carry the site (`platform`, `vs`) and the time control shown in a section (`view`).
- Fixed: with a computer clock set behind, a Chess.com load could ask for the same month again and again.

### Earlier in this cycle
- **Simple and Detailed are now clearly different.** Simple shows a few large blocks per section: three style traits, two openings with their first moves, one main thing to work on with three steps, three differences and one picture in Rivalry. Tables, method notes and the style history are in Detailed.
- The view switch is named Simple / Detailed and the header stays in place on phones too.
- Wrapped is six large cards instead of a story: each fits on screen without scrolling and downloads exactly as shown.
- The detailed openings table shows twelve rows until you ask for all of them.
- Style bars are filled by whole squares.
- Comparing the same two players again within ten minutes asks Lichess for nothing new.
- **How your style changes** in Chess DNA: the latest 100 games against the 100 before and the two halves of your history; a change is named only when it is larger than the usual swing.
- **Wrapped**: latest 100 / 500 games as periods, the shortest game and the most frequent opponent, and your style in the period.
- **Coach**: up to three priorities taken only from findings in your games, a seven-day plan and ticks kept in your browser. No engine, no AI.
- **Opening tree and weak branches** in Openings: move by move from your games, with a board, links to the games, and branches that score clearly lower than your other games of that color.
- **Chess Rivalry** in Compare: the two players' types, up to three differences that chance does not explain, all the games they played against each other, an opening clash and a new PNG card.
- Both players are compared in the time control they share; styles are never compared across controls.
- The Simple / Detailed switch sits in the header while a report is open.
- Visit and feature statistics with Umami.
- The dark theme is black with neutral grey cards.
- The sidebar slides open smoothly; the header has a column for its button and the logo lines up with the page.

## [1.3.0] - New design

### Changed
- The page fills the window: a header that stays in place, sections in a sidebar at the left edge (names on hover, or kept open with the header button), a second column on wide screens. On phones the sections are a menu.
- Start page: title, one sentence, search and four short directions. The DrNykterstein example opens from a link.
- Simple / Advanced sits under the player's name in every section. The simple view has less text; methodology is in the advanced view or behind a fold.
- Rating history is one unbroken line, one step per game with its real rating. Last 100 / Last 300 / All loaded are always shown, with a reason when one is unavailable.
- Chess DNA: segmented bars with the value and a short explanation.
- Compare: two players face to face, the same Chess DNA bars in both views, one link and one PNG button, all numbers in the advanced view. Both players are measured on the same number of games.
- New PNG cards for Chess DNA, Compare and Wrapped in both themes, with the site address.
- Clearer selected, disabled and unfilled states in both themes.

### Added
- The address always describes the screen: reload keeps the player and section, Back and Forward move between sections. `?user=`, `?compare=` and `?scout=` links open at once; a challenge link still asks for a username.
- Comparison of any two players without an analysis of your own first.
- `dist/version.json`: a page kept by the browser cache replaces itself once after an update.

### Fixed
- Lists opened far from their field on a scrolled page.
- Explanations pushed the page instead of floating next to their button.
- Settings did not match a load started from a link; "1 h 60 min"; 13 opening names without a translation; a 404 in the console on GitHub Pages.

No formula changed. The engine's rating history also returns the rating before each game.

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
