import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { applySuggestions, suggestions, type Extracted, type ExtractTarget } from "../contract";
import { docBlobUrl, extractDoc, paperlessLink, searchDocs, uploadDoc, usePaperless, type DocInfo, type PaperlessConfig } from "../paperless";
import { openExternal, saveFile } from "../platform";
import type { Debt, DocRef, Entry, Savings } from "../types";
import { fmtDate, todayIso } from "../util";

type Docs = Record<string, DocRef> | undefined;
type Item = Entry | Debt | Savings;

/** Reading contract terms from a document into the edited item. */
export interface ExtractTo<T extends Item> {
  target: ExtractTarget;
  item: T;
  onApply: (item: T) => void;
}

/** Linked Paperless documents of an entry: thumbnails, viewer, link/upload. */
export function Documents<T extends Item>({
  value,
  onChange,
  title,
  extract,
}: {
  value: Docs;
  onChange: (docs: Record<string, DocRef>) => void;
  title: string;
  extract?: ExtractTo<T>;
}) {
  const paperless = usePaperless();
  const [picking, setPicking] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [review, setReview] = useState<{ doc: string; values: Extracted } | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!paperless) return null;
  const { planId, config } = paperless;
  const docs = Object.entries(value ?? {});
  const link = (d: DocInfo) => {
    onChange({ ...value, [String(d.id)]: { title: d.title, added: todayIso() } });
    setPicking(false);
  };
  const read = async (id: string) => {
    setReading(id);
    setError(null);
    try {
      const r = await extractDoc(planId, Number(id), extract!.target);
      setReview({ doc: id, values: r.values });
    } catch (e) {
      setError(String((e as Error).message ?? e));
    } finally {
      setReading(null);
    }
  };
  const unlink = (id: string) => {
    const next = { ...value };
    delete next[id];
    onChange(next);
  };

  return (
    <div className="field span2 documents">
      <span>Dokumente</span>
      <div className="doc-list">
        {docs.map(([id, d]) => (
          <div key={id} className="doc-chip">
            <button type="button" className="doc-open" onClick={() => setViewing(id)} title="Anzeigen">
              <Thumb planId={planId} id={id} />
              <span className="doc-title">{d.title || `Dokument ${id}`}</span>
            </button>
            <span className="doc-actions">
              {extract && config.extract && (
                <button type="button" className="link small" disabled={reading !== null} onClick={() => read(id)} title="Vertragsdaten per KI auslesen">
                  {reading === id ? "liest …" : "Auslesen"}
                </button>
              )}
              <button type="button" className="icon" title="Verknüpfung lösen" onClick={() => unlink(id)}>
                ✕
              </button>
            </span>
          </div>
        ))}
        <button type="button" className="doc-add" onClick={() => setPicking(true)}>
          + Dokument
        </button>
      </div>
      {error && <p className="error small">{error}</p>}
      {review && extract && (
        <Review
          extract={extract}
          doc={review.doc}
          values={review.values}
          onClose={() => setReview(null)}
        />
      )}
      {picking && <Picker planId={planId} suggest={title} linked={value ?? {}} onPick={link} onClose={() => setPicking(false)} />}
      {viewing && <Viewer planId={planId} config={config} id={viewing} title={value?.[viewing]?.title ?? ""} onClose={() => setViewing(null)} />}
    </div>
  );
}

export function Thumb({ planId, id }: { planId: string; id: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    docBlobUrl(planId, id, "thumb")
      .then((u) => alive && setSrc(u))
      .catch(() => alive && setSrc(null));
    return () => {
      alive = false;
    };
  }, [planId, id]);
  return src ? <img className="doc-thumb" src={src} alt="" /> : <span className="doc-thumb placeholder">📄</span>;
}

