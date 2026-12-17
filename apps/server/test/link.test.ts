// Linking further logins (Apple/Google) via Auth0, against a fake Auth0 tenant.
import { Hono } from "hono";
import { UnsecuredJWT } from "jose";
import { describe, expect, it } from "vitest";
import { fakeFetch, newPlan, start, type Session, type TestApp } from "./helpers";

const DOMAIN = "auth.example.test";
const MGMT = "tenant.auth0.test";
const CLIENT = "link-client";

interface U {
  user_id: string;
  email: string;
  email_verified: boolean;
  created_at: string;
  identities: { provider: string; user_id: string; connection: string; profileData?: { email: string } }[];
}

/** Login (custom domain) and Management API (tenant domain) are separate hosts. */
function fakeAuth0() {
  const users: U[] = [
    { user_id: "auth0|anna", email: "anna@example.de", email_verified: true, created_at: "2026-01-01", identities: [{ provider: "auth0", user_id: "anna", connection: "Username-Password-Authentication" }] },
    { user_id: "apple|relay", email: "x1@privaterelay.appleid.com", email_verified: true, created_at: "2026-11-30", identities: [{ provider: "apple", user_id: "relay", connection: "apple" }] },
    { user_id: "google-oauth2|bob", email: "bob@example.de", email_verified: true, created_at: "2026-11-30", identities: [{ provider: "google-oauth2", user_id: "bob", connection: "google-oauth2" }] },
  ];
  const fake = { users, nextSub: "apple|relay", nonce: "", deleted: [] as string[] };
  const find = (id: string) => users.find((u) => u.user_id === id);
  const app = new Hono()
    .post("/oauth/token", async (c) => {
      const b = await c.req.json();
      if (b.client_id !== CLIENT || b.client_secret !== "secret") return c.json({ error: "access_denied" }, 401);
      if (b.grant_type === "client_credentials") return new URL(c.req.url).host === MGMT && b.audience === `https://${MGMT}/api/v2/` ? c.json({ access_token: "mgmt", expires_in: 86400 }) : c.json({ error: "wrong host" }, 400);
      if (b.code !== "good") return c.json({ error: "invalid_grant" }, 403);
      const id_token = new UnsecuredJWT({ nonce: fake.nonce, email: "x" })
        .setIssuer(`https://${DOMAIN}/`)
        .setAudience(CLIENT)
        .setSubject(fake.nextSub)
        .setExpirationTime("5m")
        .encode();
      return c.json({ access_token: "a", id_token });
    })
    .use("/api/v2/*", async (c, next) => (c.req.header("authorization") === "Bearer mgmt" ? next() : c.json({}, 401)))
    .get("/api/v2/users-by-email", (c) => c.json(users.filter((u) => u.email === c.req.query("email"))))
    .get("/api/v2/users/:id", (c) => (find(c.req.param("id")) ? c.json(find(c.req.param("id"))) : c.json({}, 404)))
    .post("/api/v2/users/:id/identities", async (c) => {
      const b = await c.req.json();
      const primary = find(c.req.param("id"))!;
      const sec = find(`${b.provider}|${b.user_id}`)!;
      primary.identities.push({ ...sec.identities[0], profileData: { email: sec.email } });
      users.splice(users.indexOf(sec), 1);
      return c.json(primary.identities, 201);
    })
    .delete("/api/v2/users/:id/identities/:provider/:uid", (c) => {
      const primary = find(c.req.param("id"))!;
      const i = primary.identities.findIndex((x) => x.provider === c.req.param("provider") && x.user_id === c.req.param("uid"));
      const [gone] = primary.identities.splice(i, 1);
      users.push({ user_id: `${gone.provider}|${gone.user_id}`, email: gone.profileData?.email ?? "", email_verified: true, created_at: "x", identities: [gone] });
      return c.json(primary.identities);
    })
    .delete("/api/v2/users/:id", (c) => {
      fake.deleted.push(c.req.param("id"));
      return c.body(null, 204);
    });
  return { fake, app };
}

