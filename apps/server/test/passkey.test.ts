// Passkey login (AUTH_MODE=local) end to end, with a software authenticator: real P-256
// keys, real attestation/assertion bytes, so the library's checks run as in a browser.
import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { isoBase64URL, isoCBOR } from "@simplewebauthn/server/helpers";
import { describe, expect, it } from "vitest";
import { createInviteLink, ensureSetupLink } from "../src/passkey";
import { CSRF_HEADER, newPlan, session, start, type TestApp } from "./helpers";

const ORIGIN = "http://localhost:8080";
const RP_ID = "localhost";
const b64 = (b: Uint8Array) => isoBase64URL.fromBuffer(new Uint8Array(b));
const sha256 = (b: Uint8Array | string) => new Uint8Array(createHash("sha256").update(b as string).digest());
const u32 = (n: number) => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const cat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

/** One passkey on a fake device. */
class Authenticator {
  readonly id = new Uint8Array(randomBytes(16));
  private key: KeyObject;
  private x: Uint8Array;
  private y: Uint8Array;
  counter = 0;
  userHandle = "";
  constructor(private origin = ORIGIN, private rpId = RP_ID) {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.key = createPrivateKey(privateKey.export({ format: "pem", type: "pkcs8" }));
    const jwk = publicKey.export({ format: "jwk" });
    this.x = isoBase64URL.toBuffer(jwk.x!);
    this.y = isoBase64URL.toBuffer(jwk.y!);
  }
  private clientData(type: string, challenge: string) {
    return new TextEncoder().encode(JSON.stringify({ type, challenge, origin: this.origin, crossOrigin: false }));
  }
  create(options: any) {
    this.userHandle = options.user.id;
    const cose = isoCBOR.encode(
      new Map<number, number | Uint8Array>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, this.x],
        [-3, this.y],
      ]),
    );
    const authData = cat(sha256(this.rpId), new Uint8Array([0x45]), u32(this.counter), new Uint8Array(16), new Uint8Array([0, this.id.length]), this.id, cose);
    const attestationObject = isoCBOR.encode(new Map<string, unknown>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]) as never);
    const id = b64(this.id);
    return {
      id,
      rawId: id,
      type: "public-key",
      response: { clientDataJSON: b64(this.clientData("webauthn.create", options.challenge)), attestationObject: b64(attestationObject), transports: ["internal"] },
      clientExtensionResults: {},
      authenticatorAttachment: "platform",
    };
  }
  get(options: any) {
    this.counter++;
    const clientDataJSON = this.clientData("webauthn.get", options.challenge);
    const authData = cat(sha256(this.rpId), new Uint8Array([0x05]), u32(this.counter));
    const signature = sign("sha256", cat(authData, sha256(clientDataJSON)), this.key);
    const id = b64(this.id);
    return {
      id,
      rawId: id,
      type: "public-key",
      response: { clientDataJSON: b64(clientDataJSON), authenticatorData: b64(authData), signature: b64(new Uint8Array(signature)), userHandle: this.userHandle },
      clientExtensionResults: {},
    };
  }
}

const local = () => start({ devLogin: false, authMode: "local" });

