"""Validate App Store metadata against App Store Connect limits.

Layout follows fastlane deliver: <locale>/<field>.txt.
Run: python docs/release/appstore-metadata/check.py
"""

import pathlib
import sys

ROOT = pathlib.Path(__file__).parent

# Character limits from App Store Connect; keywords are limited in bytes.
CHAR_LIMITS = {
    "name": 30,
    "subtitle": 30,
    "promotional_text": 170,
    "description": 4000,
    "release_notes": 4000,
}
KEYWORD_BYTES = 100
REQUIRED = set(CHAR_LIMITS) | {"keywords"}
# Other mobile platforms must not be named in metadata (guideline 2.3.10).
FORBIDDEN = ("android", "google play")


def main() -> int:
    errors = []
    locales = sorted(p for p in ROOT.iterdir() if p.is_dir())
    for loc in locales:
        present = {p.stem for p in loc.glob("*.txt")}
        for missing in sorted(REQUIRED - present):
            errors.append(f"{loc.name}: missing {missing}.txt")
        for field in sorted(present & REQUIRED):
            text = (loc / f"{field}.txt").read_text(encoding="utf-8").strip()
            if not text:
                errors.append(f"{loc.name}/{field}: empty")
            if field == "keywords":
                size = len(text.encode("utf-8"))
                if size > KEYWORD_BYTES:
                    errors.append(f"{loc.name}/keywords: {size} bytes > {KEYWORD_BYTES}")
                words = [w.strip().lower() for w in text.split(",")]
                if "airqr" in words:
                    errors.append(f"{loc.name}/keywords: repeats the app name")
                if len(words) != len(set(words)):
                    errors.append(f"{loc.name}/keywords: duplicate keyword")
            else:
                limit = CHAR_LIMITS[field]
                if len(text) > limit:
                    errors.append(f"{loc.name}/{field}: {len(text)} chars > {limit}")
            lowered = text.lower()
            for word in FORBIDDEN:
                if word in lowered:
                    errors.append(f"{loc.name}/{field}: mentions '{word}'")
    for line in errors:
        print("FAIL", line)
    print(f"{len(locales)} locales checked, {len(errors)} problem(s)")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
