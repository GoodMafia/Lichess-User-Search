"""Bundle the frontend and Python engine into the single file dist/index.html.

The result works both from the FastAPI server and when opened directly.
Run after editing anything under web/, dist/script, dist/style or dist/engine:

    python tools/build.py
"""

import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from dist.engine.version import engine_id  # noqa: E402
DIST = ROOT / "dist"
ENGINE = ("schema", "ingest", "sync", "forecast", "features", "insights", "analytics", "dna", "wrapped", "scout",
          "matchup", "compare", "reports", "browser")
SCRIPTS = ("script/i18n.js", "engine/cache.js", "engine/index.js", "script/share.js", "script/tips.js", "script/select.js", "script/matchup.js", "script/insights.js", "script/simple.js", "script/views.js", "script/links.js", "script/scout.js", "script/script.js")


def read(path):
    return path.read_text(encoding="utf-8")


def inline(value):
    """JSON that cannot terminate the surrounding <script> element."""
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")


def build():
    sources = {f"{name}.py": read(DIST / "engine" / f"{name}.py") for name in ENGINE}
    worker = f"const source = {inline(sources)};\n" + read(DIST / "engine" / "worker.js")
    script = "\n".join([
        f"const ENGINE_ID = {inline(engine_id())};",
        f"const PYTHON_WORKER_SOURCE = {inline(worker)};",
        f"const SAMPLE_DATA = {inline(json.loads(read(DIST / 'data' / 'sample.json')))};",
        *(read(DIST / name) for name in SCRIPTS),
    ])
    styles = read(DIST / "fonts" / "fonts.css").replace("url(./", "url(./fonts/").replace(
        "url(./fonts/fonts/", "url(./fonts/") + read(DIST / "style" / "style.css")
    page = read(ROOT / "web" / "template.html")
    return page.replace("/*STYLES*/", styles).replace("/*SCRIPT*/", script)


if __name__ == "__main__":
    (DIST / "index.html").write_text(build(), encoding="utf-8", newline="\n")
    print("Wrote dist/index.html")
