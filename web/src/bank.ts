// Bank access (Enable Banking via the finanzbear server): connect an account, fetch now, disconnect.
// Every user brings their own Enable Banking application (BYOK, settings → Bankzugang).
import { useCallback, useEffect, useState } from "react";
import { api } from "./sync/http";
import { formatLocale } from "./util";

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

export interface BankConfig {
  /** This user stored their own key and can connect banks. */
  enabled: boolean;
  /** The server can do bank access at all (BANK_KEY_SECRET set). */
  byok: boolean;
  /** Redirect URL to enter in the own Enable Banking application. */
  redirectUrl?: string;
  /** FinTS connections can be fetched by the server (set up in the native app). */
  fints?: boolean;
}

const OFF: BankConfig = { enabled: false, byok: false };
let config: Promise<BankConfig> | null = null;
export function bankConfig(): Promise<BankConfig> {
  config ??= api<BankConfig>("/api/bank/config").catch(() => {
    config = null;
    return OFF;
  });
  return config;
}
/** After the key was saved or removed. */
export const resetBankConfig = () => {
  config = null;
};
export const bankEnabled = () => bankConfig().then((c) => c.enabled);

export interface BankKeyInfo {
  configured: boolean;
  /** Stored but not decryptable (server secret changed): enter it again. */
  readable: boolean;
  appId: string | null;
  updatedAt: number | null;
  redirectUrl: string;
}
export const bankKey = () => api<BankKeyInfo>("/api/me/bank-key");
export async function saveBankKey(appId: string, key: string) {
  await api("/api/me/bank-key", { method: "PUT", body: { appId, key } });
  resetBankConfig();
}
export async function deleteBankKey() {
  await api("/api/me/bank-key", { method: "DELETE" });
  resetBankConfig();
}

/** FinTS connection the server fetches (handed over from the iPhone/Mac app). */
export interface FintsServerLink {
  id: string;
  bankName: string;
  blz: string;
  links: { iban: string | null; accountNumber: string; name: string; planAccount: string | null }[];
  lastSync: number | null;
  lastError: string | null;
  needsTan: boolean;
  mine: boolean;
}
export const fintsLinks = (planId: string) => api<FintsServerLink[]>(`/api/plans/${planId}/fints`);
export const syncFints = (planId: string, id: string) => api<{ started: boolean }>(`/api/plans/${planId}/fints/${encodeURIComponent(id)}/sync`, { method: "POST" });
export const removeFints = (planId: string, id: string) => api(`/api/plans/${planId}/fints/${encodeURIComponent(id)}`, { method: "DELETE" });

export const BANK_GUIDE = "https://github.com/NerdySoftPaw/finanzbear/blob/main/docs/enable-banking.md";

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
  // on: the server does bank access (connections of others in the plan are shown even
  // without an own key); ownKey: this user can connect.
  const [on, setOn] = useState(false);
  const [ownKey, setOwnKey] = useState(false);
  const [links, setLinks] = useState<BankLink[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<BankLink[]>(`/api/plans/${planId}/bank`).then(setLinks).catch(() => undefined);
  }, [planId]);
  useEffect(() => {
    let alive = true;
    bankConfig().then((c) => {
      if (!alive) return;
      setOn(c.byok);
      setOwnKey(c.enabled);
      if (c.byok) load();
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
  return { enabled: on, ownKey, links, busy, error, refresh, reload: load };
}

/** "vor 5 Min." / "vor 3 Std." / date. */
export function ago(seconds: number | null): string {
  if (!seconds) return "noch nie";
  const d = Date.now() / 1000 - seconds;
  if (d < 90) return "gerade eben";
  if (d < 3600) return `vor ${Math.round(d / 60)} Min.`;
  if (d < 86400) return `vor ${Math.round(d / 3600)} Std.`;
  return new Date(seconds * 1000).toLocaleDateString(formatLocale());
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
