// Optional sign-in through an OpenID Connect provider (Authentik, Keycloak, Pocket ID,
// Auth0 …), next to passkeys. Authorization code flow with PKCE; the provider account is
// remembered by (issuer, subject) and tied to a finanzbear account:
//
// 1. already linked → that account
// 2. started from the settings ("link") → the logged-in account
// 3. started from an invite link → the invited account (link used up)
// 4. an account with the same (verified) e-mail → linked to it
// 5. an open invite for that e-mail (plan invite / invite link) → new account
// 6. OIDC_ALLOW_SIGNUP → new account; otherwise "no access".
import * as client from "openid-client";
import type { Context, Hono } from "hono";
import { authUser, safeNext, upsertUser, type User } from "./auth";
import { now } from "./db";
import { badRequest, notFound } from "./error";
import { route } from "./http";
import { reqLang, type Lang } from "./i18n";
import { msg, text, type Text } from "./messages";
import { completeLogin, findLink, loginMethodCount, page, pageLang, startFlow, takeFlow, validState } from "./passkey";
import type { State } from "./state";

const configs = new WeakMap<State, Promise<client.Configuration>>();

/** Discovery once per server (retried after a failure). */
function oidcConfig(s: State): Promise<client.Configuration> {
  let p = configs.get(s);
  if (!p) {
    const { oidcIssuer, oidcClientId, oidcClientSecret } = s.config;
    p = client
      .discovery(new URL(oidcIssuer), oidcClientId, oidcClientSecret || undefined, oidcClientSecret ? client.ClientSecretPost(oidcClientSecret) : client.None(), {
        [client.customFetch]: s.fetch,
      })
      .catch((e) => {
        configs.delete(s);
        throw e;
      });
    configs.set(s, p);
  }
  return p;
}

const redirectUri = (s: State) => `${s.config.publicUrl}/auth/oidc/callback`;

const esc = (v: string) => v.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const backLink = (lang: Lang) => `<a class="alt" href="/auth/login">${esc(msg(lang, "oidc.back"))}</a>`;

/** A page with a message and the way back to the login. */
const notice = (c: Context, lang: Lang, title: string, lead: string, status: 200 | 502 = 200) => page(c, lang, title, esc(lead), backLink(lang), {}, status);

const noAccess = (c: Context, lang: Lang, why: string) => notice(c, lang, msg(lang, "oidc.noAccess.title"), msg(lang, "oidc.noAccess.lead", { why }));

function link(s: State, issuer: string, subject: string, userId: string, email: string) {
  s.db.run(
    "INSERT INTO oidc_identities (issuer, subject, user_id, email, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (issuer, subject) DO UPDATE SET email = excluded.email, last_used_at = excluded.last_used_at",
    issuer,
    subject,
    userId,
    email,
    now(),
    now(),
  );
}

