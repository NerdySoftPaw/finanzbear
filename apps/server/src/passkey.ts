// Own login with passkeys (WebAuthn) – for self-hosted servers and, after the move, the
// hosted one. No passwords and no open sign-up: an account comes from the setup link a
// fresh server prints to its log, or from an invite link (plan invite / `invite` command).
//
// The pages under /auth serve the browser and the iOS/macOS app alike (the app opens
// /auth/mobile in a system web sheet). After a passkey ceremony the server hands out its
// usual sessions: an HttpOnly cookie, or for the app a one-time code on finanzbear://auth.
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import type { Context, Hono } from "hono";
import { setCookie } from "hono/cookie";
import { z } from "zod";
import { authUser, createSession, optionalUserId, hashToken, MOBILE_CALLBACK, newToken, safeNext, SESSION_COOKIE, upsertUser, uuidv7, WEB_SESSION_DAYS, type User } from "./auth";
import { now } from "./db";
import { AppError, badRequest, notFound, unauthorized } from "./error";
import { body, route } from "./http";
import { reqLang, type Lang } from "./i18n";
import { msg, text } from "./messages";
import type { State } from "./state";

const DAY = 86_400;
const FLOW_SECS = 300;
const INVITE_DAYS = 7;
const SETUP_DAYS = 1;
const LOGIN_CODE_SECS = 300;
const RP_NAME = "finanzbear";

const origin = (s: State) => new URL(s.config.publicUrl).origin;
const rpId = (s: State) => new URL(s.config.publicUrl).hostname;

// ---------- links (setup / invite) ----------

const userCount = (s: State) => s.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM users")!.n;

/** A fresh server (no accounts yet): a new setup link, printed to the log at start. */
export function ensureSetupLink(s: State): string | null {
  if (userCount(s) > 0) return null;
  const token = newToken();
  s.db.tx(() => {
    s.db.run("DELETE FROM auth_links WHERE kind = 'setup'");
    s.db.run("INSERT INTO auth_links (token_hash, kind, created_at, expires_at) VALUES (?, 'setup', ?, ?)", hashToken(token), now(), now() + SETUP_DAYS * DAY);
  });
  return `${s.config.publicUrl}/auth/setup?code=${token}`;
}

/** Invite link for an e-mail address (replaces older ones for it). */
export function createInviteLink(s: State, email: string, createdBy: string | null): string {
  const token = newToken();
  s.db.tx(() => {
    s.db.run("DELETE FROM auth_links WHERE kind = 'invite' AND email = ?", email);
    s.db.run(
      "INSERT INTO auth_links (token_hash, kind, email, created_by, created_at, expires_at) VALUES (?, 'invite', ?, ?, ?, ?)",
      hashToken(token),
      email,
      createdBy,
      now(),
      now() + INVITE_DAYS * DAY,
    );
  });
  return `${s.config.publicUrl}/auth/invite/${token}`;
}

export interface LinkRow {
  token_hash: string;
  kind: "invite" | "setup";
  email: string | null;
  expires_at: number;
}

export function findLink(s: State, kind: LinkRow["kind"], token: string): LinkRow | null {
  const row = s.db.get<LinkRow>("SELECT token_hash, kind, email, expires_at FROM auth_links WHERE token_hash = ? AND kind = ?", hashToken(token), kind);
  if (!row || row.expires_at < now()) return null;
  if (kind === "setup" && userCount(s) > 0) return null;
  return row;
}

// ---------- pages ----------

