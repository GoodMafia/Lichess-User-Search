"""ASGI app. Run with python -m uvicorn server.app:app."""

import asyncio
from collections import OrderedDict
from contextlib import asynccontextmanager
from hashlib import sha256
import logging
import os
from pathlib import Path
import time
from urllib.parse import quote

from fastapi import FastAPI, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
import httpx

from dist.engine.analytics import predict
from dist.engine.ingest import MAX_BYTES, MAX_IMPORTED_GAMES, parse_export, parse_ndjson, strict_json_loads
from dist.engine.reports import build_report
from dist.engine.rivalry import MAX_MEETINGS
from dist.engine import chesscom, lab, sync
from dist.engine.schema import SPEEDS, AppError, validate_username
from dist.engine.version import engine_id
from server.cache import Cache
from server.rooms import router as rooms
from server.store import GameStore

LICHESS = "https://lichess.org"
CHESSCOM = "https://api.chess.com"
PLATFORMS = ("lichess", "chesscom")
USER_AGENT = "ChessPixels/1.0 (https://github.com/GoodMafia/Lichess-User-Search)"
MAX_LIVE_GAMES = 5000
ALL_PERFS = ",".join(SPEEDS)
MAX_WAITING = 20
QUEUE_TIMEOUT = 900       # longest wait for earlier downloads
STEP_TIMEOUT = 150        # one batch of at most 250 games
MAX_DATASETS = 3          # decoded datasets kept in memory
ENGINE_ID = engine_id()      # of the code this process imported
DOWNLOAD_TIMEOUT = 60     # for the other single requests
STREAM_TIMEOUT = 30       # longest silence inside a game export
MAX_REPORTS = 64
MAX_HEAVY = 8             # reports and imports handled at once
BODY_TIMEOUT = 120        # a request body must arrive within this time
HEAVY_PATHS = ("/api/report", "/api/analyze", "/api/import", "/api/lab")
ROOT = Path(__file__).resolve().parents[1]
log = logging.getLogger("uvicorn.error")  # shown in the server console


@asynccontextmanager
async def _lifespan(application):
    headers = {"User-Agent": USER_AGENT}
    # Optional personal API token (no scopes needed): faster game export.
    if token := os.environ.get("LICHESS_TOKEN"):
        headers["Authorization"] = f"Bearer {token}"
    cache_path = os.environ.get("LDA_CACHE", str(ROOT / ".cache" / "games.sqlite"))
    cache = Cache(cache_path)
    store = GameStore(os.environ.get("LDA_STORE") or (
        cache_path if cache_path == ":memory:" else str(Path(cache_path).with_name("library.sqlite"))))
    async with httpx.AsyncClient(base_url=LICHESS, headers=headers, timeout=12) as client, \
            httpx.AsyncClient(base_url=CHESSCOM, headers={"User-Agent": USER_AGENT}, timeout=30) as other:
        application.state.chesscom = other
        application.state.chesscom_retry_at = 0
        application.state.months = {}        # "chesscom:name" -> months with games
        application.state.lichess = client
        application.state.lichess_lock = asyncio.Lock()
        application.state.retry_at = 0
        application.state.waiting = 0
        application.state.heavy = 0
        application.state.progress = {}
        application.state.cache = cache
        application.state.store = store
        application.state.datasets = OrderedDict()
        application.state.lab_lock = asyncio.Lock()
        application.state.reports = OrderedDict()
        try:
            yield
        finally:
            cache.close()
            store.close()


