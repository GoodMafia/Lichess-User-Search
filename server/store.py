"""Long-term SQLite library of downloaded games (see dist/engine/sync.py).

Unlike the short-lived response cache, rows stay until the player's data is
older than ``max_age`` or the player drops out of the ``max_users`` most recent.
"""

import json
import logging
import sqlite3
import threading
import time
import zlib
from pathlib import Path

log = logging.getLogger(__name__)

SCHEMA = """
CREATE TABLE IF NOT EXISTS games (
    user TEXT, id TEXT, created INTEGER, speed TEXT, body BLOB, PRIMARY KEY (user, id));
CREATE INDEX IF NOT EXISTS games_by_time ON games (user, created);
CREATE TABLE IF NOT EXISTS segments (
    user TEXT, scope TEXT, oldest INTEGER, newest INTEGER, checked REAL, complete REAL);
CREATE TABLE IF NOT EXISTS players (user TEXT PRIMARY KEY, created REAL, used REAL, profile TEXT);
"""


class GameStore:
    def __init__(self, path, max_age=30 * 86_400, max_users=20):
        self.max_age, self.max_users = max_age, max_users
        self._lock = threading.RLock()
        try:
            if path != ":memory:":
                Path(path).parent.mkdir(parents=True, exist_ok=True)
            self._db = self._open(path)
        except (OSError, sqlite3.Error):
            log.warning("The game library cannot be used; keeping games in memory.", exc_info=True)
            self._db = self._open(":memory:")

    @staticmethod
    def _open(path):
        db = sqlite3.connect(path, check_same_thread=False, timeout=5)
        try:
            if path != ":memory:":
                db.execute("PRAGMA journal_mode=WAL")
            db.executescript(SCHEMA)
        except sqlite3.Error:
            db.close()
            raise
        return db

    def _query(self, sql, args):
        with self._lock:
            return self._db.execute(sql, args).fetchall()

    def _drop(self, user):
        for table in ("games", "segments", "players"):
            self._db.execute(f"DELETE FROM {table} WHERE user = ?", (user,))

    def expire(self, user):
        """Forget a player whose stored games are too old, then note the use."""
        now = time.time()
        with self._lock, self._db:
            row = self._db.execute("SELECT created, profile FROM players WHERE user = ?", (user,)).fetchone()
            if row and now - row[0] > self.max_age:
                self._drop(user)
                row = None
            created, profile = row or (now, None)
            self._db.execute("REPLACE INTO players VALUES (?, ?, ?, ?)", (user, created, now, profile))
            stale = self._db.execute("SELECT user FROM players ORDER BY used DESC LIMIT -1 OFFSET ?",
                                     (self.max_users,)).fetchall()
            for (other,) in stale:
                self._drop(other)

    def set_profile(self, user, profile):
        with self._lock, self._db:
            self._db.execute("UPDATE players SET profile = ? WHERE user = ?", (json.dumps(profile), user))

    def profile(self, user):
        """The last profile seen, so saved games stay readable while Lichess is down."""
        rows = self._query("SELECT profile FROM players WHERE user = ?", (user,))
        return json.loads(rows[0][0]) if rows and rows[0][0] else None

    def segments(self, user, scope):
        rows = self._query("SELECT oldest, newest, checked, complete FROM segments "
                           "WHERE user = ? AND scope = ?", (user, scope))
        return [dict(zip(("oldest", "newest", "checked", "complete"), row)) for row in rows]

    def save(self, user, scope, rows, segments):
        """One transaction: the games and the range they cover are stored together."""
        packed = [(user, game_id, created, speed, zlib.compress(json.dumps(raw, separators=(",", ":")).encode(), 3))
                  for game_id, created, speed, raw in rows]
        with self._lock, self._db:
            before = self._total(user)
            self._db.executemany("REPLACE INTO games VALUES (?, ?, ?, ?, ?)", packed)
            self._db.execute("DELETE FROM segments WHERE user = ? AND scope = ?", (user, scope))
            self._db.executemany("INSERT INTO segments VALUES (?, ?, ?, ?, ?, ?)",
                                 [(user, scope, s["oldest"], s["newest"], s["checked"], s["complete"])
                                  for s in segments])
            return self._total(user) - before

    def _total(self, user):
        return self._db.execute("SELECT COUNT(*) FROM games WHERE user = ?", (user,)).fetchone()[0]

    def count(self, user, speed, since):
        clause, args = self._where(user, speed, since)
        return self._query(f"SELECT COUNT(*) FROM games WHERE {clause}", args)[0][0]

    def latest(self, user, speed, since, limit):
        """The newest ``limit`` games at or after ``since``, oldest first."""
        clause, args = self._where(user, speed, since)
        rows = self._query(f"SELECT body FROM games WHERE {clause} ORDER BY created DESC, id DESC LIMIT ?",
                           (*args, limit))
        return [json.loads(zlib.decompress(body)) for (body,) in reversed(rows)]

    def summaries(self, user, speed, since, limit):
        clause, args = self._where(user, speed, since)
        rows = self._query(f"SELECT id, speed FROM games WHERE {clause} ORDER BY created DESC, id DESC LIMIT ?",
                           (*args, limit))
        return [{"id": game_id, "speed": kind or None} for game_id, kind in reversed(rows)]

    @staticmethod
    def _where(user, speed, since):
        if speed is None:
            return "user = ? AND created >= ?", (user, since)
        return "user = ? AND created >= ? AND speed = ?", (user, since, speed)

    def close(self):
        self._db.close()