const esc = (v: string) => v.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const STYLE = `
:root{color-scheme:dark}*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0f1215;color:#f0f1f2;font:16px/1.5 -apple-system,system-ui,"Inter",sans-serif;padding:24px}
main{width:100%;max-width:380px;text-align:center}
img{width:96px;height:96px;border-radius:22px;margin-bottom:12px}
h1{font-size:24px;margin:0 0 6px}p{color:#a2acb4;margin:0 0 20px}
form{display:grid;gap:12px;text-align:left}
label{font-size:13px;color:#a2acb4;display:grid;gap:4px}
input{font:inherit;color:inherit;background:#161b1f;border:1px solid #2a3238;border-radius:12px;padding:12px 14px}
input:focus{outline:2px solid #00ccf0;border-color:transparent}
button{font:inherit;font-weight:600;border:0;border-radius:999px;padding:13px 18px;background:#00ccf0;color:#0f1215;cursor:pointer;margin-top:4px}
button:disabled{opacity:.6;cursor:default}
.alt{display:block;font-weight:600;border:1px solid #2a3238;border-radius:999px;padding:12px 18px;color:#f0f1f2;text-decoration:none;margin-top:12px}
.alt:hover{border-color:#a2acb4}
.or{font-size:13px;color:#7b8893;margin:16px 0 0}
.err{color:#ff4f6d;min-height:1.5em;margin:12px 0 0;font-size:14px}
.hint{font-size:13px;color:#7b8893;margin-top:20px}`;

/** Texts of the browser script (it is a static file: CSP allows no inline scripts). */
const scriptTexts = (lang: Lang): Record<string, string> => ({
  "t-nopasskeys": msg(lang, "page.js.noPasskeys"),
  "t-error": msg(lang, "page.js.error"),
  "t-cancelled": msg(lang, "page.js.cancelled"),
  "t-exists": msg(lang, "page.js.exists"),
});

/** A login page in `lang`; `lead` and `inner` are HTML (texts in them escaped by the caller). */
export function page(c: Context, lang: Lang, title: string, lead: string, inner: string, data: Record<string, string>, status: 200 | 502 = 200): Response {
  const attrs = Object.entries({ ...data, ...scriptTexts(lang) })
    .map(([k, v]) => ` data-${k}="${esc(v)}"`)
    .join("");
  return c.html(
    `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} – finanzbear</title><link rel="icon" href="/favicon.png"><style>${STYLE}</style></head>` +
      `<body><main id="fb-auth"${attrs}><img src="/icon-192.png" alt=""><h1>${esc(title)}</h1><p>${lead}</p>${inner}<p class="err" id="err" role="alert"></p></main>` +
      `<script src="/auth/passkey.js" defer></script></body></html>`,
    status,
  );
}

/** "Mit <Anbieter> anmelden", when an OIDC provider is configured. */
function oidcButton(s: State, lang: Lang, verb: "page.oidc.login" | "page.oidc.accept", params: Record<string, string>): string {
  if (!s.config.oidcIssuer) return "";
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  return `<p class="or">${esc(msg(lang, "page.or"))}</p><a class="alt" href="${esc(`/auth/oidc/start${q ? `?${q}` : ""}`)}">${esc(msg(lang, verb, { provider: s.config.oidcName }))}</a>`;
}

/** Language of a login page: the signed-in user's, else the browser's. */
export const pageLang = (s: State, c: Context): Lang => reqLang(s, c, optionalUserId(s, c));

const loginPage = (s: State, c: Context, next: string, state: string) => {
  const lang = pageLang(s, c);
  return page(
    c,
    lang,
    msg(lang, "page.login.title"),
    esc(msg(lang, "page.login.lead")),
    `<form id="f"><button id="go" type="submit">${esc(msg(lang, "page.login.button"))}</button></form>${oidcButton(s, lang, "page.oidc.login", { next, state })}<p class="hint">${esc(msg(lang, "page.login.hint"))}</p>`,
    { mode: "login", next, state },
  );
};

const registerForm = (lang: Lang, withEmail: string | null) => {
  const email = esc(msg(lang, "page.email"));
  return (
    `<form id="f">` +
    (withEmail === null ? `<label>${email}<input name="email" type="email" required autocomplete="email"></label>` : `<label>${email}<input value="${esc(withEmail)}" disabled></label>`) +
    `<label>${esc(msg(lang, "page.name"))}<input name="name" required maxlength="60" autocomplete="name"></label>` +
    `<button id="go" type="submit">${esc(msg(lang, "page.createPasskey"))}</button></form>`
  );
};

