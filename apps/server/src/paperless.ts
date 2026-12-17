// Paperless-ngx as document store: search, link, preview and upload through one
// service account. Previews are only served for documents linked in the plan.
import type { Context, Hono } from "hono";
import { z } from "zod";
import { authUser, type AuthUser } from "./auth";
import { badRequest, internal, notFound } from "./error";
import { query, route } from "./http";
import { requireMember } from "./plans";
import type { State } from "./state";

type J = Record<string, unknown>;

const enabled = (s: State) => !!s.config.paperlessUrl && !!s.config.paperlessToken;
const upstream = (e: unknown) => internal(`paperless: ${e instanceof Error ? e.message : String(e)}`);

async function request(s: State, method: string, path: string, init: RequestInit = {}): Promise<Response> {
  if (!enabled(s)) throw badRequest("Paperless ist nicht eingerichtet.");
  try {
    // No pinned API version: Paperless drops old ones; the parsing below accepts 2.x and 3.x.
    return await s.fetch(`${s.config.paperlessUrl}${path}`, {
      ...init,
      method,
      headers: { authorization: `Token ${s.config.paperlessToken}`, accept: "application/json", ...(init.headers as Record<string, string> | undefined) },
    });
  } catch (e) {
    throw upstream(e);
  }
}

async function getJson(s: State, path: string): Promise<unknown> {
  const res = await request(s, "GET", path);
  if (res.ok) return res.json().catch((e) => Promise.reject(upstream(e)));
  if (res.status === 404) throw notFound();
  console.error(`paperless ${path}: ${res.status}`);
  throw badRequest(`Paperless antwortet mit ${res.status} ${res.statusText}.`);
}

export interface DocInfo {
  id: number;
  title: string;
  /** Document date ("YYYY-MM-DD"). */
  created: string | null;
}

const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);

function docInfo(v: unknown): DocInfo | null {
  const d = v as J | null;
  if (!d || !isInt(d.id)) return null;
  return { id: d.id, title: typeof d.title === "string" ? d.title : "", created: typeof d.created === "string" ? Array.from(d.created).slice(0, 10).join("") : null };
}

export function encode(s: string): string {
  return Array.from(Buffer.from(s))
    .map((b) => (b < 128 && /[A-Za-z0-9\-_.~]/.test(String.fromCharCode(b)) ? String.fromCharCode(b) : `%${b.toString(16).toUpperCase().padStart(2, "0")}`))
    .join("");
}

/** Whether document `doc` is linked to any entity of the plan. */
export const isLinked = (s: State, planId: string, doc: number) =>
  !!s.db.get("SELECT 1 FROM entities WHERE plan_id = ? AND deleted = 0 AND json_extract(data, ?) IS NOT NULL LIMIT 1", planId, `$."doc.${doc}"`);

function requireLinked(s: State, a: AuthUser, planId: string, doc: number) {
  requireMember(s, planId, a.user.id);
  if (!isLinked(s, planId, doc)) throw notFound();
}

