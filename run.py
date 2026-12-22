"""Launch a private local Lichess Data Analyzer instance and open the desktop browser."""
import socket
import threading
import webbrowser

import uvicorn


def open_when_ready(host, port):
    import time
    for _ in range(75):
        try:
            with socket.create_connection((host, port), timeout=0.2):
                webbrowser.open(f"http://{host}:{port}/")
                return
        except OSError:
            time.sleep(0.2)


if __name__ == "__main__":
    host = "127.0.0.1"
    with socket.socket() as s:
        s.bind((host, 0))
        port = s.getsockname()[1]
        s.listen()
        threading.Thread(target=open_when_ready, args=(host, port), daemon=True).start()
        server = uvicorn.Server(uvicorn.Config("server.app:app", host=host, port=port))
        print(f"Lichess Data Analyzer   http://{host}:{port}/   Ctrl+C to stop", flush=True)
        server.run(sockets=[s])