function setup(): { t: TestApp; fake: ReturnType<typeof fakeAuth0>["fake"] } {
  const { fake, app } = fakeAuth0();
  // The login host only knows /authorize and the code exchange.
  const login = new Hono().post("/oauth/token", async (c) => {
    const b = await c.req.json();
    if (b.grant_type !== "authorization_code") return c.json({ error: "unsupported" }, 400);
    return app.fetch(new Request(`https://${DOMAIN}/oauth/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }));
  });
  const t = start(
    { auth0Domain: DOMAIN, auth0MgmtDomain: MGMT, auth0LinkClientId: CLIENT, auth0LinkClientSecret: "secret", publicUrl: "https://fb.test" },
    { fetch: fakeFetch({ [`https://${DOMAIN}`]: login, [`https://${MGMT}`]: app }) },
  );
  return { t, fake };
}

/** Starts a link and comes back from Auth0; returns the redirect target. */
async function roundTrip(t: TestApp, s: Session, fake: { nonce: string }, code = "good", app = false): Promise<URL> {
  const [st, r] = await s.send("POST", "/api/me/logins/link", { connection: "apple", app });
  expect(st).toBe(200);
  const auth = new URL(r.url);
  expect(auth.origin).toBe(`https://${DOMAIN}`);
  expect(auth.searchParams.get("connection")).toBe("apple");
  expect(auth.searchParams.get("prompt")).toBe("login");
  expect(auth.searchParams.get("redirect_uri")).toBe("https://fb.test/api/link/callback");
  fake.nonce = auth.searchParams.get("nonce")!;
  const back = await t.req(`/api/link/callback?code=${code}&state=${auth.searchParams.get("state")}`);
  expect(back.status).toBe(303);
  return new URL(back.headers.get("location")!, "https://fb.test");
}

describe("account linking", () => {
  it("is off without configuration", async () => {
    const t = start();
    const s = await t.login("anna@example.de");
    expect((await s.get("/api/me/logins"))[1]).toEqual({ enabled: false, logins: [], linkable: [] });
    expect((await s.send("POST", "/api/me/logins/link", { connection: "apple" }))[0]).toBe(404);
  });

  it("links an Apple login with another e-mail and removes it again", async () => {
    const { t, fake } = setup();
    const s = await t.login("anna@example.de");
    let [, me] = await s.get("/api/me/logins");
    expect(me.logins).toEqual([{ provider: "auth0", userId: "anna", label: "E-Mail & Passwort", email: "anna@example.de", primary: true }]);
    expect(me.linkable).toContainEqual({ connection: "apple", label: "Apple", linked: false });

    const back = await roundTrip(t, s, fake);
    expect(back.pathname).toBe("/");
    const token = back.searchParams.get("link")!;
    expect(token).toBeTruthy();

    const [st, done] = await s.send("POST", "/api/me/logins/complete", { token });
    expect(st, JSON.stringify(done)).toBe(200);
    expect(done.logins.map((l: any) => l.label)).toEqual(["E-Mail & Passwort", "Apple"]);
    expect(done.logins[1].email).toBe("x1@privaterelay.appleid.com");
    // single use
    expect((await s.send("POST", "/api/me/logins/complete", { token }))[0]).toBe(400);

    [, me] = await s.get("/api/me/logins");
    expect(me.linkable).toContainEqual({ connection: "apple", label: "Apple", linked: true });

    expect((await s.send("DELETE", "/api/me/logins/auth0/anna"))[0]).toBe(400);
    const [ds, del] = await s.send("DELETE", "/api/me/logins/apple/relay");
    expect(ds).toBe(200);
    expect(del.logins).toHaveLength(1);
    expect(fake.deleted).toEqual(["apple|relay"]);
  });

  it("only the user who started it can complete", async () => {
    const { t, fake } = setup();
    const anna = await t.login("anna@example.de");
    const bob = await t.login("bob@example.de");
    const token = (await roundTrip(t, anna, fake)).searchParams.get("link")!;
    expect((await bob.send("POST", "/api/me/logins/complete", { token }))[0]).toBe(403);
    // the token is spent
    expect((await anna.send("POST", "/api/me/logins/complete", { token }))[0]).toBe(400);
  });

  it("refuses a login whose own finanzbear account has plans", async () => {
    const { t, fake } = setup();
    const bob = await t.login("bob@example.de");
    await newPlan(bob, "Bobs Plan");
    const anna = await t.login("anna@example.de");
    fake.nextSub = "google-oauth2|bob";
    const token = (await roundTrip(t, anna, fake)).searchParams.get("link")!;
    const [st, r] = await anna.send("POST", "/api/me/logins/complete", { token });
    expect(st).toBe(400);
    expect(r.error).toContain("bob@example.de");
  });

  it("links over an empty finanzbear account and removes it", async () => {
    const { t, fake } = setup();
    await t.login("bob@example.de");
    const anna = await t.login("anna@example.de");
    fake.nextSub = "google-oauth2|bob";
    const token = (await roundTrip(t, anna, fake)).searchParams.get("link")!;
    const [st, r] = await anna.send("POST", "/api/me/logins/complete", { token });
    expect(st, JSON.stringify(r)).toBe(200);
    expect(r.logins.map((l: any) => l.label)).toEqual(["E-Mail & Passwort", "Google"]);
    expect(t.state.db.get("SELECT 1 AS x FROM users WHERE email = 'bob@example.de'")).toBeUndefined();
  });

  it("reports errors back and uses the app scheme for the native app", async () => {
    const { t, fake } = setup();
    const s = await t.login("anna@example.de");
    const bad = await roundTrip(t, s, fake, "wrong", true);
    expect(bad.protocol).toBe("finanzbear:");
    expect(bad.searchParams.get("link_error")).toBeTruthy();
    const expired = await t.req("/api/link/callback?code=good&state=nope");
    expect(new URL(expired.headers.get("location")!, "https://fb.test").searchParams.get("link_error")).toContain("abgelaufen");
  });

  it("rejects an id token with the wrong nonce", async () => {
    const { t, fake } = setup();
    const s = await t.login("anna@example.de");
    const [, r] = await s.send("POST", "/api/me/logins/link", { connection: "apple" });
    fake.nonce = "other";
    const back = await t.req(`/api/link/callback?code=good&state=${new URL(r.url).searchParams.get("state")}`);
    expect(new URL(back.headers.get("location")!, "https://fb.test").searchParams.get("link_error")).toBe("Anmeldung ungültig.");
  });
});