// The browser side: plain JavaScript (CSP: no inline scripts), WebAuthn JSON helpers of
// current browsers (Safari 18+, Chrome 129+, Firefox 119+).
const SCRIPT = `(() => {
  const root = document.getElementById("fb-auth");
  const form = document.getElementById("f");
  const go = document.getElementById("go");
  const err = document.getElementById("err");
  if (!root || !form) return;
  const d = root.dataset;
  if (!window.PublicKeyCredential || !PublicKeyCredential.parseRequestOptionsFromJSON) {
    err.textContent = d.tNopasskeys;
    go.disabled = true;
    return;
  }
  async function call(path, payload) {
    const r = await fetch("/api/auth/passkey/" + path, { method: "POST", headers: { "content-type": "application/json", "x-finanzbear": "1" }, body: JSON.stringify(payload) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || d.tError + " " + r.status);
    return j;
  }
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    err.textContent = "";
    go.disabled = true;
    try {
      const where = { next: d.next || "/", state: d.state || "" };
      let done;
      if (d.mode === "login") {
        const o = await call("login/options", {});
        const cred = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(o.options) });
        done = await call("login/verify", { flow: o.flow, response: cred.toJSON(), ...where });
      } else {
        const f = new FormData(form);
        const o = await call("register/options", { link: d.link, kind: d.mode, email: f.get("email") || undefined, name: f.get("name") || undefined, ...where });
        const cred = await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(o.options) });
        done = await call("register/verify", { flow: o.flow, response: cred.toJSON() });
      }
      location.href = done.redirect;
    } catch (e) {
      err.textContent = e && e.name === "NotAllowedError" ? d.tCancelled : e && e.name === "InvalidStateError" ? d.tExists : (e && e.message) || d.tError;
      go.disabled = false;
    }
  });
})();
`;

export const validState = (state: string) => state === "" || (state.length >= 8 && state.length <= 128 && /^[A-Za-z0-9_-]+$/.test(state));

/** GET /auth/login and /auth/mobile in local mode: the passkey login page. */
export function passkeyLoginPage(s: State, c: Context, mobile: boolean): Response {
  const state = mobile ? (c.req.query("state") ?? "") : "";
  if (mobile && (!state || !validState(state))) throw badRequest("err.appLogin");
  return loginPage(s, c, safeNext(c.req.query("next")), state);
}

