"""The English and Russian dictionaries are complete. Needs Node.js (skipped without it)."""

import json
from pathlib import Path
import re
import shutil
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
NODE = shutil.which("node")
RUN = """
const vm = require('vm'), fs = require('fs');
const store = JSON.parse(process.argv[2]);
const context = { localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = v) }, Intl };
vm.createContext(context);
vm.runInContext(fs.readFileSync(process.argv[1], 'utf8') + ';out = eval(' + JSON.stringify(process.argv[3]) + ')', context);
process.stdout.write(JSON.stringify(context.out));
"""


def js(expression, store=None):
    done = subprocess.run(
        [NODE, "-e", RUN, str(ROOT / "dist/script/i18n.js"), json.dumps(store or {}), expression],
        capture_output=True, text=True, encoding="utf-8", check=True)
    return json.loads(done.stdout)


def sources(*patterns):
    return "\n".join(p.read_text(encoding="utf-8") for pattern in patterns for p in sorted(ROOT.glob(pattern))
                     if p.name not in ("i18n.js", "index.html"))


def placeholders(value):
    text = " ".join(value.values()) if isinstance(value, dict) else value
    return set(re.findall(r"\{(\w+)\}", text))


@unittest.skipUnless(NODE, "Node.js is not installed")
class DictionaryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.words = js("I18N")
        cls.en, cls.ru = cls.words["en"], cls.words["ru"]

    def test_same_keys_and_placeholders(self):
        self.assertEqual(set(self.en), set(self.ru))
        for key in self.en:
            self.assertEqual(placeholders(self.en[key]), placeholders(self.ru[key]), key)
            self.assertEqual(isinstance(self.en[key], dict), isinstance(self.ru[key], dict), key)
            if isinstance(self.ru[key], dict):
                self.assertEqual(set(self.ru[key]), {"one", "few", "many", "other"}, key)

    def test_no_mixed_languages(self):
        allowed = {"Lichess", "ChessPixels", "Lab", "Data", "Analyzer", "Wrapped", "PGN", "NDJSON", "JSON", "PNG", "ECO", "UTC", "Random",
                   "Forest", "CatBoost", "Reddit", "Discord", "Telegram", "Python", "python", "chess", "Pyodide", "CDN", "games", "exp", "n", "V", "UTF", "Ctrl", "C",
                   "E", "Glicko", "Chess", "Rivalry", "com", "MIT",
                   "d", "e"}  # E: the expected score in the forecast formula
        for key, value in self.ru.items():
            text = " ".join(value.values()) if isinstance(value, dict) else value
            text = re.sub(r"\{\w+\}", "", text)
            text = re.sub(r"\b[a-h][1-8]\b", "", text)  # square names are chess notation, not English
            self.assertFalse(set(re.findall(r"[A-Za-z]+", text)) - allowed, key)
        for key, value in self.en.items():
            self.assertNotRegex(json.dumps(value, ensure_ascii=False), "[А-Яа-яЁё]", key)

    def test_every_used_key_exists(self):
        code = sources("dist/script/*.js", "dist/engine/index.js", "web/template.html")
        used = set(re.findall(r"""\bt\(\s*'([\w.]+[\w])'""", code))
        used |= set(re.findall(r"""data-i18n(?:-placeholder|-aria)?="([\w.]+)\"""", code))
        self.assertGreater(len(used), 200)
        self.assertFalse(used - set(self.en))

    def test_every_error_code_is_translated(self):
        code = sources("dist/engine/*.py", "server/*.py", "dist/engine/index.js", "dist/engine/worker.js", "dist/script/*.js")
        codes = set(re.findall(r"""(?:AppError|RequestError)\(\s*["'](\w+)["']""", code))
        codes |= set(re.findall(r"""\b(?:fail|stopWorker)\('(\w+)'""", code))
        codes |= set(re.findall(r"""(?:state, |bad_profile = )\("(\w+)",""", code))  # (code, message) pairs
        codes |= set(re.findall(r"""code: '(\w+)'""", code))
        self.assertGreater(len(codes), 30)
        self.assertFalse({c for c in codes if "error." + c not in self.en})

    def test_engine_codes_are_translated(self):
        needed = []
        for key in ("aggression", "tactical", "diversity", "longGames", "endgameReach",
                    "winRate", "endgame", "progression", "consistency"):
            needed += [f"metric.{key}"] + [f"tip.{key}.{s}" for s in ("what", "how", "high", "limits", "method")]
        needed += [f"part.{k}" for k in ("forcing", "checks", "opposite", "density", "long", "effective",
                                         "reach", "wins", "delta", "change")]
        for key in ("tactician", "strategist", "marathon", "explorer", "balanced"):
            needed += [f"archetype.{key}", f"archetype.{key}.text"]
            needed += [f"archetype.{key}.formula"] if key != "balanced" else []
        for key in ("activeDays", "dailyStreak", "busiestDay", "topWin", "upset", "fastestMate"):
            needed.append(f"achievement.{key}")
        needed += ["note.noChess", "variability.chance", "variability.more"]
        needed += [f"dna.endgame.{k}" for k in ("above", "below", "chance")]
        needed += [f"length.{k}" for k in ("le20", "21to40", "41to60", "gt60")]
        needed += [f"dna.subject.{k}" for k in ("white", "black", "endgame", "timeLosses")]
        needed += [f"style.{k}{s}" for k in ("decision", "notEnough", "active", "castling") for s in ("", ".text")]
        needed += [f"style.metric.{k}" for k in ("forcing", "check", "castled", "timeTrouble", "saved")]
        needed += [f"level.{k}" for k in ("confirmed", "preliminary", "descriptive")]
        needed += [f"find.{level}.{side}" for level in ("confirmed", "preliminary") for side in ("above", "below")]
        for key in ("diversity", "longGames", "endgameReach", "aggression"):
            needed += [f"trait.{key}", f"trait.unit.{key}", f"trait.text.{key}"]
        needed += [f"matchup.color.{k}" for k in ("white", "black", "random")]
        self.assertFalse(set(needed) - set(self.en))

    def test_language_default_choice_and_plurals(self):
        self.assertEqual(js("language"), "en")
        self.assertEqual(js("language", {"lda-language": "ru"}), "ru")
        self.assertEqual(js("language", {"lda-language": "de"}), "en")
        self.assertEqual(js("setLanguage('ru'), localStorage.getItem('lda-language')"), "ru")
        ru = {"lda-language": "ru"}
        self.assertEqual(js("[1, 2, 5, 21].map((count) => t('common.games', { count }))", ru),
                         ["1 партия", "2 партии", "5 партий", "21 партия"])
        self.assertEqual(js("t('common.games', { count: 1 })"), "1 game")
        self.assertEqual(js("[num(1234.5), openingName('Sicilian Defense'), openingName('Unknown Line')]", ru),
                         ["1\u00a0234,5", "Сицилианская защита", "Unknown Line"])


if __name__ == "__main__":
    unittest.main()
