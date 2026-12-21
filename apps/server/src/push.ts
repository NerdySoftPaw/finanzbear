// Reminders: web push (VAPID, RFC 8291) for browsers/PWAs, a reminder list for the
// desktop app, and the background job.
import { createECDH } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  assemble,
  bankAlerts,
  diffDays,
  forecastWarnings,
  isFor,
  JOINT,
  milestones,
  monthClose,
  monthSummary,
  transferChange,
  upcoming,
  weeklyDigest,
  type Entity,
  type IsoDate,
  type Project,
  type Reminder,
} from "@finanzbear/core";
import type { Hono } from "hono";
import * as webpush from "web-push";
import { z } from "zod";
import { apnsEndpoint, parseApnsEndpoint } from "./apns";
import { authUser } from "./auth";
import { now } from "./db";
import { badRequest } from "./error";
import { fetchPrices, priceAlarms, usualStations } from "./fuel";
import { takeMissing } from "./history";
import { body, query, route } from "./http";
import { reqLang, userLang, type Lang } from "./i18n";
import { dateIn, msg } from "./messages";
import { requireMember } from "./plans";
import type { State } from "./state";
import { changesSince } from "./sync";
import { localDate, localToday } from "./time";

const DEFAULT_LEAD_DAYS = 3;
const MAX_LEAD_DAYS = 14;
const clampLead = (n: number) => Math.min(Math.max(Math.trunc(n), 0), MAX_LEAD_DAYS);

/** VAPID key pair (`VAPID_PRIVATE_KEY`, base64url of the raw 32-byte P-256 scalar). */
export class Vapid {
  /** Uncompressed public key, base64url – the browser's applicationServerKey. */
  readonly publicKey: string;
  constructor(
    readonly privateKey: string,
    readonly subject: string,
  ) {
    const raw = Buffer.from(privateKey.trim(), "base64url");
    if (raw.length !== 32) throw new Error("VAPID_PRIVATE_KEY: erwartet 32 Bytes (base64url)");
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(raw);
    this.publicKey = ecdh.getPublicKey().toString("base64url");
  }

  /** New random key pair as [private, public], base64url. */
  static generate(): [string, string] {
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    return [ecdh.getPrivateKey().toString("base64url"), ecdh.getPublicKey().toString("base64url")];
  }
}

interface Subscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

type SendResult = "ok" | "gone" | { failed: string };

