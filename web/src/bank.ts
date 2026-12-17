// Bank access (Enable Banking via the finanzbear server): connect an account, fetch now, disconnect.
import { useCallback, useEffect, useState } from "react";
import { api } from "./sync/http";

export interface BankLink {
  account: string;
  aspspName: string;
  aspspCountry: string;
  iban: string;
  /** Unix seconds: the bank's consent ends. */
  validUntil: number;
  syncedFrom: string | null;
  lastSync: number | null;
  lastError: string | null;
}

export interface Aspsp {
  name: string;
  country: string;
  logo: string | null;
}

export const COUNTRIES = [
  { code: "DE", label: "Deutschland" },
  { code: "LT", label: "Litauen (z. B. Revolut)" },
  { code: "AT", label: "Österreich" },
  { code: "NL", label: "Niederlande" },
  { code: "FR", label: "Frankreich" },
  { code: "ES", label: "Spanien" },
  { code: "IE", label: "Irland" },
  { code: "BE", label: "Belgien" },
  { code: "LU", label: "Luxemburg" },
];

let enabled: Promise<boolean> | null = null;
export function bankEnabled(): Promise<boolean> {
  enabled ??= api<{ enabled: boolean }>("/api/bank/config")
    .then((r) => r.enabled)
    .catch(() => {
      enabled = null;
      return false;
    });
  return enabled;
}

export const aspsps = (country: string) => api<Aspsp[]>(`/api/bank/aspsps?country=${encodeURIComponent(country)}`);

/** Starts the consent at the bank: the browser goes to the bank. */
export async function connectBank(planId: string, account: string, aspsp: Aspsp) {
  const { url } = await api<{ url: string }>(`/api/plans/${planId}/bank/connect`, { method: "POST", body: { account, aspsp: { name: aspsp.name, country: aspsp.country } } });
  window.location.href = url;
}

export const disconnectBank = (planId: string, account: string) =>
  api(`/api/plans/${planId}/bank/${encodeURIComponent(account)}`, { method: "DELETE" });

/** Connected accounts of the plan; refreshes when the window gets focus again
 * (back from the bank in the system browser). */
export function useBankLinks(planId: string) {
  const [on, setOn] = useState(false);
  const [links, setLinks] = useState<BankLink[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<BankLink[]>(`/api/plans/${planId}/bank`).then(setLinks).catch(() => undefined);
  }, [planId]);
  useEffect(() => {
    let alive = true;
    bankEnabled().then((e) => {
      if (!alive) return;
      setOn(e);
      if (e) load();
    });
    const focus = () => on && load();
    window.addEventListener("focus", focus);
    return () => {
      alive = false;
      window.removeEventListener("focus", focus);
    };
  }, [load, on]);
  const refresh = async () => {
    setBusy(true);
    setError(null);
    try {
      setLinks(await api<BankLink[]>(`/api/plans/${planId}/bank/sync`, { method: "POST" }));
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };
  return { enabled: on, links, busy, error, refresh, reload: load };
}

/** "vor 5 Min." / "vor 3 Std." / date. */
export function ago(seconds: number | null): string {
  if (!seconds) return "noch nie";
  const d = Date.now() / 1000 - seconds;
  if (d < 90) return "gerade eben";
  if (d < 3600) return `vor ${Math.round(d / 60)} Min.`;
  if (d < 86400) return `vor ${Math.round(d / 3600)} Std.`;
  return new Date(seconds * 1000).toLocaleDateString("de-DE");
}

/** `?bank=ok|error&detail=…` after the bank's redirect: read once and removed from the URL. */
export function takeBankResult(): { ok: boolean; detail: string } | null {
  const q = new URLSearchParams(window.location.search);
  const r = q.get("bank");
  if (!r) return null;
  const detail = q.get("detail") ?? "";
  q.delete("bank");
  q.delete("detail");
  const rest = q.toString();
  window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : "") + window.location.hash);
  return { ok: r === "ok", detail };
}
