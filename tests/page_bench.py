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
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=str(DIST)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, f"http://127.0.0.1:{server.server_address[1]}/"


class Lichess:
    """``players``: lower-case name -> games, newest first. An unknown name answers 404."""

    def __init__(self, players):
        self.players, self.calls, self.status = players, [], 200

    def __call__(self, route):
        url = urlsplit(route.request.url)
        self.calls.append(url.path)
        name = url.path.rsplit("/", 1)[1]
        games = self.players.get(name.lower())
        if self.status != 200:
            return route.fulfill(status=self.status, headers=CORS)
        if url.path.startswith("/api/crosstable/"):
            return route.fulfill(json={"users": {}, "nbGames": 0}, headers=CORS)
        if games is None:
            return route.fulfill(status=404, headers=CORS)
        if url.path.startswith("/api/user/"):
            real = next((p["user"]["name"] for g in games for p in g["players"].values()
                         if p["user"]["id"] == name.lower()), name)
            perfs = {s: {"games": sum(g["speed"] == s for g in games), "rating": 1500} for s in {g["speed"] for g in games}}
            return route.fulfill(json={"id": name.lower(), "username": real, "perfs": perfs,
                                       "count": {"all": len(games), "rated": len(games)}}, headers=CORS)
        query = dict(parse_qsl(url.query))
        speeds = query["perfType"].split(",")
        found = [g for g in games if g["speed"] in speeds
                 and int(query.get("since", 0)) <= g["createdAt"] <= int(query.get("until", 10 ** 15))]
        route.fulfill(body="".join(json.dumps(g) + "\n" for g in found[:int(query["max"])]),
                      content_type="application/x-ndjson", headers=CORS)


def open_page(browser, players, *, width=1280, height=850, language="en", theme="dark", mode="simple", **options):
    context = browser.new_context(viewport={"width": width, "height": height}, accept_downloads=True, **options)
    lichess = Lichess(players)
    context.route("https://lichess.org/**", lichess)
    context.route("https://cdn.jsdelivr.net/**", lambda route: route.abort())
    settings = {"lda-language": language, "lda-theme": theme, "lda-mode": mode}
    context.add_init_script(WORKER + f"for (const [k, v] of Object.entries({json.dumps(settings)}))"
                                     " localStorage.getItem(k) ?? localStorage.setItem(k, v);")
    page = context.new_page()
    page.errors = []
    page.on("pageerror", lambda error: page.errors.append(str(error)))
    return page, lichess


def open_tab(page, tab):
    """Below 1001 px the sections are in a menu that opens by a press."""
    if page.is_visible("#nav-toggle"):
        page.click("#nav-toggle")
    page.click(f"[data-tab={tab}]")
    page.mouse.move(page.viewport_size["width"] - 40, 400)  # the menu closes when the pointer leaves
