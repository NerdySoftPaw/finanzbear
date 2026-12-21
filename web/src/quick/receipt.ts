// Receipt photo → smaller JPEG → server (Paperless + OpenAI in parallel).
import { apiRaw } from "../sync/http";
import type { DocRef } from "../types";
import { todayIso } from "../util";
import { t } from "../i18n";

export interface ReceiptResult {
  values: { merchant: string | null; date: string | null; total: number | null; category: string | null; description: string | null } | null;
  doc: { id: number; title: string; created: string | null } | null;
  warnings: string[];
}

const MAX_SIDE = 2000;

/** Downscales photos (phones deliver 4–12 MB) – enough for reading and archiving. */
async function shrink(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/") || file.size < 900_000) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("toBlob"))), "image/jpeg", 0.85));
  } catch {
    return file; // e.g. HEIC without decoder: send as is
  }
}

export async function sendReceipt(planId: string, file: File, categories: string[], kind: "receipt" | "fuel" = "receipt"): Promise<ReceiptResult> {
  const blob = await shrink(file);
  const type = blob.type || file.type || "image/jpeg";
  const name = type === "application/pdf" ? file.name : file.name.replace(/\.\w+$/, "") + ".jpg";
  const q = `filename=${encodeURIComponent(name || "beleg.jpg")}&categories=${encodeURIComponent(categories.join(","))}&kind=${kind}`;
  const res = await apiRaw(`/api/plans/${planId}/receipt?${q}`, { method: "POST", body: blob, contentType: type });
  return res.json();
}

export function receiptPrefill(r: ReceiptResult) {
  const v = r.values;
  const documents: Record<string, DocRef> | undefined = r.doc ? { [String(r.doc.id)]: { title: r.doc.title, added: todayIso() } } : undefined;
  const date = v?.date && /^\d{4}-\d{2}-\d{2}$/.test(v.date) && v.date <= todayIso() ? v.date : undefined;
  const noAmount = !!v && v.total == null;
  const noDate = !!v && !date;
  const missing = noAmount && noDate ? "w.entries.receipt.missingBoth" : noAmount ? "w.entries.receipt.missingAmount" : noDate ? "w.entries.receipt.missingDate" : null;
  const hint = [...r.warnings, ...(missing ? [t(missing)] : [])].join(" ");
  return {
    amount: v?.total && v.total > 0 ? v.total : undefined,
    category: v?.category ?? undefined,
    name: v?.merchant ? (v.description ? `${v.merchant} – ${v.description}` : v.merchant) : (v?.description ?? undefined),
    date,
    documents,
    hint: hint || undefined,
  };
}
