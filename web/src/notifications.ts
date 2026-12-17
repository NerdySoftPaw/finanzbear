// Reminders on this device: web push (browser/PWA).
import { api } from "./sync/http";

export interface Reminder {
  key: string;
  kind: "debt" | "cost" | "transfer" | "goal";
  owner: string;
  title: string;
  body: string;
  date: string;
  amount: number | null;
}

const LEAD_KEY = "finanzbear.leadDays";

export const leadDays = () => Number(localStorage.getItem(LEAD_KEY) ?? 3);
export const setLeadDays = (n: number) => localStorage.setItem(LEAD_KEY, String(n));

export type PushState = "unsupported" | "needs-install" | "denied" | "off" | "on";

const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent);
const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;

function b64ToBytes(b64: string): Uint8Array {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

// ---------- web push ----------

export async function pushState(): Promise<PushState> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    // iOS only offers push to installed web apps (Home screen).
    return isIos() && !isStandalone() ? "needs-install" : "unsupported";
  }
  if (Notification.permission === "denied") return "denied";
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  return sub ? "on" : "off";
}

export async function enablePush(days: number): Promise<void> {
  setLeadDays(days);
  const { publicKey } = await api<{ publicKey: string | null }>("/api/push/config");
  if (!publicKey) throw new Error("Der Server hat Push noch nicht eingerichtet.");
  if ((await Notification.requestPermission()) !== "granted") throw new Error("Benachrichtigungen wurden nicht erlaubt.");
  const reg = await navigator.serviceWorker.ready;
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) as BufferSource }));
  const json = sub.toJSON();
  await api("/api/push/subscriptions", { method: "POST", body: { endpoint: json.endpoint, keys: json.keys, leadDays: days } });
}

export async function disablePush(): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await api("/api/push/unsubscribe", { method: "POST", body: { endpoint: sub.endpoint } }).catch(() => undefined);
    await sub.unsubscribe();
  }
}

export async function testPush(): Promise<string> {
  const r = await api<{ delivered: number }>("/api/push/test", { method: "POST", body: {} });
  return r.delivered > 0 ? `Testnachricht an ${r.delivered} Gerät(e) geschickt.` : "Kein Gerät erreicht – bitte erneut aktivieren.";
}
