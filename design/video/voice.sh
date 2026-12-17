#!/bin/sh
# Renders each scene's narration. VOICE="" = system voice (e.g. a Siri voice set as system voice).
cd "$(dirname "$0")" && mkdir -p audio
python3 - "$VOICE" <<'PY'
import json, subprocess, sys, wave
voice = sys.argv[1]
out = {}
for s in json.load(open("scenes.json")):
    f = f"audio/{s['id']}.wav"
    cmd = ["say", "-o", f, "--file-format=WAVE", "--data-format=LEI16@24000", "-r", "175"] + (["-v", voice] if voice else []) + [s["text"]]
    subprocess.run(cmd, check=True)
    a = wave.open(f); out[s["id"]] = round(a.getnframes() / a.getframerate(), 2); a.close()
json.dump(out, open("audio/durations.json", "w"), indent=1)
print(out, "total", round(sum(out.values()), 1))
PY
