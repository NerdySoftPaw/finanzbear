// OIDC sign-in against a fake provider (discovery, PKCE-checked token endpoint, RS256 ID
// tokens) behind the injected fetch – no network.
import { createHash, randomBytes } from "node:crypto";
import { Hono } from "hono";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import type { Config } from "../src/config";
import { createInviteLink } from "../src/passkey";
import { fakeFetch, newPlan, session, start, type TestApp } from "./helpers";

const ISSUER = "https://idp.test/"; // trailing slash like Auth0

interface Person {
  sub: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
}

async function fakeIdp() {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  const codes = new Map<string, { person: Person; nonce: string; challenge: string; redirect: string }>();
  let nextPerson: Person = { sub: "u1" };
  const idp = new Hono();
  idp.get("/.well-known/openid-configuration", (c) =>
    c.json({
      issuer: ISSUER,
      authorization_endpoint: "https://idp.test/authorize",
      token_endpoint: "https://idp.test/token",
      jwks_uri: "https://idp.test/jwks",
      response_types_supported: ["code"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256"],
      code_challenge_methods_supported: ["S256"],
    }),
  );
  idp.get("/jwks", (c) => c.json({ keys: [jwk] }));
  idp.post("/token", async (c) => {
    const f = await c.req.parseBody();
    if (f.client_id !== "fb" || f.client_secret !== "secret") return c.json({ error: "invalid_client" }, 401);
    const entry = codes.get(String(f.code));
    codes.delete(String(f.code));
    if (!entry) return c.json({ error: "invalid_grant" }, 400);
    const s256 = createHash("sha256").update(String(f.code_verifier)).digest("base64url");
    if (s256 !== entry.challenge || f.redirect_uri !== entry.redirect) return c.json({ error: "invalid_grant" }, 400);
    const idToken = await new SignJWT({ ...entry.person, nonce: entry.nonce })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(ISSUER)
      .setAudience("fb")
      .setIssuedAt()
      .setExpirationTime("5m")
      .setSubject(entry.person.sub)
      .sign(privateKey);
    return c.json({ access_token: "at", token_type: "Bearer", expires_in: 300, id_token: idToken });
  });
  return {
    app: idp,
    as(p: Person) {
      nextPerson = p;
    },
    /** What the provider does after the user logged in: a code for the authorize request. */
    authorize(url: URL, tamperNonce = false) {
      const code = randomBytes(8).toString("hex");
      codes.set(code, {
        person: nextPerson,
        nonce: tamperNonce ? "other" : url.searchParams.get("nonce")!,
        challenge: url.searchParams.get("code_challenge")!,
        redirect: url.searchParams.get("redirect_uri")!,
      });
      const back = new URL(url.searchParams.get("redirect_uri")!);
      back.searchParams.set("code", code);
      back.searchParams.set("state", url.searchParams.get("state")!);
      return back;
    },
  };
}

type Idp = Awaited<ReturnType<typeof fakeIdp>>;

async function withIdp(over: Partial<Config> = {}): Promise<{ t: TestApp; idp: Idp }> {
  const idp = await fakeIdp();
  const t = start(
    { devLogin: false, authMode: "local", oidcIssuer: ISSUER, oidcClientId: "fb", oidcClientSecret: "secret", oidcName: "Pocket ID", ...over },
    { fetch: fakeFetch({ "https://idp.test": idp.app }) },
  );
  return { t, idp };
}

/** Runs start → provider → callback; returns the callback response. */
async function signIn(t: TestApp, idp: Idp, person: Person, query = "", cookie = "", tamper = false) {
  idp.as(person);
  const startRes = await t.req(`/auth/oidc/start${query}`, { headers: cookie ? { cookie } : {} });
  expect(startRes.status, await startRes.clone().text()).toBe(303);
  const auth = new URL(startRes.headers.get("location")!);
  expect(auth.origin + auth.pathname).toBe("https://idp.test/authorize");
  expect(auth.searchParams.get("code_challenge_method")).toBe("S256");
  const back = idp.authorize(auth, tamper);
  expect(back.origin).toBe("http://localhost:8080");
  const r = await t.req(back.pathname + back.search, { headers: cookie ? { cookie } : {} });
  return { status: r.status, location: r.headers.get("location") ?? "", cookie: r.headers.get("set-cookie")?.split(";")[0] ?? "", text: await r.text() };
}

const users = (t: TestApp) => t.state.db.all<{ email: string; name: string }>("SELECT email, name FROM users ORDER BY email");
const meOf = async (t: TestApp, cookie: string) => (await (await t.req("/api/me", { headers: { cookie } })).json()) as any;

describe("OIDC sign-in", () => {
  it("shows the provider on the login page and in /api/auth/methods", async () => {
    const { t } = await withIdp();
    const html = await (await t.req("/auth/login?next=/konten")).text();
    expect(html).toContain("Mit Pocket ID anmelden");
    expect(html).toContain('href="/auth/oidc/start?next=%2Fkonten"');
    expect(await (await t.req("/api/auth/methods")).json()).toEqual({ mode: "local", passkeys: true, oidc: { name: "Pocket ID" } });

    const plain = start({ devLogin: false, authMode: "local" });
    expect(await (await plain.req("/auth/login")).text()).not.toContain("oidc");
    expect((await plain.req("/auth/oidc/start")).status).toBe(404);

    // Provider down: a page, not a raw error.
    const down = start({ devLogin: false, authMode: "local", oidcIssuer: "https://down.test/", oidcClientId: "fb" }, { fetch: fakeFetch({}) });
    const r = await down.req("/auth/oidc/start");
    expect(r.status).toBe(502);
    expect(await r.text()).toContain("nicht erreichbar");
  });

  it("links an existing account by verified e-mail, then by subject", async () => {
    const { t, idp } = await withIdp();
    t.state.db.run("INSERT INTO users (id, email, name, created_at) VALUES ('a', 'anna@example.de', 'Anna', 1)");
    const r = await signIn(t, idp, { sub: "s-anna", email: "Anna@Example.de", email_verified: true }, "?next=/fixkosten");
    expect(r.status).toBe(303);
    expect(r.location).toBe("/fixkosten");
    expect((await meOf(t, r.cookie)).email).toBe("anna@example.de");

    // Later the provider address changes – the subject still finds Anna.
    const again = await signIn(t, idp, { sub: "s-anna", email: "anna.neu@example.de", email_verified: true });
    expect((await meOf(t, again.cookie)).email).toBe("anna@example.de");
    expect(users(t)).toHaveLength(1);
  });

  it("refuses unknown people, but lets invited ones in", async () => {
    const { t, idp } = await withIdp();
    const nope = await signIn(t, idp, { sub: "x", email: "fremd@example.de", email_verified: true });
    expect(nope.status).toBe(200);
    expect(nope.text).toContain("Kein Zugang");
    expect(nope.cookie).toBe("");
    expect(users(t)).toHaveLength(0);

    // A plan invite for the address is enough.
    t.state.db.run("INSERT INTO users (id, email, name, created_at) VALUES ('a', 'anna@example.de', 'Anna', 1)");
    const anna = session(t, (await signIn(t, idp, { sub: "s-anna", email: "anna@example.de", email_verified: true })).cookie);
    const plan = await newPlan(anna, "Haushalt");
    await anna.send("POST", `/api/plans/${plan}/invites`, { email: "ben@example.de" });
    const ben = await signIn(t, idp, { sub: "s-ben", email: "ben@example.de", email_verified: true, name: "Ben Muster" });
    expect(ben.status).toBe(303);
    const [, plans] = await session(t, ben.cookie).get("/api/plans");
    expect(plans.map((p: any) => p.id)).toContain(plan);
    expect((await meOf(t, ben.cookie)).name).toBe("Ben Muster");
    // The invite link sent along is used up.
    expect(t.state.db.get("SELECT 1 FROM auth_links WHERE email = 'ben@example.de'")).toBeUndefined();
  });

  it("accepts an invite link whatever address the provider has", async () => {
    const { t, idp } = await withIdp();
    const link = createInviteLink(t.state, "carla@example.de", null);
    const token = link.slice(link.lastIndexOf("/") + 1);
    expect(await (await t.req(`/auth/invite/${token}`)).text()).toContain("Mit Pocket ID annehmen");
    const r = await signIn(t, idp, { sub: "s-carla", email: "c.private@example.org" }, `?invite=${token}`);
    expect(r.status).toBe(303);
    expect((await meOf(t, r.cookie)).email).toBe("carla@example.de");
    expect((await signIn(t, idp, { sub: "s-x", email: "x@example.de" }, `?invite=${token}`)).text).toContain("ungültig");
  });

  it("trusts only verified e-mails unless configured otherwise", async () => {
    const strict = await withIdp();
    strict.t.state.db.run("INSERT INTO users (id, email, name, created_at) VALUES ('a', 'anna@example.de', 'Anna', 1)");
    expect((await signIn(strict.t, strict.idp, { sub: "evil", email: "anna@example.de" })).text).toContain("keine bestätigte E-Mail");

    const lax = await withIdp({ oidcRequireVerifiedEmail: false });
    lax.t.state.db.run("INSERT INTO users (id, email, name, created_at) VALUES ('a', 'anna@example.de', 'Anna', 1)");
    expect((await signIn(lax.t, lax.idp, { sub: "s-anna", email: "anna@example.de" })).status).toBe(303);
  });

  it("creates accounts freely with OIDC_ALLOW_SIGNUP", async () => {
    const { t, idp } = await withIdp({ oidcAllowSignup: true });
    const r = await signIn(t, idp, { sub: "s-d", email: "dora@example.de", email_verified: true, name: "Dora" });
    expect(r.status).toBe(303);
    expect(users(t)).toEqual([{ email: "dora@example.de", name: "Dora" }]);
  });

  it("hands the app a one-time code", async () => {
    const { t, idp } = await withIdp({ oidcAllowSignup: true });
    const r = await signIn(t, idp, { sub: "s-e", email: "eva@example.de", email_verified: true }, "?state=abcdefgh1234");
    const url = new URL(r.location);
    expect(`${url.protocol}//${url.host}`).toBe("finanzbear://auth");
    expect(url.searchParams.get("state")).toBe("abcdefgh1234");
    expect(r.cookie).toBe("");
  });

  it("rejects a wrong nonce and replayed callbacks", async () => {
    const { t, idp } = await withIdp({ oidcAllowSignup: true });
    const bad = await signIn(t, idp, { sub: "s", email: "f@example.de", email_verified: true }, "", "", true);
    expect(bad.text).toContain("Anmeldung fehlgeschlagen");
    expect(users(t)).toHaveLength(0);

    idp.as({ sub: "s", email: "f@example.de", email_verified: true });
    const startRes = await t.req("/auth/oidc/start");
    const back = idp.authorize(new URL(startRes.headers.get("location")!));
    expect((await t.req(back.pathname + back.search)).status).toBe(303);
    expect((await t.req(back.pathname + back.search)).status).toBe(400);
  });

  it("links a provider account from the settings and guards the last login", async () => {
    const { t, idp } = await withIdp({ oidcAllowSignup: true });
    const first = await signIn(t, idp, { sub: "s-g", email: "g@example.de", email_verified: true });
    const g = session(t, first.cookie);
    // Only an OIDC login: it can't be removed in local mode.
    let [, links] = await g.get("/api/me/oidc");
    expect(links).toHaveLength(1);
    expect((await g.send("DELETE", `/api/me/oidc/${links[0].id}`))[0]).toBe(400);

    // Someone else can't take over g's provider account by linking it.
    t.state.db.run("INSERT INTO users (id, email, name, created_at) VALUES ('h', 'h@example.de', 'H', 1)");
    t.state.db.run("INSERT INTO sessions (token_hash, user_id, kind, expires_at, created_at) VALUES (?, 'h', 'web', 9999999999, 1)", createHash("sha256").update("htoken").digest("hex"));
    const steal = await signIn(t, idp, { sub: "s-g", email: "g@example.de", email_verified: true }, "?link=1&next=/einstellungen", "fb_session=htoken");
    expect(steal.text).toContain("anderen Person");

    // h links an own second provider account; redirect back without a new session.
    const ok = await signIn(t, idp, { sub: "s-h", email: "h-sso@example.de", email_verified: true }, "?link=1&next=/einstellungen", "fb_session=htoken");
    expect(ok.status).toBe(303);
    expect(ok.location).toBe("/einstellungen");
    expect(ok.cookie).toBe("");
    [, links] = await session(t, "fb_session=htoken").get("/api/me/oidc");
    expect(links.map((l: any) => l.email)).toEqual(["h-sso@example.de"]);

    // Linking needs a session.
    expect((await t.req("/auth/oidc/start?link=1")).status).toBe(401);
  });
});