export function registerPasskeyPages(app: Hono, s: State) {
  app.get("/auth/passkey.js", (c) => c.body(SCRIPT, 200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" }));

  app.get("/auth/setup", (c) => {
    const code = c.req.query("code") ?? "";
    const lang = pageLang(s, c);
    if (!findLink(s, "setup", code)) return page(c, lang, msg(lang, "page.setup.title"), esc(msg(lang, userCount(s) > 0 ? "page.setup.done" : "page.setup.invalid")), "", {});
    return page(c, lang, msg(lang, "page.setup.heading"), esc(msg(lang, "page.setup.lead")), registerForm(lang, null), { mode: "setup", link: code, next: "/", state: "" });
  });

  app.get("/auth/invite/:token", (c) => {
    const token = c.req.param("token");
    const link = findLink(s, "invite", token);
    const lang = pageLang(s, c);
    if (!link) return page(c, lang, msg(lang, "page.invite.title"), esc(msg(lang, "page.invite.invalid")), "", {});
    const state = c.req.query("state") ?? "";
    if (!validState(state)) throw badRequest("err.appLogin");
    return page(
      c,
      lang,
      msg(lang, "page.invite.heading"),
      esc(msg(lang, "page.invite.lead")),
      registerForm(lang, link.email) + oidcButton(s, lang, "page.oidc.accept", { invite: token, state }),
      { mode: "invite", link: token, next: "/", state },
    );
  });
}

/** Passkeys plus linked OIDC accounts: in local mode one must always remain. */
export const loginMethodCount = (s: State, userId: string) =>
  s.db.get<{ n: number }>("SELECT (SELECT COUNT(*) FROM passkeys WHERE user_id = ?) + (SELECT COUNT(*) FROM oidc_identities WHERE user_id = ?) AS n", userId, userId)!.n;

// ---------- ceremonies ----------

export interface FlowData {
  userId?: string;
  link?: string;
  linkKind?: "invite" | "setup";
  email?: string;
  name?: string;
  next?: string;
  state?: string;
  /** Registration of a further passkey by a logged-in user (no new session). */
  add?: boolean;
  /** OIDC: nonce, and the invite token the person came with. */
  nonce?: string;
  invite?: string;
}

export function startFlow(s: State, kind: "login" | "register" | "oidc", challenge: string, data: FlowData): string {
  const id = newToken();
  s.db.run("DELETE FROM webauthn_flows WHERE expires_at < ?", now());
  s.db.run("INSERT INTO webauthn_flows (id, kind, challenge, data, expires_at) VALUES (?, ?, ?, ?, ?)", id, kind, challenge, JSON.stringify(data), now() + FLOW_SECS);
  return id;
}

/** Single use: deleted on read. */
export function takeFlow(s: State, kind: "login" | "register" | "oidc", id: string): { challenge: string; data: FlowData } {
  const row = s.db.get<{ challenge: string; data: string; expires_at: number }>("DELETE FROM webauthn_flows WHERE id = ? AND kind = ? RETURNING challenge, data, expires_at", id, kind);
  if (!row || row.expires_at < now()) throw badRequest("err.flowExpired");
  return { challenge: row.challenge, data: JSON.parse(row.data) as FlowData };
}

/** After a successful login: a web session cookie, or for the app a one-time code on
 *  finanzbear://auth. Returns where the client goes next. */
export function completeLogin(s: State, c: Context, user: User, next: string | undefined, state: string | undefined): string {
  if (state) {
    const code = newToken();
    s.db.run("INSERT INTO login_codes (code_hash, user_id, expires_at) VALUES (?, ?, ?)", hashToken(code), user.id, now() + LOGIN_CODE_SECS);
    return `${MOBILE_CALLBACK}?code=${code}&state=${state}`;
  }
  const token = createSession(s, user.id, "web");
  setCookie(c, SESSION_COOKIE, token, { httpOnly: true, secure: s.config.cookieSecure, sameSite: "Lax", path: "/", maxAge: WEB_SESSION_DAYS * DAY });
  return safeNext(next);
}

const finish = (s: State, c: Context, user: User, next: string | undefined, state: string | undefined) => c.json({ redirect: completeLogin(s, c, user, next, state) });

const passkeyName = (s: State, c: Context) => {
  const ua = c.req.header("user-agent") ?? "";
  const device = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Macintosh/.test(ua) ? "Mac" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : msg(reqLang(s, c), "passkey.device");
  return `Passkey (${device})`;
};

const Where = { next: z.string().max(2000).optional(), state: z.string().max(128).optional() };
const LoginVerify = z.object({ flow: z.string(), response: z.custom<AuthenticationResponseJSON>((v) => typeof v === "object" && v !== null), ...Where });
const RegisterOptions = z.object({
  kind: z.enum(["setup", "invite", "add"]).optional(),
  link: z.string().max(200).optional(),
  email: z.string().max(254).optional(),
  name: z.string().max(60).optional(),
  ...Where,
});
const RegisterVerify = z.object({ flow: z.string(), response: z.custom<RegistrationResponseJSON>((v) => typeof v === "object" && v !== null) });
const Rename = z.object({ name: z.string() });

function validEmail(email: string): boolean {
  const at = email.indexOf("@");
  return Buffer.byteLength(email) <= 254 && at > 0 && email.slice(at + 1).includes(".");
}

export function registerPasskeyApi(api: Hono, s: State) {
  route(api, "post", "/auth/passkey/login/options", { summary: "Passkey-Anmeldung starten" }, async (c) => {
    const options = await generateAuthenticationOptions({ rpID: rpId(s), userVerification: "preferred" });
    return c.json({ flow: startFlow(s, "login", options.challenge, {}), options });
  });

  route(api, "post", "/auth/passkey/login/verify", { summary: "Passkey-Anmeldung abschließen", body: LoginVerify }, async (c) => {
    const req = await body(c, LoginVerify);
    if (req.state && !validState(req.state)) throw badRequest("err.appLogin");
    const { challenge } = takeFlow(s, "login", req.flow);
    const key = s.db.get<{ id: string; user_id: string; public_key: Uint8Array; counter: number; transports: string }>(
      "SELECT id, user_id, public_key, counter, transports FROM passkeys WHERE id = ?",
      req.response.id,
    );
    if (!key) throw new AppError(401, text("err.passkeyUnknown"));
    let ok;
    try {
      ok = await verifyAuthenticationResponse({
        response: req.response,
        expectedChallenge: challenge,
        expectedOrigin: origin(s),
        expectedRPID: rpId(s),
        credential: { id: key.id, publicKey: new Uint8Array(key.public_key), counter: key.counter, transports: JSON.parse(key.transports) },
        requireUserVerification: false,
      });
    } catch (e) {
      console.warn(`Passkey-Anmeldung abgelehnt: ${(e as Error).message}`);
      throw unauthorized();
    }
    if (!ok.verified) throw unauthorized();
    s.db.run("UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?", ok.authenticationInfo.newCounter, now(), key.id);
    const user = s.db.get<User>("SELECT id, email, name FROM users WHERE id = ?", key.user_id)!;
    console.info(`passkey login ${user.email}`);
    return finish(s, c, user, req.next, req.state);
  });

  // New passkey: for a new account (setup / invite link) or a further one of the logged-in user.
  route(api, "post", "/auth/passkey/register/options", { summary: "Passkey anlegen: Optionen", body: RegisterOptions }, async (c) => {
    const req = await body(c, RegisterOptions);
    if (req.state && !validState(req.state)) throw badRequest("err.appLogin");
    let data: FlowData;
    let userId: string;
    let email: string;
    let display: string;
    if (req.kind === "setup" || req.kind === "invite") {
      const link = findLink(s, req.kind, req.link ?? "");
      if (!link) throw badRequest("err.linkInvalid");
      email = (req.kind === "invite" ? link.email! : (req.email ?? "")).trim().toLowerCase();
      if (!validEmail(email)) throw badRequest("err.email");
      const name = (req.name ?? "").trim();
      if (!name || Array.from(name).length > 60) throw badRequest("err.name60");
      const existing = s.db.get<{ id: string }>("SELECT id FROM users WHERE email = ?", email);
      userId = existing?.id ?? uuidv7();
      display = name;
      data = { userId, link: req.link, linkKind: req.kind, email, name, next: req.next, state: req.state };
    } else {
      const a = authUser(s, c);
      userId = a.user.id;
      email = a.user.email;
      display = a.user.name;
      data = { userId, add: true };
    }
    const exclude = s.db.all<{ id: string; transports: string }>("SELECT id, transports FROM passkeys WHERE user_id = ?", userId);
    const options = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID: rpId(s),
      userName: email,
      userDisplayName: display,
      userID: new TextEncoder().encode(userId),
      attestationType: "none",
      excludeCredentials: exclude.map((k) => ({ id: k.id, transports: JSON.parse(k.transports) })),
      authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
    });
    return c.json({ flow: startFlow(s, "register", options.challenge, data), options });
  });

  route(api, "post", "/auth/passkey/register/verify", { summary: "Passkey anlegen: abschließen", body: RegisterVerify }, async (c) => {
    const req = await body(c, RegisterVerify);
    const { challenge, data } = takeFlow(s, "register", req.flow);
    if (data.add && authUser(s, c).user.id !== data.userId) throw unauthorized();
    let ok;
    try {
      ok = await verifyRegistrationResponse({ response: req.response, expectedChallenge: challenge, expectedOrigin: origin(s), expectedRPID: rpId(s), requireUserVerification: false });
    } catch (e) {
      console.warn(`Passkey-Registrierung abgelehnt: ${(e as Error).message}`);
      throw badRequest("err.passkeyCreate");
    }
    if (!ok.verified) throw badRequest("err.passkeyCreate");
    const cred = ok.registrationInfo.credential;

    const user = s.db.tx(() => {
      let u: User;
      if (data.add) u = s.db.get<User>("SELECT id, email, name FROM users WHERE id = ?", data.userId!)!;
      else {
        // The link is used up now (checked again: it may have expired or been used meanwhile).
        const link = data.link && data.linkKind ? findLink(s, data.linkKind, data.link) : null;
        if (!link) throw badRequest("err.linkInvalid");
        s.db.run("DELETE FROM auth_links WHERE token_hash = ?", link.token_hash);
        const existing = s.db.get<User>("SELECT id, email, name FROM users WHERE email = ?", data.email!);
        if (!existing) s.db.run("INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)", data.userId!, data.email!, data.name!, now());
        u = upsertUser(s, data.email!);
      }
      s.db.run(
        "INSERT INTO passkeys (id, user_id, public_key, counter, transports, name, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        cred.id,
        u.id,
        cred.publicKey,
        cred.counter,
        JSON.stringify(cred.transports ?? []),
        passkeyName(s, c),
        now(),
        data.add ? null : now(),
      );
      return u;
    });
    console.info(`passkey registered ${user.email}`);
    if (data.add) return c.json({ ok: true });
    return finish(s, c, user, data.next, data.state);
  });

  route(api, "get", "/me/passkeys", { summary: "Eigene Passkeys" }, (c) => {
    const a = authUser(s, c);
    const keys = s.db.all<{ id: string; name: string; created_at: number; last_used_at: number | null }>(
      "SELECT id, name, created_at, last_used_at FROM passkeys WHERE user_id = ? ORDER BY created_at",
      a.user.id,
    );
    return c.json(keys.map((k) => ({ id: k.id, name: k.name, createdAt: k.created_at, lastUsedAt: k.last_used_at })));
  });

  route(api, "patch", "/me/passkeys/:id", { summary: "Passkey umbenennen", body: Rename }, async (c) => {
    const a = authUser(s, c);
    const name = (await body(c, Rename)).name.trim();
    if (!name || Array.from(name).length > 60) throw badRequest("err.name60");
    if (s.db.run("UPDATE passkeys SET name = ? WHERE id = ? AND user_id = ?", name, c.req.param("id")!, a.user.id).changes === 0) throw notFound();
    return c.json({ ok: true });
  });

  // The last way to sign in can't go: there'd be no way back in.
  route(api, "delete", "/me/passkeys/:id", { summary: "Passkey löschen" }, (c) => {
    const a = authUser(s, c);
    const count = loginMethodCount(s, a.user.id);
    const mine = s.db.get<{ id: string }>("SELECT id FROM passkeys WHERE id = ? AND user_id = ?", c.req.param("id")!, a.user.id);
    if (!mine) throw notFound();
    if (count <= 1) throw badRequest("err.lastPasskey");
    s.db.run("DELETE FROM passkeys WHERE id = ?", mine.id);
    return c.json({ ok: true });
  });
}
