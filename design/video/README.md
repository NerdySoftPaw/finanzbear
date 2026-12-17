# Erklärvideo

Erzeugt mit den Skripten hier (Demo-Daten, keine echten Daten):

1. `VOICE="" ./voice.sh` (Systemstimme, z. B. Siri Stimme 4 unter Bedienungshilfen → Gesprochene Inhalte) bzw. `VOICE="Anna (Premium)"` – Sprechertext aus `scenes.json` (macOS-Stimme)
2. `./run-all.sh` – lokaler Server mit Demo-Haushalt (`seed.mjs`), Aufnahme beider Formate (`record.mjs`, Playwright + Chrome), Schnitt mit Musik (`music.py`, selbst erzeugt) und Untertiteln (`build.py`)

Ergebnis: `web/public/video/finanzbear-{desktop,mobile}.mp4`. Pfade in `run-all.sh` ggf. anpassen.
