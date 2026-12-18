// Port of crates/server/tests/access_jwt.rs: Cloudflare Access JWT verification against a
// mocked certs endpoint (a local node:http server: jose fetches the JWKS itself).
import { createPrivateKey } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { SignJWT } from "jose";
import { afterAll, describe, expect, it } from "vitest";
import { fixture, session, start } from "./helpers";

const KEY = createPrivateKey(fixture("access-test-key.pem"));
const JWKS = fixture("access-jwks.json");
const TEAM = "test.cloudflareaccess.com";
const AUD = "aud-finanzbear";

const token = (aud: string, expOffset: number, kid: string) => {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ email: "Anna@Example.de", aud: [aud], iss: `https://${TEAM}`, iat: now, exp: now + expOffset })
    .setProtectedHeader({ alg: "RS256", kid })
    .sign(KEY);
};

describe("access jwt", () => {
  let certs: Server;
  afterAll(() => certs?.close());

  it("login requires a valid Access JWT", async () => {
    // Mock of https://<team>/cdn-cgi/access/certs
    certs = createServer((req, res) => {
      if (req.url === "/cdn-cgi/access/certs") res.writeHead(200, { "content-type": "application/json" }).end(JWKS);
      else res.writeHead(404).end();
    });
    await new Promise<void>((r) => certs.listen(0, "127.0.0.1", r));
    const certsUrl = `http://127.0.0.1:${(certs.address() as AddressInfo).port}/cdn-cgi/access/certs`;

    const t = start({ devLogin: false, authMode: "access", accessTeamDomain: TEAM, accessAud: AUD, accessCertsUrl: certsUrl });
    const login = (jwt?: string) => t.req("/auth/login?email=evil@example.de", { headers: jwt ? { "cf-access-jwt-assertion": jwt } : {} });

    // The dev ?email= parameter is ignored in production mode.
    expect((await login()).status).toBe(401);
    expect((await login(await token("other-app", 600, "test-kid"))).status).toBe(401);
    expect((await login(await token(AUD, -600, "test-kid"))).status, "expired").toBe(401);
    expect((await login(await token(AUD, 600, "unknown-kid"))).status).toBe(401);
    expect((await login("kaputt")).status).toBe(401);

    const ok = await login(await token(AUD, 600, "test-kid"));
    expect(ok.status).toBe(303);
    const [, me] = await session(t, ok.headers.get("set-cookie")!.split(";")[0]).get("/api/me");
    expect(me.email, "identity comes from the JWT, not from ?email=").toBe("anna@example.de");
  });
});