# No generated API pages on a public site.
app = FastAPI(title="ChessPixels", lifespan=_lifespan,
              docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(GZipMiddleware, minimum_size=2048)


class RequestError(AppError):
    def __init__(self, code, message, status, **params):
        super().__init__(code, message, **params)
        self.status = status


def _error(error, status=None, profile=None):
    data = {"error": str(error), "code": getattr(error, "code", None), "params": getattr(error, "params", {})}
    if profile is not None:
        data["profile"] = profile
    return JSONResponse(data, status_code=status or getattr(error, "status", 400))


@app.exception_handler(Exception)
async def _unexpected(_request, _error_value):
    return _error(AppError("server", "The server could not process the data."), 500)


@asynccontextmanager
async def _lichess_turn(request):
    """Lichess asks for one request at a time. Queued callers that disconnect leave the queue."""
    state = request.app.state
    if state.waiting >= MAX_WAITING:
        raise RequestError("busy", "The server is busy. Please try again in a minute.", 503)
    state.waiting += 1
    turn = asyncio.ensure_future(state.lichess_lock.acquire())
    try:
        async with asyncio.timeout(QUEUE_TIMEOUT):
            while not turn.done():
                await asyncio.wait({turn}, timeout=0.5)
                if not turn.done() and await request.is_disconnected():
                    raise RequestError("cancelled", "Loading cancelled.", 499)
        yield
    finally:
        state.waiting -= 1
        if turn.done() and not turn.cancelled():
            state.lichess_lock.release()
        else:
            turn.cancel()


def _check_rate_limit(state):
    left = state.retry_at - asyncio.get_running_loop().time()
    if left > 0:
        raise RequestError("rateLimit", f"Lichess is rate-limiting requests. Try again in {int(left) + 1} s.",
                           429, seconds=int(left) + 1)


async def _read_json(request, limit):
    contents = bytearray()
    try:
        async with asyncio.timeout(BODY_TIMEOUT):
            async for chunk in request.stream():
                if len(contents) + len(chunk) > limit:
                    raise RequestError("requestTooLarge", "The request is too large.", 413)
                contents.extend(chunk)
    except TimeoutError as error:
        raise RequestError("badRequest", "The request took too long to arrive.", 408) from error
    try:
        data = strict_json_loads(contents.decode("utf-8"))
    except (ValueError, RecursionError) as error:
        raise RequestError("badRequest", "Expected a UTF-8 JSON object.", 400) from error
    if not isinstance(data, dict):
        raise RequestError("badRequest", "Expected a JSON object.", 400)
    return data


def _require_response(response, state, missing):
    """``missing`` is the ``(code, message)`` used for a 404."""
    if response.status_code == 429:
        wait = response.headers.get("Retry-After", "")
        wait = min(86_400, max(60, int(wait))) if wait.isascii() and wait.isdigit() and len(wait) < 8 else 60
        state.retry_at = asyncio.get_running_loop().time() + wait
        _check_rate_limit(state)
    if response.status_code == 404:
        raise RequestError(*missing, 404)
    if response.status_code in (401, 403):
        raise RequestError("restricted", "Lichess restricted access to this data.", 403)
    if not response.is_success:
        raise RequestError("unavailable", "Lichess is unavailable right now. Please try again later.", 502)


def _platform(value):
    if value not in PLATFORMS:
        raise RequestError("badRequest", "Unknown platform.", 400)
    return value


def _check_chesscom_limit(state):
    left = state.chesscom_retry_at - asyncio.get_running_loop().time()
    if left > 0:
        raise RequestError("rateLimit", f"Chess.com is rate-limiting requests. Try again in {int(left) + 1} s.",
                           429, seconds=int(left) + 1, site="Chess.com")


async def _chesscom_json(state, path):
    """One answer of the Chess.com public API. No key is needed or sent."""
    response = await state.chesscom.get(path, headers={"Accept": "application/json"})
    if response.status_code == 429:
        state.chesscom_retry_at = asyncio.get_running_loop().time() + 60
        _check_chesscom_limit(state)
    if response.status_code in (404, 410):
        raise RequestError("notFound", "Chess.com profile not found.", 404, site="Chess.com")
    if not response.is_success:
        raise RequestError("unavailable", "Chess.com is unavailable right now. Please try again later.", 502,
                           site="Chess.com")
    if len(response.content) > MAX_BYTES:
        raise RequestError("exportTooLarge", "The Chess.com archive exceeds the size limit.", 502, site="Chess.com")
    try:
        return strict_json_loads(response.content.decode("utf-8"))
    except (ValueError, RecursionError) as error:
        raise RequestError("corrupted", "Chess.com returned corrupted game data.", 502, site="Chess.com") from error


async def _chesscom_profile(state, name, user):
    """Profile, statistics and the list of months, cached like a Lichess profile."""
    base = f"/pub/player/{quote(name.casefold(), safe='')}"
    player = await _chesscom_json(state, base)
    stats = await _chesscom_json(state, base + "/stats")
    archives = await _chesscom_json(state, base + "/games/archives")
    profile, months = chesscom.profile(player, stats), chesscom.months_of(archives)
    state.cache.put(f"months|{user}", months)
    state.months[user] = months
    return profile


def _planner(state, user):
    """Which planner says what to download next for this stored player."""
    if not user.startswith("chesscom:"):
        return sync.plan
    months = state.months.get(user) or []
    return lambda store, user_, scope, limit, now: chesscom.plan(store, user_, scope, limit, now, months)


async def _chesscom_step(request, user, speed, limit, progress, timing):
    """Fetch and store the next month. Months are saved whole or not at all."""
    state = request.app.state
    months = state.months.get(user) or []
    wanted = chesscom.plan(state.store, user, speed, limit, time.time(), months)
    if wanted is None:
        return 0
    held = sync.held(state.store, user, speed, sync.coverage(state.store, user, "all"))
    progress.update(stage="games", count=min(held, limit), max=limit)
    started = time.perf_counter()
    async with asyncio.timeout(STEP_TIMEOUT):
        data = await _chesscom_json(state, f"/pub/player/{quote(user.split(':', 1)[1], safe='')}/games/{wanted['month']}")
    records = await asyncio.to_thread(chesscom.convert_month, data)
    fetched = time.perf_counter()
    added, _ = chesscom.ingest(state.store, user, speed, wanted, records, time.time(), months)
    timing.update(exportMs=round((fetched - started) * 1000), saveMs=round((time.perf_counter() - fetched) * 1000),
                  received=len(records), added=added)
    log.info("chess.com %s %s %s %s", user, speed, wanted, timing)
    return max(added, 1)     # a month without new games is still progress


@app.get("/api/health")
async def health():
    return {"status": "ok", "engine": ENGINE_ID}


def dataset_key(name, speed, limit):
    return f"{name.casefold()}|{speed}|{limit}"


def _payload(state, key, view, cached=False, profile=None, **extra):
    """What is stored for a dataset right now, or None when there is nothing."""
    user, speed, limit = key.split("|")
    held = sync.snapshot(state.store, user, speed, int(limit), time.time(), full=view != "summary",
                         planner=_planner(state, user))
    profile = profile or state.store.profile(user)
    if profile is None:
        return None
    return {"profile": profile, "games": held["games"], "key": key, "count": held["count"],
            "done": held["done"], "truncated": held["count"] >= int(limit), "rev": _revision(held),
            "fetchedAt": int(held["checked"] * 1000), "cached": cached, **extra}


def _revision(held):
    return f"{held['count']}-{held['newest']}-{held['oldest']}"


async def _profile(state, name):
    response = await state.lichess.get(f"/api/user/{quote(name, safe='')}", headers={"Accept": "application/json"})
    _require_response(response, state, ("notFound", "Lichess profile not found."))
    bad_profile = ("badProfile", "Lichess returned a profile in an unknown format.")
    try:
        profile = strict_json_loads(response.content.decode("utf-8"))
    except (ValueError, RecursionError) as error:
        raise RequestError(*bad_profile, 502) from error
    if (not isinstance(profile, dict) or not isinstance(profile.get("username"), str)
            or any(key in profile and not isinstance(profile[key], dict) for key in ("perfs", "count"))):
        raise RequestError(*bad_profile, 502)
    if profile.get("disabled") is True:
        raise RequestError("closed", "This Lichess account is closed.", 403)
    try:
        validate_username(profile.get("id") or profile["username"])
    except ValueError as error:
        raise RequestError(*bad_profile, 502) from error
    return profile


async def _export(request, user, speed, wanted, games, progress, held):
    """Stream one batch into ``games``, so whatever arrived survives an error."""
    state = request.app.state
    params = {
        "perfType": ALL_PERFS if speed == "all" else speed, "rated": "true",
        "moves": "true", "opening": "true", "clocks": "true", "evals": "true",
        "finished": "true", "ongoing": "false", "sort": "dateDesc", **wanted,
    }
    size = 0
    async with state.lichess.stream(
        "GET", f"/api/games/user/{quote(user, safe='')}", params=params,
        headers={"Accept": "application/x-ndjson"}, timeout=STREAM_TIMEOUT,
    ) as response:
        _require_response(response, state,
                          ("exportUnavailable", "Lichess did not open the game export for this profile."))
        async for line in response.aiter_lines():
            if await request.is_disconnected():
                raise RequestError("cancelled", "Loading cancelled.", 499)
            size += len(line.encode("utf-8")) + 1
            if size > MAX_BYTES:
                raise RequestError("exportTooLarge", "The Lichess export exceeds the size limit.", 502)
            if not line.strip():
                continue
            try:
                games.extend(parse_ndjson(line))
            except ValueError as error:
                raise RequestError("corrupted", "Lichess returned corrupted game data.", 502) from error
            progress["count"] = min(held + len(games), progress["max"])
            if len(games) >= wanted["max"]:
                break


async def _step(request, user, speed, limit, progress, timing):
    """Fetch and store the next batch. Whatever arrived is saved even if it fails."""
    state = request.app.state
    wanted = sync.plan(state.store, user, speed, limit, time.time())
    if wanted is None:
        return 0
    held = sync.held(state.store, user, speed, sync.coverage(state.store, user, speed))
    progress.update(stage="games", count=min(held, limit), max=limit)
    games, clean, added = [], False, 0
    started = time.perf_counter()
    try:
        async with asyncio.timeout(STEP_TIMEOUT):
            await _export(request, user, speed, wanted, games, progress, held)
        clean = True
    finally:
        fetched = time.perf_counter()
        added = sync.ingest(state.store, user, speed, wanted, games, clean, time.time())
        timing.update(exportMs=round((fetched - started) * 1000), saveMs=round((time.perf_counter() - fetched) * 1000),
                      received=len(games), added=added)
        log.info("export %s %s %s clean=%s %s", user, speed, wanted, clean, timing)
    return added


def _player_query(name, speed, max, platform="lichess"):
    name = validate_username(name)
    _platform(platform)
    if speed not in SPEEDS and speed != "all":
        raise RequestError("speed", "Choose a supported time control.", 400)
    if not max.isascii() or not max.isdigit() or len(max) > 4 or not 1 <= int(max) <= MAX_LIVE_GAMES:
        raise RequestError("gameCount", f"The number of games must be between 1 and {MAX_LIVE_GAMES}.",
                           400, max=MAX_LIVE_GAMES)
    stored = f"chesscom:{name}" if platform == "chesscom" else name
    return name, int(max), dataset_key(stored, speed, int(max))


@app.get("/api/player/{name}")
async def get_player(request: Request, name: str, speed: str = "blitz", max: str = "1000",
                     view: str = "full", platform: str = "lichess"):
    """One step of a download: at most one batch of games. Repeat until ``done``."""
    state, key, profile = request.app.state, None, None

    def failed(error, status=None):
        saved = key and _payload(state, key, view, cached=True, profile=profile)
        body = {"error": str(error), "code": getattr(error, "code", None),
                "params": getattr(error, "params", {})}
        if profile or saved:
            body["profile"] = profile or saved["profile"]
        if saved and saved["count"]:
            body["saved"] = saved
        return JSONResponse(body, status_code=status or getattr(error, "status", 400))

    try:
        name, limit, key = _player_query(name, speed, max, platform)
        user = key.split("|", 1)[0]
        chess = platform == "chesscom"
        state.store.expire(user)
        hit = state.cache.get(f"profile|{user}")
        profile = hit and hit[0]
        if chess:
            months = state.cache.get(f"months|{user}")
            if months:
                state.months[user] = months[0]
            else:
                profile = None           # the list of months is read together with the profile
        if profile and _planner(state, user)(state.store, user, speed, limit, time.time()) is None:
            return await asyncio.to_thread(_payload, state, key, view, True, profile, added=0, timing={})
        progress = {"stage": "queued", "count": 0, "max": limit}
        state.progress.setdefault(key, progress)
        timing = {}
        try:
            async with _lichess_turn(request):
                (_check_chesscom_limit if chess else _check_rate_limit)(state)
                state.progress[key] = progress
                if profile is None:
                    progress.update(stage="profile")
                    started = time.perf_counter()
                    profile = await (_chesscom_profile(state, name, user) if chess else _profile(state, name))
                    timing["profileMs"] = round((time.perf_counter() - started) * 1000)
                    state.cache.put(f"profile|{user}", profile)
                    state.store.set_profile(user, profile)
                added = await (_chesscom_step if chess else _step)(request, user, speed, limit, progress, timing)
        finally:
            if state.progress.get(key) is progress:
                del state.progress[key]
        return await asyncio.to_thread(_payload, state, key, view, False, profile, added=added, timing=timing)
    except RequestError as error:
        return failed(error)
    except (TimeoutError, httpx.TimeoutException):
        site = "Chess.com" if platform == "chesscom" else "Lichess"
        return failed(AppError("timeout", f"{site} did not respond in time. Please try again later.", site=site), 504)
    except httpx.HTTPError:
        site = "Chess.com" if platform == "chesscom" else "Lichess"
        return failed(AppError("network", f"Could not reach {site}. Check the connection and try again.", site=site), 502)
    except ValueError as error:
        return _error(error, 400)


@app.get("/api/progress/{name}")
async def get_progress(request: Request, name: str, speed: str = "blitz", max: str = "1000",
                       platform: str = "lichess"):
    """Where a running download stands: idle, queued, profile or games (with a count)."""
    try:
        _, _, key = _player_query(name, speed, max, platform)
    except ValueError as error:
        return _error(error)
    return request.app.state.progress.get(key, {"stage": "idle"})


async def _between(request, kind, first, second, path, read, accept="application/json"):
    """One cached Lichess answer about two accounts. ``read`` turns its text into data."""
    try:
        first, second = validate_username(first), validate_username(second)
        state = request.app.state
        key = f"{kind}|{first.casefold()}|{second.casefold()}"
        if hit := state.cache.get(key):
            return hit[0]
        async with _lichess_turn(request):
            _check_rate_limit(state)
            async with asyncio.timeout(DOWNLOAD_TIMEOUT):
                response = await state.lichess.get(path.format(quote(first, safe=""), quote(second, safe="")),
                                                   headers={"Accept": accept})
            _require_response(response, state, ("notFound", "Player not found."))
        try:
            data = read(response.content.decode("utf-8"))
        except (ValueError, RecursionError) as error:
            raise RequestError("unavailable", "Lichess returned an unknown format.", 502) from error
        state.cache.put(key, data)
        return data
    except RequestError as error:
        return _error(error)
    except (TimeoutError, httpx.HTTPError):
        return _error(AppError("network", "Could not reach Lichess."), 502)
    except ValueError as error:
        return _error(error, 400)


@app.get("/api/crosstable/{first}/{second}")
async def get_crosstable(request: Request, first: str, second: str):
    """All-time score between two accounts, as reported by Lichess."""
    return await _between(request, "crosstable", first, second, "/api/crosstable/{}/{}", strict_json_loads)


@app.get("/api/meetings/{first}/{second}")
async def get_meetings(request: Request, first: str, second: str):
    """The latest games the two accounts played against each other."""
    return await _between(
        request, "meetings", first, second,
        "/api/games/user/{}?vs={}&max=" + str(MAX_MEETINGS) + "&moves=false&opening=true",
        lambda text: {"games": parse_ndjson(text)}, "application/x-ndjson")


def _stored(state, key):
    """Games of a downloaded dataset, decoded once per revision."""
    parts = key.split("|") if isinstance(key, str) else []
    if len(parts) != 3 or (parts[1] != "all" and parts[1] not in SPEEDS) or not parts[2].isdecimal() \
            or not 1 <= int(parts[2]) <= MAX_LIVE_GAMES:
        return None
    user, speed, limit = parts
    held = sync.snapshot(state.store, user, speed, int(limit), time.time(), full=False)
    if not held["count"]:
        return None
    identity = (key, _revision(held))
    games = state.datasets.get(identity)
    if games is None:
        games = sync.snapshot(state.store, user, speed, int(limit), time.time())["games"]
        for old in [k for k in state.datasets if k[0] == key]:
            del state.datasets[old]
    state.datasets[identity] = games
    state.datasets.move_to_end(identity)
    while len(state.datasets) > MAX_DATASETS:
        state.datasets.popitem(last=False)
    return games, identity


def _source(state, source):
    """Games come from the library (live data) or from the request (file import)."""
    if not isinstance(source, dict):
        raise RequestError("badRequest", "Specify the games to analyze.", 400)
    games = source.get("games")
    if games is None:
        hit = _stored(state, source.get("key"))
        if hit is None:
            raise RequestError("expired", "The loaded games expired. Analyze the player again.", 410)
        return hit
    if not isinstance(games, list) or len(games) > MAX_IMPORTED_GAMES:
        raise RequestError("badRequest", f"Send a list of up to {MAX_IMPORTED_GAMES} games.", 400)
    return games, None


@app.post("/api/report")
async def get_report(request: Request):
    try:
        data = await _read_json(request, 2 * MAX_BYTES)
        state = request.app.state
        kind, options = data.get("kind"), data.get("options") or {}
        games, identity = await asyncio.to_thread(_source, state, data.get("source"))
        other, other_identity, other_name = None, None, data.get("otherUsername")
        if kind in ("compare", "meetings"):
            other_games, other_identity = await asyncio.to_thread(_source, state, data.get("other"))
            other = (other_games, other_name)
        memo = None
        if identity and (kind not in ("compare", "meetings") or other_identity):
            # Hashed: the key must not grow with whatever the caller put in the options.
            memo = sha256(repr((kind, data.get("username"), sorted(options.items()),
                                identity, other_identity)).encode("utf-8", "surrogatepass")).digest()
            if memo in state.reports:
                state.reports.move_to_end(memo)
                return state.reports[memo]
        result = await asyncio.to_thread(build_report, kind, games, data.get("username"), options, other)
        if memo:
            state.reports[memo] = result
            while len(state.reports) > MAX_REPORTS:
                state.reports.popitem(last=False)
        return result
    except RequestError as error:
        return _error(error)
    except (ValueError, TypeError, AttributeError) as error:
        return _error(error, 400)


def _lab(state, data):
    """Chess Lab over datasets this server has downloaded (dist/engine/lab.py)."""
    sources = data.get("sources")
    if not isinstance(sources, list) or not 1 <= len(sources) <= lab.MAX_PLAYERS_CACHED:
        raise RequestError("badRequest", "Add players first.", 400)
    players = []
    for source in sources:
        if not isinstance(source, dict) or not isinstance(source.get("id"), str) \
                or not isinstance(source.get("username"), str):
            raise RequestError("badRequest", "Specify the games to analyze.", 400)
        games, identity = _source(state, source)
        players.append({"id": source["id"][:80], "name": source["username"][:30],
                        "rev": identity[1] if identity else None, "games": games})
    return lab.run(data.get("tool"), players, data.get("options"))


@app.post("/api/lab")
async def get_lab(request: Request):
    try:
        data = await _read_json(request, 2 * MAX_BYTES)
        async with request.app.state.lab_lock:      # the index is shared and not thread safe
            return await asyncio.to_thread(_lab, request.app.state, data)
    except RequestError as error:
        return _error(error)
    except (ValueError, TypeError, AttributeError, KeyError) as error:
        return _error(error, 400)


@app.post("/api/analyze")
async def get_analysis(request: Request):
    try:
        data = await _read_json(request, 2 * MAX_BYTES)
        games, _ = _source(request.app.state, {"games": data.get("games", "")})
        return await asyncio.to_thread(build_report, "analyze", games, data.get("username"), data)
    except RequestError as error:
        return _error(error)
    except ValueError as error:
        return _error(error, 400)


@app.post("/api/predict")
async def get_prediction(request: Request):
    try:
        data = await _read_json(request, 64 * 1024)
        model, options = data.get("model"), data.get("options")
        if not isinstance(model, dict) or not isinstance(options, dict):
            raise RequestError("badRequest", "Send the model and scenario parameters.", 400)
        return predict(model, options)
    except RequestError as error:
        return _error(error)


@app.post("/api/import")
async def get_import(request: Request):
    try:
        data = await _read_json(request, 2 * MAX_BYTES)
        return await asyncio.to_thread(parse_export, data.get("text"), data.get("username"),
                                       data.get("keepAll") is True)
    except RequestError as error:
        return _error(error)
    except ValueError as error:
        return _error(error, 400)


@app.middleware("http")
async def limit_heavy_requests(request: Request, call_next):
    """Parsing and reports cost memory and CPU, so only a few run at once."""
    if request.url.path not in HEAVY_PATHS:
        return await call_next(request)
    state = request.app.state
    if state.heavy >= MAX_HEAVY:
        return _error(AppError("busy", "The server is busy. Please try again in a minute."), 503)
    state.heavy += 1
    try:
        return await call_next(request)
    finally:
        state.heavy -= 1


@app.middleware("http")
async def revalidate_page(request: Request, call_next):
    """Browsers must not keep showing the page of an earlier version."""
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    if not request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-cache"
    return response


app.include_router(rooms)
@app.get("/survival")
def survival_page():
    """Static hosts serve survival.html here by themselves."""
    return FileResponse(ROOT / "dist" / "survival.html")


app.mount("/", StaticFiles(directory=ROOT / "dist", html=True), name="site")
