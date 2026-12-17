// Further login methods (Apple, Google) for the same person, via Auth0 account linking.
//
// The login itself runs through Cloudflare Access → Auth0 and finanzbear only sees the
// e-mail. Once an Apple/Google identity is linked to the person's Auth0 user, Auth0 returns
// that user's e-mail for it too – so Access and `upsertUser` need no changes, and even an
// Apple "hide my email" address ends up in the right finanzbear account.
//
// Flow: POST /me/logins/link → Auth0 /authorize (own "finanzbear Link" app, forced login
// with the chosen connection) → GET /link/callback (code exchange, no session) → back to
// the client with a one-time result token → POST /me/logins/complete links the identity,
// but only for the logged-in user who started it (the token alone is not enough).
import { createHash, randomBytes } from "node:crypto";
import type { Context, Hono } from "hono";
import { decodeJwt } from "jose";
import { z } from "zod";
import { authUser } from "./auth";
import { now } from "./db";
import { AppError, badRequest, forbidden, notFound } from "./error";
import { body, route } from "./http";
import type { State } from "./state";

/** Connections a user can add (Auth0 connection name → label). */
export const LINKABLE: Record<string, string> = { apple: "Apple", "google-oauth2": "Google" };
const LABELS: Record<string, string> = { ...LINKABLE, auth0: "E-Mail & Passwort" };
const TTL = 600;
export const APP_LINK_CALLBACK = "finanzbear://link";

interface Pending {
  userId: string;
  connection: string;
  nonce: string;
  verifier: string;
  app: boolean;
  created: number;
}
interface Result {
  userId: string;
  sub: string;
  created: number;
}
interface Auth0Identity {
  provider: string;
  user_id: string;
  connection: string;
  isSocial?: boolean;
  profileData?: { email?: string };
}
interface Auth0User {
  user_id: string;
  email?: string;
  email_verified?: boolean;
  created_at?: string;
  identities: Auth0Identity[];
}

/** Per server state: pending logins, results, management token (one pod; a restart only drops running links). */
class LinkStore {
  pending = new Map<string, Pending>();
  results = new Map<string, Result>();
  token: { value: string; until: number } | null = null;
  sweep() {
    const t = now() - TTL;
    for (const [k, v] of this.pending) if (v.created < t) this.pending.delete(k);
    for (const [k, v] of this.results) if (v.created < t) this.results.delete(k);
  }
}
const stores = new WeakMap<State, LinkStore>();
const store = (s: State) => stores.get(s) ?? (stores.set(s, new LinkStore()), stores.get(s)!);

export const linkConfigured = (s: State) => !!(s.config.auth0Domain && s.config.auth0MgmtDomain && s.config.auth0LinkClientId && s.config.auth0LinkClientSecret);
const b64url = (b: Buffer) => b.toString("base64url");
const redirectUri = (s: State) => `${s.config.publicUrl}/api/link/callback`;

class Upstream extends Error {}

async function mgmtToken(s: State): Promise<string> {
  const st = store(s);
  if (st.token && st.token.until > now()) return st.token.value;
  const r = await s.fetch(`https://${s.config.auth0MgmtDomain}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      grant_type: "client_credentials",
      client_id: s.config.auth0LinkClientId,
      client_secret: s.config.auth0LinkClientSecret,
      audience: `https://${s.config.auth0MgmtDomain}/api/v2/`,
    }),
  });
  if (!r.ok) throw new Upstream(`Auth0-Token: ${r.status}`);
  const t = (await r.json()) as { access_token: string; expires_in: number };
  st.token = { value: t.access_token, until: now() + Math.max(60, t.expires_in - 300) };
  return t.access_token;
}