function Modal({ children, onClose, wide }: { children: React.ReactNode; onClose: () => void; wide?: boolean }) {
  return createPortal(
    <div className="modal-backdrop nested" onMouseDown={onClose}>
      <div className={`modal sheet ${wide ? "doc-viewer" : "small-modal"}`} onMouseDown={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        {children}
      </div>
    </div>,
    document.body,
  );
}

function Picker({
  planId,
  suggest,
  linked,
  onPick,
  onClose,
}: {
  planId: string;
  suggest: string;
  linked: Record<string, DocRef>;
  onPick: (d: DocInfo) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState(suggest);
  const [hits, setHits] = useState<DocInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => {
      searchDocs(planId, q)
        .then((r) => {
          setHits(r);
          setError(null);
        })
        .catch((e) => setError(String(e.message ?? e)));
    }, 300);
    return () => window.clearTimeout(t);
  }, [planId, q]);

  const upload = async (file: File) => {
    setUploading(true);
    setError(null);
    try {
      onPick(await uploadDoc(planId, file, suggest));
    } catch (e) {
      setError(String((e as Error).message ?? e));
    } finally {
      setUploading(false);
    }
  };

  return (
    <Modal onClose={onClose}>
      <h2>Dokument verknüpfen</h2>
      <input autoFocus placeholder="In Paperless suchen …" value={q} onChange={(e) => setQ(e.target.value)} />
      {error && <p className="error">{error}</p>}
      <div className="doc-results">
        {hits?.length === 0 && <p className="muted small">Nichts gefunden.</p>}
        {hits?.map((d) => (
          <button type="button" key={d.id} className="doc-result" disabled={String(d.id) in linked} onClick={() => onPick(d)}>
            <span>{d.title}</span>
            <span className="muted small">{d.created ? fmtDate(d.created) : ""}</span>
          </button>
        ))}
      </div>
      <label className="upload-btn">
        <input type="file" accept="application/pdf,image/*" disabled={uploading} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
        {uploading ? "Wird in Paperless verarbeitet …" : "Neue Datei hochladen (landet in Paperless)"}
      </label>
      <div className="actions sheet-actions">
        <button type="button" onClick={onClose}>
          Schließen
        </button>
      </div>
    </Modal>
  );
}

export function Viewer({ planId, config, id, title, onClose }: { planId: string; config: PaperlessConfig; id: string; title: string; onClose: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    docBlobUrl(planId, id, "preview")
      .then(setSrc)
      .catch((e) => setError(String(e.message ?? e)));
  }, [planId, id]);
  const external = paperlessLink(config, id);
  const download = async () => {
    if (!src) return;
    const bytes = new Uint8Array(await (await fetch(src)).arrayBuffer());
    await saveFile(bytes, `${title || `Dokument ${id}`}.pdf`, "application/pdf");
  };
  return (
    <Modal onClose={onClose} wide>
      <h2>{title || `Dokument ${id}`}</h2>
      {error ? (
        <p className="error">{error === "Nicht gefunden" ? "Erst speichern, dann lässt sich das Dokument anzeigen." : error}</p>
      ) : src ? (
        <iframe className="doc-frame" src={src} title={title} />
      ) : (
        <p className="muted">Lade …</p>
      )}
      <div className="actions sheet-actions">
        {external && (
          <button type="button" onClick={() => openExternal(external)}>
            In Paperless öffnen
          </button>
        )}
        <button type="button" disabled={!src} onClick={download}>
          Herunterladen
        </button>
        <button type="button" className="primary" onClick={onClose}>
          Schließen
        </button>
      </div>
    </Modal>
  );
}

/** "📎 2" marker for lists. */
export function DocCount({ docs }: { docs: Docs }) {
  const n = Object.keys(docs ?? {}).length;
  return n > 0 ? (
    <span className="doc-count muted small" title={`${n} Dokument${n === 1 ? "" : "e"}`}>
      📎{n > 1 ? n : ""}
    </span>
  ) : null;
}

function Review<T extends Item>({ extract, doc, values, onClose }: { extract: ExtractTo<T>; doc: string; values: Extracted; onClose: () => void }) {
  const rows = suggestions(extract.target, extract.item, values);
  const [chosen, setChosen] = useState(() => new Set(rows.filter((r) => r.changed).map((r) => r.key)));
  const toggle = (key: string) =>
    setChosen((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  return (
    <Modal onClose={onClose}>
      <h2>Aus dem Vertrag gelesen</h2>
      <p className="muted small">Bitte prüfen – übernommen wird nur, was angehakt ist. Gespeichert wird erst mit „Speichern“ im Eintrag.</p>
      {rows.length === 0 ? (
        <p>Im Dokument wurden keine passenden Angaben gefunden.</p>
      ) : (
        <div className="extract-rows">
          {rows.map((r) => (
            <label key={r.key} className={`extract-row ${r.changed ? "" : "same"}`}>
              <input type="checkbox" checked={chosen.has(r.key)} onChange={() => toggle(r.key)} />
              <span className="extract-label">{r.label}</span>
              <span className="extract-next">{r.next}</span>
              {r.changed && r.current !== "–" && <span className="extract-current muted small">bisher {r.current}</span>}
            </label>
          ))}
        </div>
      )}
      <div className="actions sheet-actions">
        <button type="button" onClick={onClose}>
          Verwerfen
        </button>
        <button
          type="button"
          className="primary"
          disabled={chosen.size === 0}
          onClick={() => {
            extract.onApply(applySuggestions(extract.target, extract.item, values, chosen, doc));
            onClose();
          }}
        >
          {chosen.size} übernehmen
        </button>
      </div>
    </Modal>
  );
}