async function send(s: State, sub: Subscription, payload: unknown): Promise<SendResult> {
  const device = parseApnsEndpoint(sub.endpoint);
  if (device) return s.apns ? s.apns.send(device.env, device.token, payload) : { failed: "APNs nicht konfiguriert" };
  if (!s.vapid) return { failed: "VAPID nicht konfiguriert" };
  let req;
  try {
    if (Buffer.from(sub.auth, "base64url").length !== 16) return { failed: "auth hat nicht 16 Bytes" };
    req = webpush.generateRequestDetails({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(payload), {
      vapidDetails: { subject: s.vapid.subject, publicKey: s.vapid.publicKey, privateKey: s.vapid.privateKey },
      TTL: 24 * 3600,
    });
  } catch (e) {
    return { failed: (e as Error).message };
  }
  try {
    const r = await s.fetch(req.endpoint, { method: "POST", headers: req.headers as Record<string, string>, body: req.body as Uint8Array<ArrayBuffer> | null });
    if (r.ok) return "ok";
    if (r.status === 404 || r.status === 410) return "gone";
    return { failed: `${r.status} ${await r.text().catch(() => "")}` };
  } catch (e) {
    return { failed: (e as Error).message };
  }
}

/** Sends to all subscriptions of a user; returns how many succeeded. */
export async function sendToUser(s: State, userId: string, payload: unknown): Promise<number> {
  const subs = s.db.all<Subscription>("SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?", userId);
  let ok = 0;
  for (const sub of subs) {
    const r = await send(s, sub, payload);
    if (r === "ok") ok++;
    else if (r === "gone") s.db.run("DELETE FROM push_subscriptions WHERE endpoint = ?", sub.endpoint);
    else console.warn(`Push fehlgeschlagen (${userId}): ${r.failed}`);
  }
  return ok;
}

// ---------- reminders ----------

export function loadProject(s: State, planId: string, today: IsoDate): Project {
  const { entities } = changesSince(s, planId, 0);
  const ents: Entity[] = entities.map((e) => ({ kind: e.kind, id: e.id, data: e.data, createdSeq: e.createdSeq, deleted: e.deleted }));
  return assemble(ents, Number(today.slice(0, 4)), today.slice(0, 7));
}

/** Bank consents ending within two weeks (or already ended): one reminder per consent. */
function bankReminders(s: State, planId: string, today: IsoDate, lang: Lang = "de"): Reminder[] {
  return s.db
    .all<{ account: string; aspsp_name: string; valid_until: number }>("SELECT account, aspsp_name, valid_until FROM bank_links WHERE plan_id = ? AND valid_until < ?", planId, now() + 14 * 86400)
    .map(({ account, aspsp_name: bank, valid_until: until }) => {
      const end = localDate(s.config.timezone, until);
      const body = msg(lang, end < today ? "push.bank.ended" : "push.bank.ending", { bank, date: dateIn(end, lang) });
      return { key: `bank:${account}:${until}`, kind: "bank", owner: JOINT, title: msg(lang, "push.bank.title"), body, date: end, amount: null };
    });
}

/** Push when the last restore test of the Litestream backups failed or is older than 9 days. */
export function backupReminder(s: State, today: IsoDate, lang: Lang = "de"): Reminder | null {
  if (s.config.databasePath === ":memory:") return null;
  let check: { checkedAt?: unknown; ok?: unknown; detail?: unknown };
  try {
    check = JSON.parse(readFileSync(join(dirname(s.config.databasePath), "backup-check.json"), "utf8"));
  } catch {
    return null; // no status file = test not set up
  }
  if (typeof check.checkedAt !== "string" || typeof check.ok !== "boolean" || Number.isNaN(Date.parse(check.checkedAt))) return null;
  const checked = localDate(s.config.timezone, Math.floor(Date.parse(check.checkedAt) / 1000));
  const stale = diffDays(today, checked) > 9;
  if (check.ok && !stale) return null;
  const detail = typeof check.detail === "string" ? check.detail : "";
  const body = msg(lang, check.ok ? "push.backup.stale" : "push.backup.failed", { date: dateIn(checked, lang), detail });
  return { key: `backup:${checked}:${check.ok ? "stale" : "failed"}`, kind: "backup", owner: JOINT, title: msg(lang, "push.backup.title"), body, date: today, amount: null };
}

/** One pass of the job: send everything due that was not sent yet. */
export async function runOnce(s: State): Promise<number> {
  const [today, hour] = localToday(s.config.timezone);
  // Users with at least one subscription, per plan, with their person and lead time.
  const rows = s.db.all<{ user_id: string; plan_id: string; person_id: string | null; lead: number }>(
    `SELECT m.user_id, m.plan_id, m.person_id, MAX(s.lead_days) AS lead
     FROM plan_members m JOIN push_subscriptions s ON s.user_id = m.user_id
     GROUP BY m.user_id, m.plan_id`,
  );
  let sent = 0;
  const projects = new Map<string, Project>();
  for (const row of rows) {
    let project = projects.get(row.plan_id);
    if (!project) projects.set(row.plan_id, (project = loadProject(s, row.plan_id, today)));
    const planName = s.db.get<{ name: string }>("SELECT name FROM plans WHERE id = ?", row.plan_id)!.name;
    // In the recipient's language (plan names stay as they are).
    const lang = userLang(s, row.user_id);
    const due: Reminder[] = [...upcoming(project, today, clampLead(row.lead), lang)];
    const add = (r: Reminder | null) => r && due.push(r);
    add(monthSummary(project, today, lang));
    due.push(...forecastWarnings(project, today, lang));
    add(weeklyDigest(project, today, lang));
    add(monthClose(project, today, lang));
    due.push(...milestones(project, today, lang), ...transferChange(project, today, lang));
    add(backupReminder(s, today, lang));
    due.push(...bankAlerts(project, today, lang), ...bankReminders(s, row.plan_id, today, lang));
    if (hour < 22 && project.vehicles.some((v) => v.priceAlert != null)) {
      const p = project;
      const ids = p.vehicles.filter((v) => v.priceAlert != null).flatMap((v) => usualStations(p, v.id, 5).map(([id]) => id));
      try {
        due.push(...priceAlarms(p, await fetchPrices(s, ids), today, lang));
      } catch (e) {
        console.warn(`Preisalarm: ${(e as Error).message}`);
      }
    }
    for (const r of due.filter((r) => isFor(r, row.person_id))) {
      if (s.db.get("SELECT 1 FROM reminders_sent WHERE user_id = ? AND plan_id = ? AND key = ?", row.user_id, row.plan_id, r.key)) continue;
      // The monthly summary opens the monthly report of that month.
      const url = r.key.startsWith("summary:") ? `/?bericht=${r.key.slice("summary:".length)}` : "/";
      const payload = { title: r.title, body: `${r.body} · ${planName}`, tag: r.key, url };
      if ((await sendToUser(s, row.user_id, payload)) > 0) {
        s.db.run("INSERT OR IGNORE INTO reminders_sent (user_id, plan_id, key, sent_at) VALUES (?, ?, ?, ?)", row.user_id, row.plan_id, r.key, now());
        sent++;
      }
    }
  }
  return sent;
}

/** Background job, every 15 minutes: monthly snapshots and (with VAPID) reminders from REMINDER_HOUR on. */
export function startScheduler(s: State): () => void {
  if (!s.vapid) console.info("Web-Push aus (VAPID_PRIVATE_KEY nicht gesetzt)");
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const [today, hour] = localToday(s.config.timezone);
      try {
        const n = takeMissing(s, today);
        if (n) console.info(`${n} Monatsstand/-stände gespeichert`);
      } catch (e) {
        console.error(`Monatsstände: ${(e as Error).message}`);
      }
      if (!s.vapid || hour < s.config.reminderHour) return;
      try {
        const n = await runOnce(s);
        if (n) console.info(`${n} Erinnerung(en) verschickt`);
      } catch (e) {
        console.error(`Erinnerungen: ${(e as Error).message}`);
      }
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(tick, 15 * 60_000);
  return () => clearInterval(timer);
}

// ---------- endpoints ----------

const Days = z.object({ days: z.coerce.number().int().optional() });
const Subscribe = z.object({ endpoint: z.string(), keys: z.object({ p256dh: z.string(), auth: z.string() }), leadDays: z.number().int().nullish() });
const Endpoint = z.object({ endpoint: z.string() });
const ApnsDevice = z.object({ token: z.string(), env: z.enum(["sandbox", "production"]), leadDays: z.number().int().nullish() });
const MeInPlan = z.object({ personId: z.string().nullish() });

export function registerPush(api: Hono, s: State) {
  // What is due soon for me (desktop app, in-app list).
  route(api, "get", "/plans/:id/reminders", { summary: "Bald fällige Erinnerungen für mich", query: Days }, (c) => {
    const a = authUser(s, c);
    const planId = c.req.param("id")!;
    requireMember(s, planId, a.user.id);
    const person = s.db.get<{ person_id: string | null }>("SELECT person_id FROM plan_members WHERE plan_id = ? AND user_id = ?", planId, a.user.id)!.person_id;
    const [today] = localToday(s.config.timezone);
    const project = loadProject(s, planId, today);
    const days = clampLead(query(c, Days).days ?? DEFAULT_LEAD_DAYS);
    return c.json(upcoming(project, today, days, reqLang(s, c, a.user.id)).filter((r) => isFor(r, person)));
  });

  route(api, "get", "/push/config", { summary: "VAPID-Schlüssel, APNs verfügbar?" }, (c) => c.json({ publicKey: s.vapid?.publicKey ?? null, apns: !!s.apns }));

  // iOS app: device token from APNs. Stored like a web push subscription (endpoint "apns:…").
  route(api, "post", "/push/apns", { summary: "iPhone für Push anmelden", body: ApnsDevice }, async (c) => {
    const a = authUser(s, c);
    const req = await body(c, ApnsDevice);
    const endpoint = apnsEndpoint(req.env, req.token.toLowerCase());
    if (!parseApnsEndpoint(endpoint)) throw badRequest("err.deviceToken");
    const lead = clampLead(req.leadDays ?? DEFAULT_LEAD_DAYS);
    s.db.run(
      `INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth, lead_days, user_agent, created_at) VALUES (?, ?, '', '', ?, 'iOS-App', ?)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, lead_days = excluded.lead_days`,
      endpoint,
      a.user.id,
      lead,
      now(),
    );
    return c.json({ ok: true, endpoint, leadDays: lead, apns: !!s.apns });
  });

  route(api, "post", "/push/subscriptions", { summary: "Push-Abo speichern", body: Subscribe }, async (c) => {
    const a = authUser(s, c);
    const req = await body(c, Subscribe);
    // Push services are always https; plain http only for local development/tests.
    const schemeOk = req.endpoint.startsWith("https://") || (s.config.devLogin && req.endpoint.startsWith("http://127.0.0.1"));
    if (!schemeOk || Buffer.byteLength(req.endpoint) > 1000) throw badRequest("err.pushEndpoint");
    const ua = Array.from(c.req.header("user-agent") ?? "")
      .slice(0, 200)
      .join("");
    const lead = clampLead(req.leadDays ?? DEFAULT_LEAD_DAYS);
    s.db.run(
      `INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth, lead_days, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
         lead_days = excluded.lead_days, user_agent = excluded.user_agent`,
      req.endpoint,
      a.user.id,
      req.keys.p256dh,
      req.keys.auth,
      lead,
      ua,
      now(),
    );
    return c.json({ ok: true, leadDays: lead });
  });

  route(api, "post", "/push/unsubscribe", { summary: "Push-Abo löschen", body: Endpoint }, async (c) => {
    const a = authUser(s, c);
    s.db.run("DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?", (await body(c, Endpoint)).endpoint, a.user.id);
    return c.json({ ok: true });
  });

  route(api, "post", "/push/test", { summary: "Test-Benachrichtigung an alle meine Geräte" }, async (c) => {
    const a = authUser(s, c);
    const delivered = await sendToUser(s, a.user.id, { title: "finanzbear", body: msg(userLang(s, a.user.id), "push.test", { name: a.user.name }), tag: "test", url: "/" });
    return c.json({ delivered });
  });

  // "Ich bin …"
  route(api, "patch", "/plans/:id/me", { summary: "Welche Person des Plans ich bin", body: MeInPlan }, async (c) => {
    const a = authUser(s, c);
    const planId = c.req.param("id")!;
    requireMember(s, planId, a.user.id);
    const personId = (await body(c, MeInPlan)).personId ?? null;
    s.db.run("UPDATE plan_members SET person_id = ? WHERE plan_id = ? AND user_id = ?", personId, planId, a.user.id);
    return c.json({ personId });
  });
}
