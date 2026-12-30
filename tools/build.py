"""Bundle the frontend and Python engine into the single file dist/index.html.

The result works both from the FastAPI server and when opened directly.
Run after editing anything under web/, dist/script, dist/style or dist/engine:

    python tools/build.py

It also writes dist/version.json, so that a page kept by a browser notices an update.
"""

import hashlib
import re
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from dist.engine.version import engine_id  # noqa: E402
DIST = ROOT / "dist"
ENGINE = ("schema", "ingest", "sync", "chesscom", "forecast", "features", "mistakes", "insights", "analytics", "dna", "wrapped", "scout",
          "matchup", "rivalry", "tree", "coach", "compare", "reports", "lab", "browser")
SCRIPTS = ("script/i18n.js", "script/analytics.js", "engine/cache.js", "engine/index.js", "script/share.js", "script/tips.js", "script/select.js", "script/matchup.js", "script/insights.js", "script/simple.js", "script/chart.js", "script/field.js", "script/views.js", "script/compare.js", "script/tree.js", "script/coach.js", "script/story.js", "script/identity.js", "script/evolution.js", "script/links.js", "script/scout.js", "script/labloader.js", "script/script.js", "script/navigation.js", "script/version.js")


def read(path):
    return path.read_text(encoding="utf-8")


def inline(value):
    """JSON that cannot terminate the surrounding <script> element."""
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")


def lab_id():
    """Chess Lab's files are loaded on demand; a change in them must change the build."""
    files = sorted((DIST / "lab").glob("*"))
    return hashlib.sha256(b"".join(p.read_bytes().replace(b"\r\n", b"\n") for p in files if p.is_file())).hexdigest()[:12]


def build():
    sources = {f"{name}.py": read(DIST / "engine" / f"{name}.py") for name in ENGINE}
    worker = f"const source = {inline(sources)};\n" + read(DIST / "engine" / "worker.js")
    script = "\n".join([
        "const BUILD_ID = '/*BUILD*/';",
        f"const LAB_ID = {inline(lab_id())};",
        f"const ENGINE_ID = {inline(engine_id())};",
        f"const PYTHON_WORKER_SOURCE = {inline(worker)};",
        f"const EXAMPLE_DNA = {inline(json.loads(read(DIST / 'data' / 'example.json')))};",
        f"const SAMPLE_DATA = {inline(json.loads(read(DIST / 'data' / 'sample.json')))};",
        *(read(DIST / name) for name in SCRIPTS),
    ])
    styles = read(DIST / "fonts" / "fonts.css").replace("url(./", "url(./fonts/").replace(
        "url(./fonts/fonts/", "url(./fonts/") + read(DIST / "style" / "style.css")
    page = read(ROOT / "web" / "template.html")
    page = page.replace("/*STYLES*/", styles).replace("/*SCRIPT*/", script)
    return page.replace("/*BUILD*/", build_id(page))


def build_id(page):
    """Changes with any change of the page (dist/script/version.js compares it)."""
    return hashlib.sha256(page.encode("utf-8")).hexdigest()[:12]


def social_page(page, section):
    """Make the right metadata visible even to crawlers that never run the site's JS."""
    if section not in ('lab', 'sv'):
        raise ValueError(section)
    head, rest = page.split('    <!-- Both domains', 1)
    # Read the same titles and descriptions used for client-side navigation.
    line = next(row for row in rest.splitlines() if row.strip().startswith(f'if({section}){{'))
    title, description = re.search(r"title='([^']+)';text='([^']+)'", line).groups()
    head = re.sub(r'<title>.*?</title>', f'<title>{title}</title>', head)
    for attr, text in [('name="description"', description), ('property="og:title"', title),
                       ('property="og:description"', description)]:
        head = re.sub(f'<meta {attr} content="[^"]+" />', f'<meta {attr} content="{text}" />', head)
    head = head.replace('/img/og.png?', '/img/og-lab.png?')
    return head + '    <!-- Both domains' + rest


if __name__ == "__main__":
    text = build()
    (DIST / "index.html").write_text(text, encoding="utf-8", newline="\n")
    # Same bundle, static preview for /survival.
    (DIST / "survival.html").write_text(social_page(text, "sv"), encoding="utf-8", newline="\n")
    build_name = text.split("const BUILD_ID = '", 1)[1][:12]
    (DIST / "version.json").write_text(json.dumps({"build": build_name}) + "\n", encoding="utf-8", newline="\n")
    print(f"Wrote dist/index.html and dist/version.json, build {build_name}")