export function registerOidcPages(app: Hono, s: State) {
  // GET /auth/oidc/start?next=&state=(app)&invite=(token)&link=1 (add to the logged-in account)
  app.get("/auth/oidc/start", async (c) => {
    if (!s.config.oidcIssuer) throw notFound();
    const state = c.req.query("state") ?? "";
    if (!validState(state)) throw badRequest("err.appLogin");
    const userId = c.req.query("link") === "1" ? authUser(s, c).user.id : undefined;
    let config;
    try {
      config = await oidcConfig(s);
    } catch (e) {
      console.error(`OIDC-Anbieter nicht erreichbar (${s.config.oidcIssuer}): ${(e as Error).message}`);
      const lang = reqLang(s, c, userId);
      return notice(c, lang, msg(lang, "oidc.down.title"), msg(lang, "oidc.down.lead", { provider: s.config.oidcName }), 502);
    }
    const verifier = client.randomPKCECodeVerifier();
    const nonce = client.randomNonce();
    const flow = startFlow(s, "oidc", verifier, { next: safeNext(c.req.query("next")), state, invite: c.req.query("invite") || undefined, nonce, userId, add: !!userId });
    const url = client.buildAuthorizationUrl(config, {
      redirect_uri: redirectUri(s),
      scope: "openid email profile",
      code_challenge: await client.calculatePKCECodeChallenge(verifier),
      code_challenge_method: "S256",
      state: flow,
      nonce,
    });
    return c.redirect(url.href, 303);
  });

  app.get("/auth/oidc/callback", async (c) => {
    if (!s.config.oidcIssuer) throw notFound();
    const flowId = c.req.query("state") ?? "";
    if (c.req.query("error")) {
      console.warn(`OIDC-Fehler: ${c.req.query("error")} ${c.req.query("error_description") ?? ""}`);
      const lang = pageLang(s, c);
      return notice(c, lang, msg(lang, "oidc.cancelled.title"), msg(lang, "oidc.cancelled.lead"));
    }
    const { challenge: verifier, data } = takeFlow(s, "oidc", flowId);
    const lang = reqLang(s, c, data.userId);
    const config = await oidcConfig(s);
    // The URL as the provider sent the browser to it (behind a proxy c.req.url is internal).
    const current = new URL(redirectUri(s));
    current.search = new URL(c.req.url).search;
    let claims;
    try {
      const tokens = await client.authorizationCodeGrant(config, current, { pkceCodeVerifier: verifier, expectedState: flowId, expectedNonce: data.nonce, idTokenExpected: true });
      claims = tokens.claims()!;
    } catch (e) {
      console.warn(`OIDC-Anmeldung abgelehnt: ${(e as Error).message}`);
      return notice(c, lang, msg(lang, "oidc.failed.title"), msg(lang, "oidc.failed.lead"));
    }
    const issuer = config.serverMetadata().issuer;
    const subject = claims.sub;
    const rawEmail = typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "";
    const emailTrusted = !!rawEmail && (claims.email_verified === true || !s.config.oidcRequireVerifiedEmail);
    const name = typeof claims.name === "string" ? claims.name.trim().slice(0, 60) : "";

    const user = s.db.tx((): User | Text => {
      const linked = s.db.get<User>("SELECT u.id, u.email, u.name FROM oidc_identities i JOIN users u ON u.id = i.user_id WHERE i.issuer = ? AND i.subject = ?", issuer, subject);
      // 2. adding this provider account to the logged-in account
      if (data.add && data.userId) {
        if (linked && linked.id !== data.userId) return text("oidc.taken");
        link(s, issuer, subject, data.userId, rawEmail);
        return s.db.get<User>("SELECT id, email, name FROM users WHERE id = ?", data.userId)!;
      }
      if (linked) {
        s.db.run("UPDATE oidc_identities SET last_used_at = ? WHERE issuer = ? AND subject = ?", now(), issuer, subject);
        return linked;
      }
      // 3. an invite link fixes the account, whatever address the provider has
      if (data.invite) {
        const inv = findLink(s, "invite", data.invite);
        if (!inv) return text("oidc.inviteInvalid");
        s.db.run("DELETE FROM auth_links WHERE token_hash = ?", inv.token_hash);
        const u = createOrGet(s, inv.email!, name);
        link(s, issuer, subject, u.id, rawEmail || inv.email!);
        return u;
      }
      if (!emailTrusted) return text("oidc.noEmail");
      // 4./5./6.
      const existing = s.db.get<{ id: string }>("SELECT id FROM users WHERE email = ?", rawEmail);
      const invited =
        !!s.db.get("SELECT 1 FROM invites WHERE email = ?", rawEmail) || !!s.db.get("SELECT 1 FROM auth_links WHERE kind = 'invite' AND email = ? AND expires_at >= ?", rawEmail, now());
      if (!existing && !invited && !s.config.oidcAllowSignup) return text("oidc.noAccount", { email: rawEmail });
      s.db.run("DELETE FROM auth_links WHERE kind = 'invite' AND email = ?", rawEmail);
      const u = createOrGet(s, rawEmail, name);
      link(s, issuer, subject, u.id, rawEmail);
      return u;
    });
    if (typeof user === "function") return noAccess(c, lang, user(lang));
    console.info(`oidc login ${user.email}`);
    if (data.add) return c.redirect(data.next ?? "/", 303);
    return c.redirect(completeLogin(s, c, user, data.next, data.state), 303);
  });
}

/** The account for an e-mail (named after the provider's profile if new), plan invites applied. */
function createOrGet(s: State, email: string, name: string): User {
  const existed = !!s.db.get("SELECT 1 FROM users WHERE email = ?", email);
  const u = upsertUser(s, email);
  if (existed || !name) return u;
  s.db.run("UPDATE users SET name = ? WHERE id = ?", name, u.id);
  return { ...u, name };
}

export function registerOidcApi(api: Hono, s: State) {
  route(api, "get", "/auth/methods", { summary: "Anmeldewege dieses Servers" }, (c) =>
    c.json({ mode: "local", passkeys: true, oidc: s.config.oidcIssuer ? { name: s.config.oidcName } : null }),
  );

  route(api, "get", "/me/oidc", { summary: "Verknüpfte Konten beim Anmelde-Anbieter" }, (c) => {
    const a = authUser(s, c);
    const rows = s.db.all<{ id: number; email: string; created_at: number; last_used_at: number | null }>(
      "SELECT rowid AS id, email, created_at, last_used_at FROM oidc_identities WHERE user_id = ? ORDER BY created_at",
      a.user.id,
    );
    return c.json(rows.map((r) => ({ id: String(r.id), name: s.config.oidcName, email: r.email, createdAt: r.created_at, lastUsedAt: r.last_used_at })));
  });

  route(api, "delete", "/me/oidc/:id", { summary: "Verknüpfung lösen" }, (c) => {
    const a = authUser(s, c);
    const row = s.db.get<{ id: number }>("SELECT rowid AS id FROM oidc_identities WHERE rowid = ? AND user_id = ?", Number(c.req.param("id")), a.user.id);
    if (!row) throw notFound();
    if (loginMethodCount(s, a.user.id) <= 1) throw badRequest("err.lastMethod");
    s.db.run("DELETE FROM oidc_identities WHERE rowid = ?", row.id);
    return c.json({ ok: true });
  });
}
