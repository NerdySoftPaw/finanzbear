// The explainer video: portrait on phones, landscape elsewhere. Not precached (large),
// streamed from the server when opened.
import { t } from "../i18n";
import { createPortal } from "react-dom";

export function VideoModal({ onClose }: { onClose: () => void }) {
  const portrait = window.matchMedia("(max-width: 760px)").matches;
  const src = `/video/finanzbear-${portrait ? "mobile" : "desktop"}.mp4?v=${__APP_VERSION__}`;
  return createPortal(
    <div className="modal-backdrop video-backdrop" onMouseDown={onClose}>
      <div className={`video-box ${portrait ? "portrait" : ""}`} onMouseDown={(e) => e.stopPropagation()}>
        <video src={src} controls autoPlay playsInline preload="auto" />
        <button className="icon video-close" aria-label={t("w.shell.video.close")} onClick={onClose}>
          ✕
        </button>
      </div>
    </div>,
    document.body,
  );
}
