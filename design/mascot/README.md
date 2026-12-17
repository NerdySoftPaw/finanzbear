# Taler – das finanzbear-Maskottchen

Taler ist ein brauner Bär im 3D-Animationsfilm-Stil mit blauem Strickschal; das App-Icon ist der
reduzierte Münz-Bär (Cyan-Kopf, Schnauze als goldene Münze).

**Posen** (`wave`, `celebrate`, `coins`, `piggy`, `think`, `sleep`): Originale `*.png`, 1024 px,
transparent, erzeugt mit dem OpenAI-Bildmodell `gpt-image-2.6-sunburst`. Die erste Figur entstand
aus einer Textbeschreibung, alle Posen danach über die Edit-API mit dieser Figur als Referenz, damit
Taler überall gleich aussieht. Neue Posen genauso erzeugen (Referenz: `wave.png`).

Verwendet als:
- Web: `web/public/mascot/<pose>.webp` (zugeschnitten, max. 640 px)
- iOS/macOS: `apps/ios/Finanzbear/Assets.xcassets/Taler-<pose>.imageset/<pose>.png` (zugeschnitten, max. 640 px)

**App-Icon:** von Hand als SVG gebaut.
- `icon.svg` – abgerundete Kachel (Quelle für `icon-rounded-1024.png`, macOS-Icons mit Rand)
- `icon-square.svg` – vollflächig (Quelle für `icon-square.png`/`icon.png`, iOS `AppIcon.png`,
  `apple-touch-icon.png`, `icon-192/512.png`; `icon-maskable-512.png` mit dem Bär in der 80-%-Schutzzone)

PNGs aus den SVGs: `rsvg-convert -w <px> -h <px> icon-square.svg -o …`
