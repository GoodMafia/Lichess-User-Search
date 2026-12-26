# Chess Lab

Eight games built from finished, public games. The door is the **Chess Lab** button under the board of sections; the analytics sections are unchanged.

The Lab opens on a lobby (`?lab=hub`) with one card per mode, twelve badges and the latest results. A game in progress hides the banner and the player list so that the board gets the screen. Results and badges stay in this browser only (`localStorage`); nothing is uploaded.

| File | Tool | Link |
| --- | --- | --- |
| a | Who Played It? | `?lab=who` |
| b | Chess Multiverse | `?lab=multi` |
| c | Recognize Yourself | `?lab=me` |
| d | The Game That Never Happened | `?lab=never` |
| e | Chess Crime Scene | `?lab=crime` |
| f | Chess Conspiracy | `?lab=chain` |
| g | Streamer Mode | `?lab=stream` |
| h | Butterfly Effect | `?lab=fly` |

A link can carry the players: `?lab=who&players=lichess:name,chesscom:other`. Up to ten players, the latest 300 rated games of each. The Never mode can load more; the index takes up to 1000 per player. Only public usernames go into links and browser storage.

## How it is put together

- `dist/engine/lab.py`: every calculation and the position index. Positions are compared by python-chess transposition key, so different move orders meet. The first 60 half-moves of a game are indexed. The same module runs in the browser (Pyodide worker) and on the server (`POST /api/lab`).
- `dist/lab/`: interface, texts and styles, downloaded only when the Lab is opened (`dist/script/labloader.js`).
- `server/rooms.py`: quiz rooms for Streamer Mode.

## Streamer Mode

Two independent ways to collect votes:

- **Room by link.** Needs the app's server (`uvicorn server.app:app`). On GitHub Pages, type the address of a server you run (HTTPS, or localhost). Rooms live in memory: they are lost when the server restarts and expire after three idle hours; one server process only. The right answer is not sent to viewers before it is revealed.
- **Twitch chat votes.** No server: the page reads a channel's public chat anonymously and counts `1`–`4`. It cannot write to chat. Scores live on the host's screen until reload.

## What the numbers can and cannot say

- **Never Happened** is not a prediction. In the ordinary modes every move was really played by that side in that position; the game ends where the data ends, often within 5–15 half-moves.
- **Style imitation (experimental).** When real moves run out, a small model of each player's choices can go on. It is a logistic model over simple facts of a move (piece, square, capture, safety and the like), trained in the browser or on the server on that player's games. It does not calculate variations and is not an engine, so its moves can be poor. Each one is marked ML, and the screen shows how often the model named the real move in games it had not seen (exact, in the first three, and by chance). Playouts stop at 160 half-moves. Training time under Pyodide has not been measured.
- **Crime Scene** names an engine blunder only where Lichess analysis exists. Chess.com games have none, so those cases rest on mate, material and clock.
- **Conspiracy** finds the shortest chain among the games it read (up to 100 per player, 30 or 80 players), not in all of chess. Both ends must be on the same site.
- **Butterfly Effect** is observation. Opponent rating is taken into account; mood, time control and preparation are not. A branch marked as possibly noise is just that.
- **Recognize Yourself** compares your game with four others: players you added plus, if there are too few, some of your own recent opponents, closest in rating and style.
