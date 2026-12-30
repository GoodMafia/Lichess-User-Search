"""Run python -m tools.package_sites to create the two static site archives."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
from tools.build import DIST, build, read, social_page


def package(output):
    page = build()
    if page != read(DIST / 'index.html') or social_page(page, 'sv') != read(DIST / 'survival.html'):
        raise RuntimeError('Run python tools/build.py first')
    for label, home in [('Main', page), ('Lab', social_page(page, 'lab'))]:
        target = output / f'ChessPixels-{label}-Deploy.zip'
        with ZipFile(target, 'w', ZIP_DEFLATED, compresslevel=9) as archive:
            archive.writestr('index.html', home)
            for file in sorted(DIST.rglob('*')):
                name = file.relative_to(DIST)
                if not file.is_file() or str(name) == 'index.html' or file.suffix in ('.log', '.pyc', '.sqlite'):
                    continue
                if any(part.startswith('.') or part == '__pycache__' for part in name.parts):
                    continue
                archive.write(file, name)
        print(target)


if __name__ == '__main__':
    package(Path.cwd())
