#!/bin/sh
# Records both variants, each with freshly seeded demo data, then builds the MP4s.
set -e
S=/private/tmp/claude-501/-Users-jaxx/727dd909-8056-4c80-abbb-f455e08cc8bb/scratchpad
cd "$S/video"
for v in desktop mobile; do
  pkill -f "target/debug/finanzbear-server" || true
  sleep 1
  rm -f "$S/demo.db" "$S/demo.db-shm" "$S/demo.db-wal"
  (cd ~/dev/kostenplaner && DEV_LOGIN=true DATABASE_PATH="$S/demo.db" BIND=127.0.0.1:8080 nohup ./target/debug/finanzbear-server > "$S/server.log" 2>&1 &)
  sleep 4
  node seed.mjs > seed.json
  COOKIE=$(python3 -c "import json;print(json.load(open('seed.json'))['cookie'])")
  node record.mjs "$v" http://127.0.0.1:8080 "$COOKIE" > "rec-$v.log" 2>&1
  echo "$v: $(tail -1 rec-$v.log)"
  grep -E "^(intro|overview|costs|quick|debts|contract|savings|fuel|expenses|sync|outro) " "rec-$v.log" | cut -c1-150 || true
  "$S/venv/bin/python" build.py "$v"
done
pkill -f "target/debug/finanzbear-server" || true
ls -la *.mp4