async function mgmt<T>(s: State, method: string, path: string, payload?: unknown): Promise<T> {
  const r = await s.fetch(`https://${s.config.auth0MgmtDomain}/api/v2${path}`, {
    method,
    headers: { authorization: `Bearer ${await mgmtToken(s)}`, "content-type": "application/json" },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  if (!r.ok) throw new Upstream(`Auth0 ${method} ${path.split("?")[0]}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return (r.status === 204 ? null : await r.json()) as T;
}

/** The Auth0 user behind a finanzbear login: same e-mail; the one that already holds linked identities wins. */
async function primaryOf(s: State, email: string): Promise<Auth0User> {
  const users = await mgmt<Auth0User[]>(s, "GET", `/users-by-email?email=${encodeURIComponent(email)}`);
  if (users.length === 0) throw badRequest("Kein Auth0-Konto zu deiner E-Mail gefunden.");
  const db = (u: Auth0User) => Number(u.identities.some((i) => i.provider === "auth0"));
  users.sort((a, b) => b.identities.length - a.identities.length || db(b) - db(a) || String(a.created_at).localeCompare(String(b.created_at)));
  return users[0];
}

const subOf = (i: Auth0Identity) => `${i.provider}|${i.user_id}`;

function out(u: Auth0User) {
  return u.identities.map((i, n) => ({
    provider: i.provider,
    userId: i.user_id,
    label: LABELS[i.connection] ?? LABELS[i.provider] ?? i.connection,
    email: n === 0 ? (u.email ?? null) : (i.profileData?.email ?? null),
    primary: n === 0,
  }));
}

const wrap = async <T>(f: () => Promise<T>): Promise<T> => {
  try {
    return await f();
  } catch (e) {
    if (e instanceof Upstream) throw new AppError(500, "Anmeldedienst nicht erreichbar", e.message);
    throw e;
  }
};

function back(c: Context, app: boolean, params: Record<string, string>) {
  const q = new URLSearchParams(params).toString();
  return c.redirect(`${app ? APP_LINK_CALLBACK : "/"}?${q}`, 303);
}

/** Code → id token → Auth0 user id of the login that was just made. */
async function finish(s: State, c: Context, p: Pending): Promise<string> {
  const q = c.req.query();
  if (q.error !== undefined) throw new Error(q.error === "access_denied" ? "Anmeldung abgebrochen." : (q.error_description ?? q.error));
  if (!q.code) throw new Error("Keine Anmeldung erhalten.");
  const r = await s.fetch(`https://${s.config.auth0Domain}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      grant_type: "authorization_code",
      client_id: s.config.auth0LinkClientId,
      client_secret: s.config.auth0LinkClientSecret,
      code: q.code,
      code_verifier: p.verifier,
      redirect_uri: redirectUri(s),
    }),
  });
  if (!r.ok) {
    console.warn(`link: code exchange ${r.status} ${(await r.text()).slice(0, 200)}`);
    throw new Error("Anmeldung konnte nicht bestätigt werden.");
  }
  const { id_token } = (await r.json()) as { id_token?: string };
  // Received directly from Auth0 over TLS with our client secret (OIDC Core 3.1.3.7):
  // the claims are checked, the signature need not be.
  const claims = id_token ? decodeJwt(id_token) : null;
  if (
    !claims ||
    claims.iss !== `https://${s.config.auth0Domain}/` ||
    claims.aud !== s.config.auth0LinkClientId ||
    claims.nonce !== p.nonce ||
    typeof claims.sub !== "string" ||
    (claims.exp ?? 0) < now()
  )
    throw new Error("Anmeldung ungültig.");
  return claims.sub;
}

