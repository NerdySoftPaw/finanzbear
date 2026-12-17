import { useState } from "react";
import { createPortal } from "react-dom";
import { Mascot, type Pose } from "../components/Mascot";
import { VideoModal } from "../components/VideoModal";

const SLIDES = [
  {
    pose: "wave" as Pose,
    title: "Ich bin Taler!",
    text: "Willkommen bei finanzbear. Ich begleite euch durch euren gemeinsamen Haushaltsplan: Kosten, Einkommen, Raten und Sparziele – live für alle, die mitplanen.",
  },
  {
    pose: "think" as Pose,
    title: "Fair aufgeteilt",
    text: "Gemeinsame Kosten werden nach Einkommen verteilt. Jede Person sieht, was aufs Gemeinschaftskonto muss – und was übrig bleibt.",
  },
  {
    pose: "piggy" as Pose,
    title: "Immer dabei",
    text: "Am Handy als App, am Mac und unter Windows. Ohne Netz geht es weiter, Erinnerungen kommen per Push, Excel gibt es auf Knopfdruck.",
  },
];

/** Welcome slides before the spotlight tour. */
export function Welcome({ name, onStart, onLater }: { name: string; onStart: () => void; onLater: () => void }) {
  const [i, setI] = useState(0);
  const [video, setVideo] = useState(false);
  const s = SLIDES[i];
  const last = i === SLIDES.length - 1;
  return createPortal(
    <div className="tour" role="dialog" aria-modal="true" aria-labelledby="welcome-title">
      <div className="tour-dim" />
      <div className="welcome">
        <div className="welcome-icon" key={i}>
          <Mascot pose={s.pose} size={170} />
        </div>
        {i === 0 && name && <p className="welcome-sub">Hallo {name}!</p>}
        <h2 id="welcome-title">{s.title}</h2>
        <p>{s.text}</p>
        {i === 0 && (
          <button className="link" onClick={() => setVideo(true)}>
            ▶ Lieber als Video? (gut 1½ Minuten)
          </button>
        )}
        <div className="tour-dots" aria-hidden="true">
          {SLIDES.map((_, k) => (
            <button key={k} className={k === i ? "on" : ""} onClick={() => setI(k)} tabIndex={-1} />
          ))}
        </div>
        <div className="tour-actions">
          <button onClick={onLater}>Später</button>
          {last ? (
            <button className="primary" autoFocus onClick={onStart}>
              Tour starten
            </button>
          ) : (
            <button className="primary" autoFocus onClick={() => setI(i + 1)}>
              Weiter
            </button>
          )}
        </div>
      </div>
      {video && <VideoModal onClose={() => setVideo(false)} />}
    </div>,
    document.body,
  );
}
