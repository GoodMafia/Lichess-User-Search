"""Quiz rooms for Chess Lab's streamer mode: in memory, no accounts, gone after a few hours.

A host creates a room and sends rounds; viewers join with a name and vote. The
right answer stays on the server until it is revealed or time runs out. Requests
are plain-text JSON and answers allow any origin, so the page published on GitHub
Pages can use a room server hosted elsewhere; no cookies are involved.
"""

import json
import re
import secrets
import time

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

router = APIRouter(prefix="/api/rooms")
ROOMS = {}
TTL = 3 * 3600
MAX_ROOMS = 200
MAX_PLAYERS = 200
MAX_BODY = 4096
ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
FEN = re.compile(r"[pnbrqkPNBRQK1-8/]{15,90}")
UCI = re.compile(r"[a-h][1-8][a-h][1-8][qrbn]?")
ACCOUNT = re.compile(r"[A-Za-z0-9_-]{2,30}")
clock = time.monotonic


class RoomError(Exception):
    def __init__(self, code, status=400):
        super().__init__(code)
        self.code, self.status = code, status


def _answer(data, status=200):
    return JSONResponse(data, status_code=status,
                        headers={"Access-Control-Allow-Origin": "*", "Cache-Control": "no-store"})


async def _body(request):
    body = b""
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_BODY:
            raise RoomError("badRequest", 413)
    try:
        data = json.loads(body or b"{}")
    except (ValueError, RecursionError):
        raise RoomError("badRequest") from None
    if not isinstance(data, dict):
        raise RoomError("badRequest")
    return data


def _text(value, limit):
    if not isinstance(value, str):
        return ""
    return " ".join("".join(c for c in value if c.isprintable()).split())[:limit]


def _sweep():
    now = clock()
    for code in [c for c, room in ROOMS.items() if now - room["used"] > TTL]:
        del ROOMS[code]


def _room(code):
    room = ROOMS.get(code.upper())
    if room is None or clock() - room["used"] > TTL:
        raise RoomError("labRoom", 404)
    room["used"] = clock()
    return room


def _host(room, data):
    if not secrets.compare_digest(str(data.get("host", "")).encode(), room["host"].encode()):
        raise RoomError("badRequest", 403)


def _reveal(room):
    """Close the round and give the points: 100, and up to 100 more for speed."""
    if room["phase"] != "question":
        return
    question = room["question"]
    for player in room["players"].values():
        vote = player["vote"]
        player["gain"] = 0
        if vote and vote[0] == question["answer"]:
            left = max(0.0, question["deadline"] - vote[1])
            player["gain"] = 100 + round(100 * left / question["seconds"])
            player["score"] += player["gain"]
    room["phase"] = "revealed"


def _state(room, token="", host=False):
    if room["phase"] == "question" and clock() >= room["question"]["deadline"]:
        _reveal(room)
    question = room["question"]
    shown = None
    if question:
        shown = {k: question[k] for k in ("fen", "last", "side", "san", "move", "options", "seconds")}
        shown["left"] = max(0, round(question["deadline"] - clock())) if room["phase"] == "question" else 0
    players = sorted(room["players"].values(), key=lambda p: (-p["score"], p["name"]))
    you = room["players"].get(token)
    state = {"phase": room["phase"], "round": room["round"], "question": shown,
             "players": [{"name": p["name"], "score": p["score"], "gain": p.get("gain", 0),
                          "voted": bool(p["vote"]), **({"account": p["account"]} if host and p["account"] else {})}
                         for p in players[:100]],
             "count": len(players), "votes": sum(bool(p["vote"]) for p in players),
             "you": {"name": you["name"], "score": you["score"], "choice": you["vote"][0] if you["vote"] else None}
             if you else None}
    if question and room["phase"] in ("revealed", "over"):
        state["answer"] = question["answer"]
        tally = [0] * len(question["options"])
        for p in players:
            if p["vote"]:
                tally[p["vote"][0]] += 1
        state["tally"] = tally
    return state


