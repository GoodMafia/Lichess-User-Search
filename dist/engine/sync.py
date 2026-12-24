"""Incremental download of a player's newest rated games, shared by the server and the browser.

A download is a series of small Lichess exports, newest first. Every answer is
stored at once, together with the time range it is known to cover completely
(a *segment*). The next request starts where coverage ends, so an interrupted
load continues instead of starting over. Segments that touch are merged.

A segment is ``{"oldest", "newest", "checked", "complete"}``: createdAt bounds in
milliseconds, when its newest end was last verified, and when Lichess last said
there is nothing older (0 = never). Times other than the bounds are in seconds.
"""

from .schema import normalize_game, timestamp

FIRST_BATCH = 100          # also the size of a "what is new" request
BATCH = 250
FRESH = 300                # seconds before new games are looked for again
COMPLETE_TTL = 86_400      # seconds "there is nothing older" stays trusted
OVERLAP = 3 * 3_600_000    # re-read this far back: games can finish after newer ones started
ALL = "all"


def merge(segments):
    """Union of overlapping segments, newest first."""
    result = []
    for segment in sorted(segments, key=lambda s: s["newest"], reverse=True):
        last = result[-1] if result else None
        if last and segment["newest"] >= last["oldest"]:
            if segment["oldest"] <= last["oldest"]:
                last["complete"] = (max(last["complete"], segment["complete"])
                                    if segment["oldest"] == last["oldest"] else segment["complete"])
                last["oldest"] = segment["oldest"]
            last["checked"] = max(last["checked"], segment["checked"])
        else:
            result.append(dict(segment))
    return result


def coverage(store, user, scope):
    """Segments usable for ``scope``: its own plus those of all time controls."""
    own = store.segments(user, scope)
    return merge(own if scope == ALL else own + store.segments(user, ALL))


def _speed(scope):
    return None if scope == ALL else scope


def held(store, user, scope, segments):
    """Stored games in the unbroken run that starts at the newest one."""
    return store.count(user, _speed(scope), segments[0]["oldest"]) if segments else 0


def plan(store, user, scope, limit, now):
    """Parameters of the next Lichess request, or None when nothing is left to do."""
    segments = coverage(store, user, scope)
    if not segments:
        return {"max": min(FIRST_BATCH, limit)}
    head = segments[0]
    if now - head["checked"] > FRESH:
        return {"since": max(0, head["newest"] - OVERLAP), "max": FIRST_BATCH}
    missing = limit - held(store, user, scope, segments)
    if missing <= 0 or (head["complete"] and now - head["complete"] < COMPLETE_TTL):
        return None
    # "until" includes the oldest game held, so one row of the answer is a repeat.
    return {"until": head["oldest"] + 1, "max": max(10, min(BATCH, missing + 1))}


def ingest(store, user, scope, request, games, clean, now):
    """Store one answer to ``plan``. ``clean`` is False when the stream broke off.

    Games arrive newest first, so even a broken answer is a gapless run that is
    worth keeping. Returns the number of games that were not stored before.
    """
    rows, times = [], []
    for raw in games:
        created = timestamp(raw.get("createdAt")) if isinstance(raw, dict) else None
        if created is None:
            continue
        times.append(created)
        game = normalize_game(raw, user)
        if game is not None and game.id is not None and raw.get("rated") is True:
            rows.append((game.id, game.start, game.speed or "", raw))

    full = len(games) >= request["max"]
    since, until = request.get("since"), request.get("until")
    ended = clean and not full          # Lichess had nothing more inside the requested range
    segment = None
    if times:
        low, high = min(times), max(times)
        if until is not None:
            high = until - 1
            if full and low >= high:    # a whole batch within one millisecond: step past it
                low = high - 1
        elif since is not None and ended:
            low = since
        segment = {"oldest": low, "newest": high, "checked": now if until is None else 0,
                   "complete": now if ended and since is None else 0}
    elif clean:
        head = coverage(store, user, scope)
        if until is not None and head:
            segment = {**head[0], "complete": now}
        elif since is not None and head:
            segment = {**head[0], "checked": now}
        else:                           # the account has no games of this kind
            stamp = int(now * 1000)
            segment = {"oldest": stamp, "newest": stamp, "checked": now, "complete": now}

    segments = store.segments(user, scope)
    if segment:
        if until is not None:           # joins the run it extends, even one stored under "all"
            head = coverage(store, user, scope)
            if head:
                segment["checked"] = head[0]["checked"]
                segment["newest"] = max(segment["newest"], head[0]["newest"])
        segments = merge(segments + [segment])
    return store.save(user, scope, rows, segments)


def snapshot(store, user, scope, limit, now, full=True, planner=None):
    """What is held now: the newest ``limit`` games and whether the load is finished.

    Without ``full`` each game is only ``{"id", "speed"}``, which is all a page needs.
    """
    segments = coverage(store, user, scope)
    read = store.latest if full else store.summaries
    games = read(user, _speed(scope), segments[0]["oldest"], limit) if segments else []
    head = segments[0] if segments else None
    return {
        "games": games,
        "count": len(games),
        "done": (planner or plan)(store, user, scope, limit, now) is None,
        "newest": head["newest"] if head else 0,
        "oldest": head["oldest"] if head else 0,
        "checked": head["checked"] if head else 0,
    }


class MemoryStore:
    """The store interface kept in memory (browser engine and tests)."""

    def __init__(self):
        self._games = {}       # user -> {id: (created, speed, raw)}
        self._segments = {}    # (user, scope) -> [segment]

    def clear(self):
        self._games.clear()
        self._segments.clear()

    def segments(self, user, scope):
        return [dict(s) for s in self._segments.get((user, scope), ())]

    def save(self, user, scope, rows, segments):
        games = self._games.setdefault(user, {})
        added = sum(1 for row in rows if row[0] not in games)
        for game_id, created, speed, raw in rows:
            games[game_id] = (created, speed, raw)
        self._segments[(user, scope)] = [dict(s) for s in segments]
        return added

    def _select(self, user, speed, since):
        return [(created, game_id, raw) for game_id, (created, kind, raw) in self._games.get(user, {}).items()
                if created >= since and (speed is None or kind == speed)]

    def count(self, user, speed, since):
        return len(self._select(user, speed, since))

    def latest(self, user, speed, since, limit):
        """The newest ``limit`` games at or after ``since``, oldest first."""
        rows = sorted(self._select(user, speed, since), key=lambda row: row[:2])
        return [row[2] for row in rows[-limit:]]

    def summaries(self, user, speed, since, limit):
        rows = sorted(self._select(user, speed, since), key=lambda row: row[:2])
        return [{"id": game_id, "speed": self._games[user][game_id][1] or None} for _, game_id, _ in rows[-limit:]]
