"""Identifies the engine sources, so a page can tell that an old server is still running."""

from hashlib import sha256
from pathlib import Path


def engine_id(folder=Path(__file__).parent):
    digest = sha256()
    for path in sorted(folder.glob("*.py")):
        digest.update(path.name.encode() + path.read_bytes().replace(b"\r\n", b"\n"))
    return digest.hexdigest()[:12]
