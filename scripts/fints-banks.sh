#!/usr/bin/env bash
# FinTS bank list for the app: BLZ → name, place, PIN/TAN address, from the institute list the
# Deutsche Kreditwirtschaft sends with the product registration (CSV, ISO 8859-1, ";").
# The list is not ours to publish: the output stays out of git and only goes into our builds.
#   scripts/fints-banks.sh ~/Downloads/"fints_institute NEU"/"fints_institute NEU mit BIC Master.csv"
set -euo pipefail
csv="${1:?Pfad zur fints_institute-CSV der DK}"
out="$(dirname "$0")/../apps/ios/Finanzbear/Resources/fints-banks.json"
iconv -f ISO-8859-1 -t UTF-8 "$csv" | python3 -I -c '
import csv, json, sys
rows = csv.reader(sys.stdin, delimiter=";")
head = [h.strip() for h in next(rows)]
col = {n: head.index(n) for n in ("BLZ", "BIC", "Institut", "Ort", "PIN/TAN-Zugang URL")}
seen, out = set(), []
for r in rows:
    if len(r) <= max(col.values()):
        continue
    blz, url = r[col["BLZ"]].strip(), r[col["PIN/TAN-Zugang URL"]].strip()
    if len(blz) != 8 or not blz.isdigit() or not url.startswith("https://") or (blz, url) in seen:
        continue
    seen.add((blz, url))
    out.append([blz, r[col["Institut"]].strip(), r[col["Ort"]].strip(), url, r[col["BIC"]].strip()])
json.dump(out, sys.stdout, ensure_ascii=False, separators=(",", ":"))
print(f"{len(out)} Einträge", file=sys.stderr)
' > "$out"
echo "→ $out"
