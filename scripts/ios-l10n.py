#!/usr/bin/env python3
"""Localization of the native app (String Catalogs, German source, English).

  scripts/ios-l10n.py export OUT.json     all texts Xcode extracts (xcodebuild -exportLocalizations)
                                          with the catalog they belong to and the current English text
  scripts/ios-l10n.py todo OUT.json       only texts without an English translation (to translate)
  scripts/ios-l10n.py merge IN.json...    writes translations into the .xcstrings files
  scripts/ios-l10n.py check               exit 1 if any extracted text lacks English (CI/release check)

Translation file format (IN.json): a list of objects
  {"catalog": "Finanzbear/Resources/Localizable.xcstrings", "key": "%lld Buchungen",
   "en": "%lld bookings"}
or with plural forms (the key has exactly one %lld/%ld/%d count):
  {"catalog": …, "key": "%lld Buchungen",
   "en": {"one": "%lld booking", "other": "%lld bookings"},
   "de": {"one": "%lld Buchung", "other": "%lld Buchungen"}}      (de optional: German plural fix)
Keys absent from a catalog are added (extractionState "manual" is not set: Xcode keeps them).
"""
import json
import os
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET

IOS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "apps", "ios")
NS = {"x": "urn:oasis:names:tc:xliff:document:1.2"}


def export_units():
    out = tempfile.mkdtemp(prefix="fb-l10n-")
    subprocess.run(
        ["xcodebuild", "-exportLocalizations", "-project", "Finanzbear.xcodeproj", "-localizationPath", out, "-exportLanguage", "en", "-sdk", "iphonesimulator"],
        cwd=IOS, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    xliff = os.path.join(out, "en.xcloc", "Localized Contents", "en.xliff")
    root = ET.parse(xliff).getroot()
    units = []
    for f in root.findall("x:file", NS):
        catalog = f.get("original")
        for u in f.iter("{urn:oasis:names:tc:xliff:document:1.2}trans-unit"):
            src = u.find("x:source", NS)
            tgt = u.find("x:target", NS)
            note = u.find("x:note", NS)
            uid = u.get("id")
            if "|==|" in uid:  # existing plural variation unit
                continue
            units.append({
                "catalog": catalog,
                "key": uid,
                "source": src.text if src is not None else "",
                "en": tgt.text if tgt is not None and tgt.get("state") in ("translated", "final", "signed-off") else None,
                "note": (note.text or "").strip() if note is not None else "",
            })
    return units


def load(catalog):
    path = os.path.join(IOS, catalog)
    if os.path.exists(path):
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    return {"sourceLanguage": "de", "strings": {}, "version": "1.0"}


def save(catalog, data):
    path = os.path.join(IOS, catalog)
    with open(path, "w", encoding="utf-8") as fh:
        # Xcode's own layout: 2-space indent with " : " separators.
        fh.write(json.dumps(data, ensure_ascii=False, indent=2, separators=(",", " : "), sort_keys=True) + "\n")


def unit(value):
    return {"stringUnit": {"state": "translated", "value": value}}


def loc(spec):
    if isinstance(spec, str):
        return unit(spec)
    return {"variations": {"plural": {k: unit(v) for k, v in spec.items()}}}


SPEC = re.compile(r"%(?:\d+\$)?(?:lld|ld|d|@|lf|f|\.\df|\.\dlf)")


def check(key, value):
    specs = lambda s: sorted(SPEC.findall(s))
    vals = [value] if isinstance(value, str) else list(value.values())
    for v in vals:
        if specs(re.sub(r"%\d+\$", "%", v)) != specs(re.sub(r"%\d+\$", "%", key)):
            raise SystemExit(f"Format specifiers differ: {key!r} → {v!r}")


def merge(files):
    by_catalog = {}
    for path in files:
        with open(path, encoding="utf-8") as fh:
            by_catalog_items = json.load(fh)
        for item in by_catalog_items:
            by_catalog.setdefault(item["catalog"], []).append(item)
    n = 0
    for catalog, items in by_catalog.items():
        data = load(catalog)
        strings = data.setdefault("strings", {})
        for item in items:
            key = item["key"]
            entry = strings.setdefault(key, {})
            locs = entry.setdefault("localizations", {})
            if item.get("en") is not None:
                check(key, item["en"])
                locs["en"] = loc(item["en"])
                n += 1
            if item.get("de") is not None:
                check(key, item["de"])
                locs["de"] = loc(item["de"])
        save(catalog, data)
    print(f"{n} English texts written")


def main():
    if len(sys.argv) < 2 or (sys.argv[1] != "check" and len(sys.argv) < 3):
        raise SystemExit(__doc__)
    cmd = sys.argv[1]
    if cmd in ("export", "todo"):
        units = export_units()
        if cmd == "todo":
            units = [u for u in units if not u["en"] and (u["source"] or "").strip() and u["key"] not in ("CFBundleDisplayName", "CFBundleName")]
        with open(sys.argv[2], "w", encoding="utf-8") as fh:
            json.dump(units, fh, ensure_ascii=False, indent=1)
        print(f"{len(units)} texts → {sys.argv[2]}")
    elif cmd == "check":
        todo = [u for u in export_units() if not u["en"] and (u["source"] or "").strip() and u["key"] not in ("CFBundleDisplayName", "CFBundleName") and "AppShortcuts" not in u["catalog"]]
        for u in todo[:20]:
            print(f"fehlt: {u['catalog']}: {u['key']}")
        print(f"{len(todo)} Texte ohne Englisch")
        sys.exit(1 if todo else 0)
    elif cmd == "merge":
        merge(sys.argv[2:])
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main()
