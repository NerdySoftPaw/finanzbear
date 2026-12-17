// Paperless documents through the finanzbear server (one service account).
import { createContext, useContext, useEffect, useState } from "react";
import { api, apiRaw } from "./sync/http";

export interface PaperlessConfig {
  enabled: boolean;
  publicUrl: string;
  extract: boolean;
}

export interface DocInfo {
  id: number;
  title: string;
  created: string | null;
}

/** Plan of the current view – document endpoints are per plan. */
/** `planning`: a scenario is active – nothing may reach real data or outside services. */
export const PlanContext = createContext<{
  planId: string;
  planning?: boolean;
  /** Creates a scenario holding the differences of `next` to the real data and opens it. */
  createScenarioFrom?: (name: string, next: import("./types").Project) => void;
} | null>(null);

let configPromise: Promise<PaperlessConfig> | null = null;
export function paperlessConfig(): Promise<PaperlessConfig> {
  configPromise ??= api<PaperlessConfig>("/api/paperless/config").catch((e) => {
    configPromise = null;
    throw e;
  });
  return configPromise;
}

export function usePaperless(): { planId: string; config: PaperlessConfig } | null {
  const plan = useContext(PlanContext);
  const [config, setConfig] = useState<PaperlessConfig | null>(null);
  useEffect(() => {
    paperlessConfig()
      .then(setConfig)
      .catch(() => setConfig(null));
  }, []);
  return plan && !plan.planning && config?.enabled ? { planId: plan.planId, config } : null;
}

export const searchDocs = (planId: string, q: string) =>
  api<DocInfo[]>(`/api/plans/${planId}/paperless/search?q=${encodeURIComponent(q)}`);

export async function uploadDoc(planId: string, file: File, title: string): Promise<DocInfo> {
  const q = `filename=${encodeURIComponent(file.name)}&title=${encodeURIComponent(title)}`;
  const res = await apiRaw(`/api/plans/${planId}/paperless/upload?${q}`, {
    method: "POST",
    body: file,
    contentType: file.type || "application/octet-stream",
  });
  return res.json();
}

const blobs = new Map<string, Promise<string>>();
/** Object URL of a thumbnail/preview (works with cookie and bearer auth). Cached per session. */
export function docBlobUrl(planId: string, id: string, kind: "thumb" | "preview"): Promise<string> {
  const key = `${planId}/${id}/${kind}`;
  let p = blobs.get(key);
  if (!p) {
    p = apiRaw(`/api/plans/${planId}/paperless/${id}/${kind}`)
      .then((r) => r.blob())
      .then((b) => URL.createObjectURL(b));
    p.catch(() => blobs.delete(key));
    blobs.set(key, p);
  }
  return p;
}

export const paperlessLink = (config: PaperlessConfig, id: string) =>
  config.publicUrl ? `${config.publicUrl}/documents/${id}/details` : null;

export const extractDoc = (planId: string, doc: number, target: string) =>
  api<{ doc: number; title: string; model: string; values: Record<string, string | number | null> }>(`/api/plans/${planId}/extract`, {
    method: "POST",
    body: { doc, target },
  });
