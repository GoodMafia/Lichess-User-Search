"""Tiny SQLite TTL cache for Lichess downloads."""

import json
import logging
import sqlite3
import threading
import time
import zlib
from pathlib import Path

log = logging.getLogger(__name__)


class Cache:
    def __init__(self, path, ttl=900, max_entries=200):
        self.ttl, self.max_entries = ttl, max_entries
        self._lock = threading.Lock()
        try:
            if path != ":memory:":
                Path(path).parent.mkdir(parents=True, exist_ok=True)
            self._db = self._open(path)
        except (OSError, sqlite3.Error):
            self._fall_back()

    @staticmethod
    def _open(path):
        db = sqlite3.connect(path, check_same_thread=False, timeout=2)
        try:
            with db:
                db.execute("CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, saved REAL, body BLOB)")
        except sqlite3.Error:
            db.close()
            raise
        return db

    def _fall_back(self):
        """A damaged or unwritable file must not break the site."""
        log.warning("The cache file cannot be used; caching in memory.", exc_info=True)
        if getattr(self, "_db", None):
            self._db.close()
        self._db = self._open(":memory:")

    def get(self, key):
        """Return ``(value, saved_at)`` or None when missing, expired or unreadable."""
        with self._lock:
            try:
                row = self._db.execute("SELECT saved, body FROM cache WHERE key = ?", (key,)).fetchone()
                if row is None or time.time() - row[0] > self.ttl:
                    return None
                return json.loads(zlib.decompress(row[1])), row[0]
            except sqlite3.Error:
                self._fall_back()
            except (zlib.error, ValueError, TypeError):
                pass
        return None

    def put(self, key, value):
        body = zlib.compress(json.dumps(value, separators=(",", ":")).encode(), 3)
        now = time.time()
        with self._lock:
            try:
                self._write(key, now, body)
            except sqlite3.Error:
                self._fall_back()
                self._write(key, now, body)
        return now

    def _write(self, key, now, body):
        with self._db:
            self._db.execute("REPLACE INTO cache VALUES (?, ?, ?)", (key, now, body))
            self._db.execute("DELETE FROM cache WHERE saved < ?", (now - self.ttl,))
            self._db.execute("DELETE FROM cache WHERE key NOT IN "
                             "(SELECT key FROM cache ORDER BY saved DESC LIMIT ?)", (self.max_entries,))

    def close(self):
        self._db.close()
