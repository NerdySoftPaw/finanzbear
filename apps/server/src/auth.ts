// Login via Cloudflare Access (AUTH_MODE=access) or passkeys (local, see passkey.ts), then app sessions.
//
// Cloudflare Access only protects /auth/*. Those endpoints read the verified Access
// identity and hand out an app session: an HttpOnly cookie for browser/PWA, or (via a
// one-time code on the finanzbear:// redirect) a bearer token for the iOS/macOS app.
// Everything under /api checks the app session itself.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";
import { now } from "./db";
import { badRequest, unauthorized } from "./error";
import { body, query, route } from "./http";
import { passkeyLoginPage } from "./passkey";
import type { State } from "./state";

export const SESSION_COOKIE = "fb_session";
const DAY = 86_400;
export const WEB_SESSION_DAYS = 90;
const DESKTOP_SESSION_DAYS = 365;
const LOGIN_CODE_SECS = 300;

export const newToken = () => randomBytes(32).toString("base64url");
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** UUIDv7 (time-ordered), like `Uuid::now_v7()`. */
export function uuidv7(): string {
  const b = randomBytes(16);
  const ms = BigInt(Date.now());
  for (let i = 0; i < 6; i++) b[i] = Number((ms >> BigInt(8 * (5 - i))) & 0xffn);
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
export const uuidv4 = () => randomUUID();

// ---------- Cloudflare Access ----------

/** Verifies `Cf-Access-Jwt-Assertion` tokens against the team's public keys (cached, refreshed on unknown kid). */
export class AccessVerifier {
  private jwks;
  constructor(
    private teamDomain: string,
    private aud: string,
    certsUrl: string,
  ) {
    this.jwks = certsUrl ? createRemoteJWKSet(new URL(certsUrl), { cacheMaxAge: 3_600_000, timeoutDuration: 10_000 }) : null;
  }
  async verify(token: string): Promise<string> {
    if (!this.jwks) throw unauthorized();
    try {
      const { payload } = await jwtVerify(token, this.jwks, { algorithms: ["RS256"], audience: this.aud, issuer: `https://${this.teamDomain}` });
      if (typeof payload.email !== "string") throw new Error("ohne E-Mail");
      return payload.email.toLowerCase();
    } catch (e) {
      console.warn(`Access-JWT abgelehnt: ${(e as Error).message}`);
      throw unauthorized();
    }
  }
}

/** E-mail of the person who passed Cloudflare Access (or the dev login). */
async function accessIdentity(s: State, c: Context, devEmail: string | undefined): Promise<string> {
  if (s.config.devLogin) {
    const e = devEmail?.trim();
    if (!e || !e.includes("@")) throw badRequest("DEV_LOGIN: ?email=… angeben");
    return e.toLowerCase();
  }
  const token = c.req.header("cf-access-jwt-assertion") ?? getCookie(c, "CF_Authorization");
  if (!token) throw unauthorized();
  return s.access.verify(token);
}

// ---------- users & sessions ----------

export interface User {
  id: string;
  email: string;
  name: string;
}

function defaultName(email: string): string {
  const local = email.split("@")[0];
  const chars = Array.from(local);
  return chars.length ? chars[0].toUpperCase() + chars.slice(1).join("") : "";
}

/** Finds or creates the user and turns pending invites into memberships. */
export function upsertUser(s: State, email: string): User {
  return s.db.tx(() => {
    const existing = s.db.get<{ id: string; name: string }>("SELECT id, name FROM users WHERE email = ?", email);
    let user: User;
    if (existing) user = { id: existing.id, email, name: existing.name };
    else {
      user = { id: uuidv7(), email, name: defaultName(email) };
      s.db.run("INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)", user.id, email, user.name, now());
    }
    s.db.run("INSERT OR IGNORE INTO plan_members (plan_id, user_id, role) SELECT plan_id, ?, 'member' FROM invites WHERE email = ?", user.id, email);
    s.db.run("DELETE FROM invites WHERE email = ?", email);
    return user;
  });
}

export function createSession(s: State, userId: string, kind: "web" | "desktop"): string {
  const token = newToken();
  const days = kind === "desktop" ? DESKTOP_SESSION_DAYS : WEB_SESSION_DAYS;
  s.db.run("INSERT INTO sessions (token_hash, user_id, kind, expires_at, created_at) VALUES (?, ?, ?, ?, ?)", hashToken(token), userId, kind, now() + days * DAY, now());
  return token;
}

export interface AuthUser {
  user: User;
  tokenHash: string;
}

function bearer(c: Context): string | undefined {
  const h = c.req.header("authorization");
  return h?.startsWith("Bearer ") ? h.slice(7).trim() : undefined;
}

/** The logged-in user: session cookie, bearer token, or (WebSocket only) `?token=`. */
export function authUser(s: State, c: Context): AuthUser {
  const token = bearer(c) ?? getCookie(c, SESSION_COOKIE) ?? (c.req.path.endsWith("/ws") ? c.req.query("token") : undefined);
  if (!token) throw unauthorized();
  const tokenHash = hashToken(token);
  const row = s.db.get<{ id: string; email: string; name: string; kind: string; expires_at: number }>(
    "SELECT u.id, u.email, u.name, s.kind, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?",
    tokenHash,
  );
  if (!row) throw unauthorized();
  const t = now();
  if (row.expires_at < t) {
    s.db.run("DELETE FROM sessions WHERE token_hash = ?", tokenHash);
    throw unauthorized();
  }
  // Sliding expiry: extend sessions that are used regularly.
  const days = row.kind === "desktop" ? DESKTOP_SESSION_DAYS : WEB_SESSION_DAYS;
  if (row.expires_at - t < (days - 1) * DAY) s.db.run("UPDATE sessions SET expires_at = ? WHERE token_hash = ?", t + days * DAY, tokenHash);
  return { user: { id: row.id, email: row.email, name: row.name }, tokenHash };
}

// ---------- endpoints ----------

const esc = (v: string) => v.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

/** DEV_LOGIN without ?email=: a minimal form (no JavaScript; the CSP forbids inline scripts). */
function devLoginForm(s: State, c: Context, email: string | undefined, keep: [string, string][]): Response | null {
  if (!s.config.devLogin || email !== undefined) return null;
  const hidden = keep.map(([k, v]) => `<input type=hidden name=${k} value="${esc(v)}">`).join("");
  return c.html(
    `<!doctype html><meta charset=utf-8><title>finanzbear Dev-Login</title><body style="font-family:sans-serif;display:grid;place-items:center;height:90vh"><form method=get><h2>Dev-Login</h2>${hidden}<input name=email type=text value=anna@example.de autocomplete=off autofocus> <button>Anmelden</button></form>`,
  );
}

/** Only allow local paths as redirect target (no open redirect). */
export const safeNext = (next: string | undefined) => (next && next.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : "/");

/** GET /auth/login and /auth/mobile (behind Cloudflare Access). */
export function registerLogin(app: Hono, s: State) {
  app.get("/auth/login", async (c) => {
    if (s.config.authMode === "local" && !s.config.devLogin) return passkeyLoginPage(s, c, false);
    const next = c.req.query("next");
    const email = c.req.query("email");
    const form = devLoginForm(s, c, email, [["next", next ?? "/"]]);
    if (form) return form;
    const user = upsertUser(s, await accessIdentity(s, c, email));
    const token = createSession(s, user.id, "web");
    console.info(`web login ${user.email}`);
    setCookie(c, SESSION_COOKIE, token, { httpOnly: true, secure: s.config.cookieSecure, sameSite: "Lax", path: "/", maxAge: WEB_SESSION_DAYS * DAY });
    return c.redirect(safeNext(next), 303);
  });

  // GET /auth/mobile?state= (behind Cloudflare Access): hands a one-time code to the
  // iOS/macOS app through its own URL scheme; /api/auth/token exchanges it for a token.
  app.get("/auth/mobile", async (c) => {
    if (s.config.authMode === "local" && !s.config.devLogin) return passkeyLoginPage(s, c, true);
    const state = c.req.query("state") ?? "";
    const email = c.req.query("email");
    if (state.length < 8 || state.length > 128 || !/^[A-Za-z0-9_-]+$/.test(state)) throw badRequest("Ungültige App-Anmeldung");
    const form = devLoginForm(s, c, email, [["state", state]]);
    if (form) return form;
    const user = upsertUser(s, await accessIdentity(s, c, email));
    const code = newToken();
    s.db.run("INSERT INTO login_codes (code_hash, user_id, expires_at) VALUES (?, ?, ?)", hashToken(code), user.id, now() + LOGIN_CODE_SECS);
    return c.redirect(`${MOBILE_CALLBACK}?code=${code}&state=${state}`, 303);
  });
}

/** Fixed target of the mobile login (no open redirect: the scheme is not a parameter). */
export const MOBILE_CALLBACK = "finanzbear://auth";

export function registerAuthApi(api: Hono, s: State) {
  route(api, "post", "/auth/token", { summary: "Einmal-Code der App-Anmeldung gegen ein Token tauschen", body: z.object({ code: z.string() }) }, async (c) => {
    const { code } = await body(c, z.object({ code: z.string() }));
    // Single use: delete and read in one statement.
    const row = s.db.get<{ user_id: string; expires_at: number }>("DELETE FROM login_codes WHERE code_hash = ? RETURNING user_id, expires_at", hashToken(code));
    if (!row || row.expires_at < now()) throw unauthorized();
    return c.json({ token: createSession(s, row.user_id, "desktop") });
  });

  route(api, "post", "/auth/logout", { summary: "Abmelden" }, (c) => {
    const a = authUser(s, c);
    s.db.run("DELETE FROM sessions WHERE token_hash = ?", a.tokenHash);
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.json({ ok: true });
  });

  route(api, "get", "/me", { summary: "Angemeldeter Nutzer" }, (c) => c.json(authUser(s, c).user));

  const UpdateMe = z.object({ name: z.string() });
  route(api, "patch", "/me", { summary: "Namen ändern", body: UpdateMe }, async (c) => {
    const a = authUser(s, c);
    const name = (await body(c, UpdateMe)).name.trim();
    if (!name || Array.from(name).length > 60) throw badRequest("Name muss 1–60 Zeichen haben");
    s.db.run("UPDATE users SET name = ? WHERE id = ?", name, a.user.id);
    return c.json({ ...a.user, name });
  });

  // Delete the own account (App Store rule 5.1.1). Plans only this user is in are deleted;
  // shared plans stay with the other members (one of them becomes owner if needed).
  route(api, "delete", "/me", { summary: "Eigenes Konto löschen" }, (c) => {
    const a = authUser(s, c);
    const uid = a.user.id;
    const deleted: string[] = [];
    const kept: string[] = [];
    s.db.tx(() => {
      const plans = s.db.all<{ id: string }>(
        "SELECT plan_id AS id FROM plan_members WHERE user_id = ? UNION SELECT id FROM plans WHERE created_by = ?",
        uid,
        uid,
      );
      for (const { id } of plans) {
        const others = s.db.all<{ user_id: string; role: string }>(
          "SELECT user_id, role FROM plan_members WHERE plan_id = ? AND user_id <> ? ORDER BY role = 'owner' DESC, user_id",
          id,
          uid,
        );
        if (others.length === 0) {
          s.db.run("DELETE FROM plans WHERE id = ?", id);
          deleted.push(id);
          continue;
        }
        const heir = others[0].user_id;
        if (others[0].role !== "owner") s.db.run("UPDATE plan_members SET role = 'owner' WHERE plan_id = ? AND user_id = ?", id, heir);
        s.db.run("UPDATE plans SET created_by = ? WHERE id = ? AND created_by = ?", heir, id, uid);
        s.db.run("UPDATE invites SET invited_by = ? WHERE plan_id = ? AND invited_by = ?", heir, id, uid);
        kept.push(id);
      }
      s.db.run("DELETE FROM invites WHERE email = ?", a.user.email);
      // Sessions, memberships, push devices, tokens, bank links … go with the user (ON DELETE CASCADE).
      s.db.run("DELETE FROM users WHERE id = ?", uid);
    });
    for (const id of deleted) s.hub.send(id, { type: "deleted" });
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.json({ ok: true, deletedPlans: deleted.length, keptPlans: kept.length });
  });

  const tours = (userId: string) => s.db.all<{ tour: string }>("SELECT tour FROM user_tours WHERE user_id = ? ORDER BY tour", userId).map((r) => r.tour);
  route(api, "get", "/me/tours", { summary: "Gesehene Touren" }, (c) => c.json(tours(authUser(s, c).user.id)));
  const ToursSeen = z.object({ tours: z.array(z.string()) });
  route(api, "post", "/me/tours", { summary: "Touren als gesehen markieren", body: ToursSeen }, async (c) => {
    const a = authUser(s, c);
    const req = await body(c, ToursSeen);
    if (req.tours.length > 50 || req.tours.some((t) => t === "" || Buffer.byteLength(t) > 64)) throw badRequest("Ungültige Tour");
    s.db.tx(() => req.tours.forEach((t) => s.db.run("INSERT OR IGNORE INTO user_tours (user_id, tour, seen_at) VALUES (?, ?, ?)", a.user.id, t, now())));
    return c.json(tours(a.user.id));
  });
  route(api, "delete", "/me/tours", { summary: "Alle Touren wieder zeigen" }, (c) => {
    const a = authUser(s, c);
    s.db.run("DELETE FROM user_tours WHERE user_id = ?", a.user.id);
    return c.json([]);
  });
}

export { query };
