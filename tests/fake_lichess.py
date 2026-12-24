"""A Lichess stand-in for tests: paginated export with injectable failures. No network."""

import json

import httpx

from tests.synthetic import make_games


class Broken(httpx.AsyncByteStream):
    """Sends ``lines`` and then fails the way a dropped or stalled connection does."""

    def __init__(self, lines, error):
        self.lines, self.error = lines, error

    async def __aiter__(self):
        for line in self.lines:
            yield line.encode() + b"\n"
        yield b'{"id":"cut'
        raise self.error("broken stream")


class FakeLichess:
    def __init__(self, count=600, speeds=("blitz", "blitz", "rapid", "bullet")):
        self.count, self.speeds = count, speeds
        self.histories = {}
        self.calls = []       # export requests
        self.profile_calls = 0
        self.failures = []    # consumed one per export request: status code, or (games, exception class)
        self.status = 200     # for every request

    def history(self, name):
        """Oldest first."""
        key = name.lower()
        if key not in self.histories:
            self.histories[key] = make_games(name, self.count, speeds=self.speeds)
        return self.histories[key]

    def add_games(self, name, count):
        """Games played after everything already in the history."""
        history = self.history(name)
        more = make_games(name, count, seed=99, speeds=self.speeds, start=history[-1]["createdAt"] + 60_000)
        for index, game in enumerate(more, len(history)):
            game["id"] = f"new{index:05d}"
        history.extend(more)

    def select(self, name, params):
        speeds = set(params["perfType"].split(","))
        games = [g for g in self.history(name) if g["speed"] in speeds
                 and int(params.get("since", 0)) <= g["createdAt"] <= int(params.get("until", 10 ** 15))]
        return games[::-1][:int(params["max"])]

    def __call__(self, request):
        path = request.url.path
        if self.status != 200:
            return httpx.Response(self.status)
        if path.startswith("/api/user/"):
            self.profile_calls += 1
            name = path.rsplit("/", 1)[1]
            games = self.history(name)
            perfs = {s: {"games": sum(g["speed"] == s for g in games), "rating": 1500} for s in set(self.speeds)}
            return httpx.Response(200, json={"id": name.lower(), "username": name, "perfs": perfs,
                                             "count": {"all": len(games), "rated": len(games)}})
        if path.startswith("/api/games/user/"):
            params = dict(request.url.params)
            if "vs" in params:      # the games of two players against each other
                rival = params["vs"].lower()
                found = [g for g in self.history(path.rsplit("/", 1)[1])
                         if any(p["user"]["id"] == rival for p in g["players"].values())]
                return httpx.Response(200, text="".join(json.dumps(g) + "\n" for g in found[::-1][:int(params["max"])]))
            self.calls.append(params)
            lines = [json.dumps(g) for g in self.select(path.rsplit("/", 1)[1], params)]
            if self.failures:
                failure = self.failures.pop(0)
                if isinstance(failure, int):
                    return httpx.Response(failure)
                if failure is not None:
                    keep, error = failure
                    return httpx.Response(200, stream=Broken(lines[:keep], error))
            return httpx.Response(200, text="".join(line + "\n" for line in lines))
        return httpx.Response(200, json={"users": {"alpha": 1, "beta": 2}, "nbGames": 3})