async function post(t: TestApp, path: string, body: unknown, cookie = "") {
  const r = await t.req(path, { method: "POST", headers: { "content-type": "application/json", [CSRF_HEADER]: "1", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, json: (await r.json().catch(() => null)) as any, cookie: r.headers.get("set-cookie")?.split(";")[0] ?? "" };
}

const tokenOf = (link: string) => link.slice(link.lastIndexOf("/") + 1).replace(/^setup\?code=/, "");

async function register(t: TestApp, dev: Authenticator, req: Record<string, unknown>, cookie = "") {
  const o = await post(t, "/api/auth/passkey/register/options", req, cookie);
  expect(o.status, JSON.stringify(o.json)).toBe(200);
  return post(t, "/api/auth/passkey/register/verify", { flow: o.json.flow, response: dev.create(o.json.options) }, cookie);
}

async function login(t: TestApp, dev: Authenticator, where: Record<string, string> = {}) {
  const o = await post(t, "/api/auth/passkey/login/options", {});
  expect(o.status).toBe(200);
  return post(t, "/api/auth/passkey/login/verify", { flow: o.json.flow, response: dev.get(o.json.options), ...where });
}

async function setupFirst(t: TestApp, dev = new Authenticator()) {
  const link = ensureSetupLink(t.state)!;
  const r = await register(t, dev, { kind: "setup", link: link.split("code=")[1], email: "Anna@example.de", name: "Anna" });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return { dev, cookie: r.cookie };
}

describe("passkeys (AUTH_MODE=local)", () => {
  it("serves the passkey login page instead of Cloudflare Access", async () => {
    const t = local();
    const r = await t.req("/auth/login?next=/konten");
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain('src="/auth/passkey.js"');
    expect(html).toContain('data-next="/konten"');
    expect((await t.req("/auth/passkey.js")).headers.get("content-type")).toContain("javascript");
    expect((await t.req("/auth/mobile?state=bad state")).status).toBe(400);
  });

  it("sets up a fresh server once with the setup link", async () => {
    const t = local();
    const link = ensureSetupLink(t.state)!;
    expect(link).toMatch(/^http:\/\/localhost:8080\/auth\/setup\?code=/);
    expect(await (await t.req(new URL(link).pathname + new URL(link).search)).text()).toContain("finanzbear einrichten");

    const { cookie } = await setupFirst(t);
    const me = await t.req("/api/me", { headers: { cookie } });
    expect((await me.json()) as any).toMatchObject({ email: "anna@example.de", name: "Anna" });

    // Once there is an account: no new setup link, and old links are dead.
    expect(ensureSetupLink(t.state)).toBeNull();
    const again = await post(t, "/api/auth/passkey/register/options", { kind: "setup", link: link.split("code=")[1], email: "evil@example.de", name: "E" });
    expect(again.status).toBe(400);
  });

  it("logs in with the passkey and keeps the signature counter", async () => {
    const t = local();
    const { dev } = await setupFirst(t);
    const r = await login(t, dev, { next: "/fixkosten" });
    expect(r.status).toBe(200);
    expect(r.json.redirect).toBe("/fixkosten");
    expect(r.cookie).toMatch(/^fb_session=/);
    expect(t.state.db.get<{ counter: number }>("SELECT counter FROM passkeys")!.counter).toBe(dev.counter);

    // Open redirects are cut down to "/".
    expect((await login(t, dev, { next: "//evil.example" })).json.redirect).toBe("/");
  });

  it("rejects replayed flows, foreign origins and unknown passkeys", async () => {
    const t = local();
    const { dev } = await setupFirst(t);
    const o = await post(t, "/api/auth/passkey/login/options", {});
    const response = dev.get(o.json.options);
    expect((await post(t, "/api/auth/passkey/login/verify", { flow: o.json.flow, response })).status).toBe(200);
    expect((await post(t, "/api/auth/passkey/login/verify", { flow: o.json.flow, response })).status).toBe(400);

    const phish = new Authenticator("https://evil.example");
    (phish as any).id.set(dev.id);
    (phish as any).key = (dev as any).key;
    const o2 = await post(t, "/api/auth/passkey/login/options", {});
    expect((await post(t, "/api/auth/passkey/login/verify", { flow: o2.json.flow, response: phish.get(o2.json.options) })).status).toBe(401);

    expect((await login(t, new Authenticator())).status).toBe(401);
  });

  it("hands the app a one-time code on finanzbear://auth", async () => {
    const t = local();
    const { dev } = await setupFirst(t);
    const r = await login(t, dev, { state: "abcdefgh1234" });
    expect(r.cookie).toBe("");
    const url = new URL(r.json.redirect);
    expect(`${url.protocol}//${url.host}`).toBe("finanzbear://auth");
    expect(url.searchParams.get("state")).toBe("abcdefgh1234");
    const tok = await post(t, "/api/auth/token", { code: url.searchParams.get("code") });
    expect(tok.status).toBe(200);
    const me = await t.req("/api/me", { headers: { authorization: `Bearer ${tok.json.token}` } });
    expect(((await me.json()) as any).email).toBe("anna@example.de");
  });

  it("invites a partner into a plan with a link", async () => {
    const t = local();
    const { cookie } = await setupFirst(t);
    const anna = session(t, cookie);
    const plan = await newPlan(anna, "Haushalt");
    const [st, m] = await anna.send("POST", `/api/plans/${plan}/invites`, { email: "ben@example.de" });
    expect(st).toBe(200);
    expect(m.invites).toEqual(["ben@example.de"]);
    expect(m.link).toMatch(/^http:\/\/localhost:8080\/auth\/invite\//);

    const page = await t.req(new URL(m.link).pathname);
    expect(await page.text()).toContain("ben@example.de");

    const ben = new Authenticator();
    // The invite fixes the e-mail: a different one in the request is ignored.
    const r = await register(t, ben, { kind: "invite", link: tokenOf(m.link), email: "mallory@example.de", name: "Ben" });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const [, plans] = await session(t, r.cookie).get("/api/plans");
    expect(plans.map((p: any) => p.id)).toContain(plan);
    expect(((await (await t.req("/api/me", { headers: { cookie: r.cookie } })).json()) as any).email).toBe("ben@example.de");

    // Single use.
    expect((await post(t, "/api/auth/passkey/register/options", { kind: "invite", link: tokenOf(m.link), name: "Ben" })).status).toBe(400);
  });

  it("creates no account without a valid link", async () => {
    const t = local();
    await setupFirst(t);
    expect((await post(t, "/api/auth/passkey/register/options", { kind: "invite", link: "nope", name: "X" })).status).toBe(400);
    expect((await post(t, "/api/auth/passkey/register/options", { name: "X" })).status).toBe(401);
    const expired = createInviteLink(t.state, "late@example.de", null);
    t.state.db.run("UPDATE auth_links SET expires_at = 1");
    expect((await post(t, "/api/auth/passkey/register/options", { kind: "invite", link: tokenOf(expired), name: "L" })).status).toBe(400);
    expect(t.state.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM users")!.n).toBe(1);
  });

  it("manages own passkeys; the last one stays", async () => {
    const t = local();
    const { cookie } = await setupFirst(t);
    const me = session(t, cookie);
    const second = new Authenticator();
    const add = await register(t, second, {}, cookie);
    expect(add.status, JSON.stringify(add.json)).toBe(200);
    expect(add.cookie).toBe("");

    let [, keys] = await me.get("/api/me/passkeys");
    expect(keys).toHaveLength(2);
    expect((await me.send("PATCH", `/api/me/passkeys/${keys[1].id}`, { name: "Mac" }))[0]).toBe(200);
    expect((await me.send("DELETE", `/api/me/passkeys/${keys[0].id}`))[0]).toBe(200);
    [, keys] = await me.get("/api/me/passkeys");
    expect(keys.map((k: any) => k.name)).toEqual(["Mac"]);
    expect((await me.send("DELETE", `/api/me/passkeys/${keys[0].id}`))[0]).toBe(400);

    // The removed passkey no longer works, the remaining one does.
    expect((await login(t, second)).status).toBe(200);
  });
});

describe("AUTH_MODE=access", () => {
  it("keeps plan invites without links", async () => {
    const t = start({ authMode: "access" });
    const anna = await t.login("anna@example.de");
    const plan = await newPlan(anna, "H");
    const [, m] = await anna.send("POST", `/api/plans/${plan}/invites`, { email: "ben@example.de" });
    expect(m.link).toBeUndefined();
  });
});