async function proxyFile(s: State, c: Context, doc: number, kind: "thumb" | "preview"): Promise<Response> {
  const res = await request(s, "GET", `/api/documents/${doc}/${kind}/`);
  if (res.status === 404) throw notFound();
  if (!res.ok) throw upstream(`${kind} ${doc}: ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  return c.body(bytes, 200, { "content-type": res.headers.get("content-type") ?? "application/octet-stream", "cache-control": "private, max-age=3600", "content-disposition": "inline" });
}

/** OCR text of a document (for contract extraction). */
export async function content(s: State, doc: number): Promise<{ title: string; text: string }> {
  const v = (await getJson(s, `/api/documents/${doc}/`)) as J;
  return { title: typeof v.title === "string" ? v.title : "", text: typeof v.content === "string" ? v.content : "" };
}

async function tagId(s: State): Promise<number | null> {
  const name = s.config.paperlessTag.trim();
  if (!name) return null;
  const v = (await getJson(s, `/api/tags/?name__iexact=${encode(name)}&fields=id`)) as J;
  const first = Array.isArray(v.results) ? (v.results[0] as J | undefined) : undefined;
  if (first && isInt(first.id)) return first.id;
  const res = await request(s, "POST", "/api/tags/", { body: JSON.stringify({ name, matching_algorithm: 0 }), headers: { "content-type": "application/json" } });
  if (!res.ok) {
    // Not allowed to create tags: upload without tag.
    console.warn(`paperless: Tag ${name} konnte nicht angelegt werden (${res.status})`);
    return null;
  }
  const created = (await res.json().catch((e) => Promise.reject(upstream(e)))) as J;
  return isInt(created.id) ? created.id : null;
}

/** Task id from the post_document answer: a plain string (2.x) or an object. */
export function taskId(v: unknown): string | null {
  if (typeof v === "string") return v;
  const o = v as J | null;
  if (o && typeof o.task_id === "string") return o.task_id;
  if (o && typeof o.id === "string") return o.id;
  return null;
}

export type TaskState = { pending: true } | { done: number } | { failed: string; duplicate: number | null };

const asId = (v: unknown): number | null => (isInt(v) ? v : typeof v === "string" && /^[+-]?\d+$/.test(v) ? Number(v) : null);

/** "… duplicate of Kreditvertrag (#123)" → 123 */
export function duplicateOf(message: string): number | null {
  if (!message.toLowerCase().includes("duplicate")) return null;
  const start = message.lastIndexOf("(#");
  if (start < 0) return null;
  const n = message.slice(start + 2).split(")")[0];
  return /^[+-]?\d+$/.test(n) ? Number(n) : null;
}

/** /api/tasks/?task_id= answer: a list (2.x) or paginated `results` (3.x). */
export function taskState(v: unknown): TaskState {
  const o = v as J | unknown[] | null;
  const t = ((!Array.isArray(o) && o && Array.isArray((o as J).results) ? ((o as J).results as unknown[])[0] : Array.isArray(o) ? o[0] : undefined) ?? {}) as J;
  const status = (typeof t.status === "string" ? t.status : "").toLowerCase();
  const data = (t.result_data && typeof t.result_data === "object" ? t.result_data : {}) as J;
  if (status === "success") {
    const related = Array.isArray(t.related_document_ids) ? t.related_document_ids[0] : undefined;
    const id = asId(data.document_id) ?? asId(related) ?? asId(t.related_document);
    return id != null ? { done: id } : { failed: "Kein Dokument erzeugt", duplicate: null };
  }
  if (status === "failure" || status === "revoked") {
    const msg = ([t.result, data.error, data.message, t.status_display].find((x) => typeof x === "string") as string | undefined) ?? "Verarbeitung fehlgeschlagen";
    const all = JSON.stringify(t);
    const dup = asId(data.duplicate_of) ?? asId(data.document_id) ?? duplicateOf(msg) ?? duplicateOf(all);
    return { failed: msg, duplicate: all.toLowerCase().includes("duplicate") ? dup : null };
  }
  return { pending: true };
}

/** Uploads a file and waits until Paperless has consumed it; a duplicate returns the existing document. */
export async function uploadDoc(s: State, bytes: Uint8Array, mime: string, filename: string, title: string): Promise<DocInfo> {
  const form = new FormData();
  form.append("document", new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime }), filename);
  if (title.trim()) form.append("title", title.trim());
  const tag = await tagId(s);
  if (tag != null) form.append("tags", String(tag));
  const res = await request(s, "POST", "/api/documents/post_document/", { body: form, signal: AbortSignal.timeout(120_000) });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw badRequest(`Paperless hat die Datei abgelehnt: ${Array.from(text).slice(0, 200).join("")}`);
  }
  const task = taskId(await res.json().catch((e) => Promise.reject(upstream(e))));
  if (!task) throw upstream("keine Task-ID");
  const fetchDoc = async (id: number) => {
    const d = docInfo(await getJson(s, `/api/documents/${id}/?fields=id,title,created`));
    if (!d) throw upstream("Dokument unlesbar");
    return d;
  };
  // Consumption (OCR) takes a few seconds up to a minute.
  for (let i = 0; i < 90; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const st = taskState(await getJson(s, `/api/tasks/?task_id=${encode(task)}`));
    if ("done" in st) return fetchDoc(st.done);
    if ("failed" in st) {
      if (st.duplicate != null) return fetchDoc(st.duplicate);
      throw badRequest(`Paperless: ${st.failed}`);
    }
  }
  throw badRequest("Paperless verarbeitet die Datei noch – bitte gleich über die Suche verknüpfen.");
}

/** Reads the request body with a size limit (bytes). */
export async function limitedBody(c: Context, max: number): Promise<Uint8Array> {
  const len = Number(c.req.header("content-length") ?? 0);
  if (len > max) throw new (await import("./error")).AppError(400, "Datei zu groß");
  const buf = new Uint8Array(await c.req.arrayBuffer());
  if (buf.length > max) throw badRequest("Datei zu groß");
  return buf;
}

const Search = z.object({ q: z.string().default("") });
const Upload = z.object({ filename: z.string(), title: z.string().default("") });
const docParam = (c: Context) => {
  const d = c.req.param("doc") ?? "";
  if (!/^-?\d+$/.test(d)) throw badRequest("Ungültige Dokument-ID");
  return Number(d);
};

export function registerPaperless(api: Hono, s: State) {
  route(api, "get", "/paperless/config", { summary: "Paperless-Einstellungen" }, (c) => {
    authUser(s, c);
    return c.json({ enabled: enabled(s), publicUrl: s.config.paperlessPublicUrl, extract: enabled(s) && !!s.config.openaiApiKey });
  });

  route(api, "get", "/plans/:id/paperless/search", { summary: "Volltextsuche (leer = neueste Dokumente)", query: Search }, async (c) => {
    const a = authUser(s, c);
    requireMember(s, c.req.param("id")!, a.user.id);
    const q = query(c, Search).q.trim();
    const fields = "fields=id,title,created&page_size=25";
    const v = (await getJson(s, q ? `/api/documents/?query=${encode(q)}&${fields}` : `/api/documents/?ordering=-added&${fields}`)) as J;
    return c.json(Array.isArray(v.results) ? v.results.map(docInfo).filter((d): d is DocInfo => d !== null) : []);
  });

  route(api, "get", "/plans/:id/paperless/:doc/thumb", { summary: "Vorschaubild eines verknüpften Dokuments" }, async (c) => {
    const a = authUser(s, c);
    const doc = docParam(c);
    requireLinked(s, a, c.req.param("id")!, doc);
    return proxyFile(s, c, doc, "thumb");
  });

  route(api, "get", "/plans/:id/paperless/:doc/preview", { summary: "PDF eines verknüpften Dokuments" }, async (c) => {
    const a = authUser(s, c);
    const doc = docParam(c);
    requireLinked(s, a, c.req.param("id")!, doc);
    return proxyFile(s, c, doc, "preview");
  });

  // POST ?filename=&title= with the file as body → the new (or existing duplicate) document.
  route(api, "post", "/plans/:id/paperless/upload", { summary: "Datei zu Paperless hochladen", query: Upload }, async (c) => {
    const a = authUser(s, c);
    requireMember(s, c.req.param("id")!, a.user.id);
    const q = query(c, Upload);
    const bytes = await limitedBody(c, 50 * 1024 * 1024);
    if (!bytes.length) throw badRequest("Leere Datei");
    return c.json(await uploadDoc(s, bytes, c.req.header("content-type") ?? "application/octet-stream", q.filename, q.title));
  });
}
