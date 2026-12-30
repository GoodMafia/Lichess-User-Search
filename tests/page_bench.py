"""The built page in a real browser with the real Python engine, but without Pyodide, a server or a network.

The page runs exactly as on GitHub Pages. Only two things are replaced: the web worker hands its
messages to ``call_engine`` in this process, and Lichess answers come from recorded or synthetic games.
"""

import functools
import http.server
import json
from pathlib import Path
import threading
from urllib.parse import parse_qsl, urlsplit

from dist.engine.browser import call_engine

DIST = Path(__file__).resolve().parents[1] / "dist"
CORS = {"Access-Control-Allow-Origin": "*"}
WORKER = """window.Worker = class { constructor() { this.onmessage = null; }
  postMessage(m) {
    if (m.method === 'ready') return setTimeout(() => this.onmessage?.({ data: { id: m.id, value: true } }), 5);
    fetch('/__engine', { method: 'POST', body: JSON.stringify(m) }).then((r) => r.json()).then((d) => this.onmessage?.({ data: d }));
  }
  terminate() { this.onmessage = null; } };"""
LOCK = threading.Lock()


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        message = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        with LOCK:
            answer = json.loads(call_engine(message["method"], json.dumps(message["args"])))
        body = json.dumps({"id": message["id"], **answer}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def serve():
    # Each suite simulates a fresh worker, sometimes with different histories
    # for the same username. Never reuse a previous suite's downloaded games.
    with LOCK:
        call_engine("forget", "[]")
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=str(DIST)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, f"http://127.0.0.1:{server.server_address[1]}/"


class Lichess:
    """``players``: lower-case name -> games, newest first. An unknown name answers 404."""

    def __init__(self, players):
        self.players, self.calls, self.status = players, [], 200
        self.meetings = []     # games between players of a comparison, newest first
        self.total = None      # what Lichess counts; None: as many as there are meetings
        self.broken = ()       # kinds of requests about two players that fail: "crosstable", "vs"

    def __call__(self, route):
        url = urlsplit(route.request.url)
        self.calls.append(url.path)
        name = url.path.rsplit("/", 1)[1]
        games = self.players.get(name.lower())
        if self.status != 200:
            return route.fulfill(status=self.status, headers=CORS)
        query = dict(parse_qsl(url.query))
        kind = "crosstable" if url.path.startswith("/api/crosstable/") else "vs" if "vs" in query else ""
        if kind in self.broken:
            return route.fulfill(status=500, headers=CORS)
        pair = url.path.split("/")[-2:] if kind == "crosstable" else (name, query.get("vs", ""))
        pair = {part.lower() for part in pair}
        meetings = [g for g in self.meetings if {p["user"]["id"] for p in g["players"].values()} == pair]
        if kind == "crosstable":
            points = dict.fromkeys(pair, 0)
            for game in meetings:
                for color, player in game["players"].items():
                    points[player["user"]["id"]] += 0.5 if "winner" not in game else game["winner"] == color
            return route.fulfill(json={"users": points, "nbGames": len(meetings) if self.total is None else self.total}, headers=CORS)
        if kind == "vs":
            self.calls[-1] += "?vs"
            return route.fulfill(body="".join(json.dumps(g) + "\n" for g in meetings[:int(query["max"])]),
                                 content_type="application/x-ndjson", headers=CORS)
        if games is None:
            return route.fulfill(status=404, headers=CORS)
        if url.path.startswith("/api/user/"):
            real = next((p["user"]["name"] for g in games for p in g["players"].values()
                         if p["user"]["id"] == name.lower()), name)
            perfs = {s: {"games": sum(g["speed"] == s for g in games), "rating": 1500} for s in {g["speed"] for g in games}}
            return route.fulfill(json={"id": name.lower(), "username": real, "perfs": perfs,
                                       "count": {"all": len(games), "rated": len(games)}}, headers=CORS)
        speeds = query["perfType"].split(",")
        found = [g for g in games if g["speed"] in speeds
                 and int(query.get("since", 0)) <= g["createdAt"] <= int(query.get("until", 10 ** 15))]
        route.fulfill(body="".join(json.dumps(g) + "\n" for g in found[:int(query["max"])]),
                      content_type="application/x-ndjson", headers=CORS)


def open_page(browser, players, *, width=1280, height=850, language="en", theme="dark", mode="simple", chesscom=None,
              **options):
    context = browser.new_context(viewport={"width": width, "height": height}, accept_downloads=True, **options)
    lichess = Lichess(players)
    context.route("https://lichess.org/**", lichess)
    context.route("https://api.chess.com/**", chesscom or (lambda route: route.abort()))
    context.route("https://cdn.jsdelivr.net/**", lambda route: route.abort())
    settings = {"lda-language": language, "lda-theme": theme, "lda-mode": mode}
    context.add_init_script(WORKER + f"for (const [k, v] of Object.entries({json.dumps(settings)}))"
                                     " localStorage.getItem(k) ?? localStorage.setItem(k, v);")
    page = context.new_page()
    page.errors = []
    page.on("pageerror", lambda error: page.errors.append(str(error)))
    return page, lichess


def set_mode(page, mode):
    """Below 1101 px the two buttons are in a menu."""
    if page.is_visible("#mode-menu"):
        page.click("#mode-menu")
    page.click(f"[data-mode={mode}]")


def open_tab(page, tab):
    """The sections are a board of nine squares; below 1101 px it opens from the bar at the bottom."""
    if page.is_visible("#nav-toggle") and page.get_attribute("#nav-toggle", "aria-expanded") == "false":
        page.click("#nav-toggle")
    page.click(f"[data-tab={tab}]")
