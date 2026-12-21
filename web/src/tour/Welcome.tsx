import { t } from "../i18n";
import { useState } from "react";
import { createPortal } from "react-dom";
import { Mascot, type Pose } from "../components/Mascot";
import { VideoModal } from "../components/VideoModal";

const SLIDES = [
  {
    pose: "wave" as Pose,
    n: 1,
  },
  {
    pose: "think" as Pose,
    n: 2,
  },
  {
    pose: "piggy" as Pose,
    n: 3,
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
        {i === 0 && name && <p className="welcome-sub">{t("w.shell.welcome.hello", { name })}</p>}
        <h2 id="welcome-title">{t(`w.shell.welcome.${s.n}.title`)}</h2>
        <p>{t(`w.shell.welcome.${s.n}.text`)}</p>
        {i === 0 && (
          <button className="link" onClick={() => setVideo(true)}>
            {t("w.shell.welcome.video")}
          </button>
        )}
        <div className="tour-dots" aria-hidden="true">
          {SLIDES.map((_, k) => (
            <button key={k} className={k === i ? "on" : ""} onClick={() => setI(k)} tabIndex={-1} />
          ))}
        </div>
        <div className="tour-actions">
          <button onClick={onLater}>{t("w.shell.welcome.later")}</button>
          {last ? (
            <button className="primary" autoFocus onClick={onStart}>
              {t("w.shell.welcome.start")}
            </button>
          ) : (
            <button className="primary" autoFocus onClick={() => setI(i + 1)}>
              {t("w.shell.wizard.next")}
            </button>
          )}
        </div>
      </div>
      {video && <VideoModal onClose={() => setVideo(false)} />}
    </div>,
    document.body,
  );
}