def _guard(handler):
    async def run(request: Request, code: str = ""):
        try:
            return _answer(await handler(request, code))
        except RoomError as error:
            return _answer({"error": error.code, "code": error.code}, error.status)
    return run


async def _health(request, code):
    return {"rooms": True}


async def _create(request, code):
    await _body(request)
    _sweep()
    if len(ROOMS) >= MAX_ROOMS:
        raise RoomError("labRooms", 503)
    while True:
        code = "".join(secrets.choice(ALPHABET) for _ in range(6))
        if code not in ROOMS:
            break
    host = secrets.token_urlsafe(18)
    ROOMS[code] = {"host": host, "used": clock(), "phase": "lobby", "round": 0, "question": None, "players": {}}
    return {"code": code, "host": host}


async def _join(request, code):
    room, data = _room(code), await _body(request)
    name = _text(data.get("name"), 20)
    if not name:
        raise RoomError("badRequest")
    if len(room["players"]) >= MAX_PLAYERS:
        raise RoomError("labRoomFull", 409)
    taken = {p["name"].casefold() for p in room["players"].values()}
    base, n = name, 2
    while name.casefold() in taken:
        name, n = f"{base} {n}", n + 1
    account = data.get("account")
    token = secrets.token_urlsafe(12)
    room["players"][token] = {"name": name, "score": 0, "vote": None,
                              "account": account if isinstance(account, str) and ACCOUNT.fullmatch(account) else None}
    return {"token": token, "name": name}


async def _read(request, code):
    room = _room(code)
    host = request.query_params.get("host", "")
    return _state(room, request.query_params.get("token", ""),
                  secrets.compare_digest(host.encode(), room["host"].encode()))


async def _round(request, code):
    room, data = _room(code), await _body(request)
    _host(room, data)
    q = data.get("question")
    q = q if isinstance(q, dict) else {}
    options = q.get("options")
    options = [_text(o, 30) for o in options] if isinstance(options, list) else []
    answer, seconds, last = q.get("answer"), q.get("seconds"), q.get("last")
    if (not isinstance(q.get("fen"), str) or not FEN.fullmatch(q["fen"]) or not 2 <= len(options) <= 4
            or not all(options) or type(answer) is not int or not 0 <= answer < len(options)
            or type(seconds) is not int or not 5 <= seconds <= 120 or q.get("side") not in ("white", "black")):
        raise RoomError("badRequest")
    room["round"] += 1
    room["phase"] = "question"
    room["question"] = {"fen": q["fen"], "last": last if isinstance(last, str) and UCI.fullmatch(last) else None,
                        "side": q["side"], "san": _text(q.get("san"), 10),
                        "move": q["move"] if type(q.get("move")) is int else 1,
                        "options": options, "answer": answer, "seconds": seconds, "deadline": clock() + seconds}
    for player in room["players"].values():
        player["vote"], player["gain"] = None, 0
    return _state(room, host=True)


async def _vote(request, code):
    room, data = _room(code), await _body(request)
    player = room["players"].get(data.get("token") if isinstance(data.get("token"), str) else "")
    if player is None:
        raise RoomError("badRequest", 403)
    _state(room)                                   # closes a round that has run out
    choice = data.get("choice")
    if room["phase"] != "question" or type(choice) is not int or not 0 <= choice < len(room["question"]["options"]):
        raise RoomError("badRequest", 409)
    player["vote"] = (choice, clock())
    return {"choice": choice}


async def _show(request, code):
    room, data = _room(code), await _body(request)
    _host(room, data)
    _reveal(room)
    if data.get("over"):
        room["phase"] = "over"
    return _state(room, host=True)


router.add_api_route("/health", _guard(_health), methods=["GET"])
router.add_api_route("", _guard(_create), methods=["POST"])
router.add_api_route("/{code}", _guard(_read), methods=["GET"])
router.add_api_route("/{code}/join", _guard(_join), methods=["POST"])
router.add_api_route("/{code}/round", _guard(_round), methods=["POST"])
router.add_api_route("/{code}/vote", _guard(_vote), methods=["POST"])
router.add_api_route("/{code}/reveal", _guard(_show), methods=["POST"])