export function registerLink(api: Hono, s: State) {
  route(api, "get", "/me/logins", { summary: "Anmeldemethoden des eigenen Kontos" }, async (c) => {
    const a = authUser(s, c);
    if (!linkConfigured(s)) return c.json({ enabled: false, logins: [], linkable: [] });
    return wrap(async () => {
      const u = await primaryOf(s, a.user.email);
      const have = new Set(u.identities.map((i) => i.connection));
      return c.json({ enabled: true, logins: out(u), linkable: Object.entries(LINKABLE).map(([connection, label]) => ({ connection, label, linked: have.has(connection) })) });
    });
  });

  const Start = z.object({ connection: z.enum(Object.keys(LINKABLE) as [string, ...string[]]), app: z.boolean().optional() });
  route(api, "post", "/me/logins/link", { summary: "Weitere Anmeldemethode verknüpfen → URL der Anmeldeseite", body: Start }, async (c) => {
    const a = authUser(s, c);
    if (!linkConfigured(s)) throw notFound();
    const req = await body(c, Start);
    const st = store(s);
    st.sweep();
    const state = b64url(randomBytes(24));
    const p: Pending = { userId: a.user.id, connection: req.connection, nonce: b64url(randomBytes(16)), verifier: b64url(randomBytes(32)), app: !!req.app, created: now() };
    st.pending.set(state, p);
    const url = new URL(`https://${s.config.auth0Domain}/authorize`);
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: s.config.auth0LinkClientId,
      redirect_uri: redirectUri(s),
      scope: "openid email",
      connection: req.connection,
      prompt: "login",
      state,
      nonce: p.nonce,
      code_challenge: b64url(createHash("sha256").update(p.verifier).digest()),
      code_challenge_method: "S256",
    }).toString();
    return c.json({ url: url.toString() });
  });

  // No session: the browser comes back from Auth0. Hands out a one-time result token.
  route(api, "get", "/link/callback", { summary: "Rückkehr vom Anmeldedienst" }, async (c) => {
    const st = store(s);
    st.sweep();
    const state = c.req.query("state") ?? "";
    const p = st.pending.get(state);
    st.pending.delete(state);
    if (!p) return back(c, false, { link_error: "Anmeldung abgelaufen – bitte noch einmal versuchen." });
    try {
      const sub = await finish(s, c, p);
      const token = b64url(randomBytes(24));
      st.results.set(token, { userId: p.userId, sub, created: now() });
      return back(c, p.app, { link: token });
    } catch (e) {
      return back(c, p.app, { link_error: (e as Error).message });
    }
  });

  const Complete = z.object({ token: z.string().min(1).max(100) });
  route(api, "post", "/me/logins/complete", { summary: "Verknüpfung abschließen", body: Complete }, async (c) => {
    const a = authUser(s, c);
    if (!linkConfigured(s)) throw notFound();
    const { token } = await body(c, Complete);
    const st = store(s);
    st.sweep();
    const r = st.results.get(token);
    if (!r) throw badRequest("Verknüpfung abgelaufen – bitte noch einmal versuchen.");
    st.results.delete(token);
    if (r.userId !== a.user.id) throw forbidden();
    return wrap(async () => {
      try {
        return await completeLink(c, a.user, r.sub);
      } catch (e) {
        console.warn(`link: ${a.user.email} + ${r.sub.split("|")[0]} abgelehnt: ${(e as Error).message}`);
        throw e;
      }
    });
  });

  /** Links the login `sub` to the Auth0 user behind `user`. */
  async function completeLink(c: Context, user: { id: string; email: string }, sub: string) {
    const primary = await primaryOf(s, user.email);
    if (sub === primary.user_id || primary.identities.some((i) => subOf(i) === sub)) return c.json({ ok: true, already: true, logins: out(primary) });
    const other = await mgmt<Auth0User>(s, "GET", `/users/${encodeURIComponent(sub)}`);
    if (other.identities.length > 1) throw badRequest("Diese Anmeldung hat selbst schon weitere Methoden verknüpft – bitte dort zuerst trennen.");
    // Another finanzbear account with this login's e-mail would be orphaned (that e-mail
    // stops arriving after linking): fine if it is empty (it is removed), refused otherwise.
    const email = other.email?.toLowerCase() ?? "";
    let orphan: string | null = null;
    if (email && email !== user.email) {
      const owner = s.db.get<{ id: string }>("SELECT id FROM users WHERE email = ?", email);
      if (owner && owner.id !== user.id) {
        const used = s.db.get("SELECT 1 AS x FROM plan_members WHERE user_id = ? UNION SELECT 1 FROM plans WHERE created_by = ?", owner.id, owner.id);
        if (used) throw badRequest(`Mit dieser Anmeldung gibt es schon ein eigenes finanzbear-Konto mit Plänen (${email}). Lösche es zuerst oder nutze eine andere Anmeldung.`);
        orphan = owner.id;
      }
    }
    const i = other.identities[0];
    await mgmt(s, "POST", `/users/${encodeURIComponent(primary.user_id)}/identities`, { provider: i.provider, user_id: i.user_id });
    if (orphan) {
      s.db.tx(() => {
        s.db.run("DELETE FROM invites WHERE email = ?", email);
        s.db.run("DELETE FROM users WHERE id = ?", orphan);
      });
      console.info(`link: leeres Konto ${email} entfernt`);
    }
    console.info(`link: ${user.email} + ${i.provider}`);
    const after = await mgmt<Auth0User>(s, "GET", `/users/${encodeURIComponent(primary.user_id)}`);
    return c.json({ ok: true, already: false, logins: out(after) });
  }

  // Unlinks and deletes the separated login, so it can't sign in on its own afterwards.
  route(api, "delete", "/me/logins/:provider/:userId", { summary: "Anmeldemethode entfernen" }, async (c) => {
    const a = authUser(s, c);
    if (!linkConfigured(s)) throw notFound();
    const provider = c.req.param("provider")!;
    const userId = c.req.param("userId")!;
    return wrap(async () => {
      const primary = await primaryOf(s, a.user.email);
      const n = primary.identities.findIndex((i) => i.provider === provider && i.user_id === userId);
      if (n < 0) throw notFound();
      if (n === 0) throw badRequest("Die Hauptanmeldung kann nicht entfernt werden.");
      const left = await mgmt<Auth0Identity[]>(s, "DELETE", `/users/${encodeURIComponent(primary.user_id)}/identities/${encodeURIComponent(provider)}/${encodeURIComponent(userId)}`);
      await mgmt(s, "DELETE", `/users/${encodeURIComponent(`${provider}|${userId}`)}`).catch((e) => console.warn(`link: getrennten Nutzer löschen: ${(e as Error).message}`));
      console.info(`unlink: ${a.user.email} - ${provider}`);
      return c.json({ ok: true, logins: out({ ...primary, identities: left }) });
    });
  });
}
