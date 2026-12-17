import { generateKeyPairSync, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Apns, apnsEndpoint, parseApnsEndpoint, type ApnsTransport } from "../src/apns";
import { start } from "./helpers";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const PEM = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
const TOKEN = "a".repeat(64);

function recorder(status = 200, body = "") {
  const calls: { host: string; path: string; headers: Record<string, string>; body: string }[] = [];
  const transport: ApnsTransport = async (host, path, headers, b) => {
    calls.push({ host, path, headers, body: b });
    return { status, body };
  };
  return { calls, transport };
}

describe("apns", () => {
  it("signs the provider token with the .p8 key (ES256) and reuses it", () => {
    let t = 1_800_000_000;
    const apns = new Apns(PEM.replace(/\n/g, "\\n"), "8NTZ975HJJ", "ABCDE12345", "de.finanzbear.app", recorder().transport, () => t);
    const jwt = apns.jwt();
    const [h, p, s] = jwt.split(".");
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ alg: "ES256", kid: "8NTZ975HJJ" });
    expect(JSON.parse(Buffer.from(p, "base64url").toString())).toEqual({ iss: "ABCDE12345", iat: t });
    expect(verify("sha256", Buffer.from(`${h}.${p}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"))).toBe(true);
    t += 600;
    expect(apns.jwt()).toBe(jwt);
    t += 3000;
    expect(apns.jwt()).not.toBe(jwt);
  });

  it("rejects bad configuration", () => {
    expect(() => new Apns(PEM, "short", "ABCDE12345", "x")).toThrow(/APNS_KEY_ID/);
    expect(() => new Apns(PEM, "8NTZ975HJJ", "nope", "x")).toThrow(/APNS_TEAM_ID/);
  });

  it("sends the web push payload as an alert; unregistered devices are gone", async () => {
    const ok = recorder(200);
    const apns = new Apns(PEM, "8NTZ975HJJ", "ABCDE12345", "de.finanzbear.app", ok.transport);
    expect(await apns.send("production", TOKEN, { title: "Fällig", body: "Miete morgen", tag: "due:x", url: "/" })).toBe("ok");
    const c = ok.calls[0];
    expect(c.host).toBe("https://api.push.apple.com");
    expect(c.path).toBe(`/3/device/${TOKEN}`);
    expect(c.headers["apns-topic"]).toBe("de.finanzbear.app");
    expect(c.headers["apns-push-type"]).toBe("alert");
    expect(c.headers.authorization.startsWith("bearer ")).toBe(true);
    expect(JSON.parse(c.body)).toEqual({ aps: { alert: { title: "Fällig", body: "Miete morgen" }, sound: "default", "thread-id": "due:x" }, url: "/" });

    const sandbox = recorder(200);
    await new Apns(PEM, "8NTZ975HJJ", "ABCDE12345", "t", sandbox.transport).send("sandbox", TOKEN, {});
    expect(sandbox.calls[0].host).toBe("https://api.sandbox.push.apple.com");

    expect(await new Apns(PEM, "8NTZ975HJJ", "ABCDE12345", "t", recorder(410, '{"reason":"Unregistered"}').transport).send("production", TOKEN, {})).toBe("gone");
    expect(await new Apns(PEM, "8NTZ975HJJ", "ABCDE12345", "t", recorder(400, '{"reason":"BadDeviceToken"}').transport).send("production", TOKEN, {})).toBe("gone");
    expect(await new Apns(PEM, "8NTZ975HJJ", "ABCDE12345", "t", recorder(403, '{"reason":"InvalidProviderToken"}').transport).send("production", TOKEN, {})).toEqual({
      failed: "APNs 403 InvalidProviderToken",
    });
  });

  it("endpoint format", () => {
    expect(parseApnsEndpoint(apnsEndpoint("sandbox", TOKEN))).toEqual({ env: "sandbox", token: TOKEN });
    expect(parseApnsEndpoint("apns:prod:abc")).toBeNull();
    expect(parseApnsEndpoint("https://push.example/abc")).toBeNull();
  });

  it("an iPhone registered via /push/apns gets the test notification", async () => {
    const rec = recorder(200);
    const t = start({}, { apns: new Apns(PEM, "8NTZ975HJJ", "ABCDE12345", "de.finanzbear.app", rec.transport) });
    const anna = await t.login("anna@example.de");
    expect((await anna.get("/api/push/config"))[1].apns).toBe(true);

    const [bad] = await anna.send("POST", "/api/push/apns", { token: "not-hex", env: "production" });
    expect(bad).toBe(400);
    const [status, r] = await anna.send("POST", "/api/push/apns", { token: TOKEN.toUpperCase(), env: "sandbox", leadDays: 2 });
    expect(status).toBe(200);
    expect(r.endpoint).toBe(`apns:sandbox:${TOKEN}`);
    // Same device again: still one row.
    await anna.send("POST", "/api/push/apns", { token: TOKEN, env: "sandbox", leadDays: 5 });
    const rows = t.state.db.all<{ lead_days: number }>("SELECT lead_days FROM push_subscriptions");
    expect(rows).toEqual([{ lead_days: 5 }]);

    const [, test] = await anna.send("POST", "/api/push/test");
    expect(test.delivered).toBe(1);
    expect(rec.calls[0].host).toBe("https://api.sandbox.push.apple.com");
    expect(JSON.parse(rec.calls[0].body).aps.alert.body).toContain("Benachrichtigungen funktionieren");

    // Uninstalled: APNs says gone → the device is removed.
    const gone = recorder(410, '{"reason":"Unregistered"}');
    t.state.apns = new Apns(PEM, "8NTZ975HJJ", "ABCDE12345", "de.finanzbear.app", gone.transport);
    expect((await anna.send("POST", "/api/push/test"))[1].delivered).toBe(0);
    expect(t.state.db.all("SELECT endpoint FROM push_subscriptions")).toEqual([]);

    // Unsubscribe with the returned endpoint.
    t.state.apns = new Apns(PEM, "8NTZ975HJJ", "ABCDE12345", "de.finanzbear.app", rec.transport);
    await anna.send("POST", "/api/push/apns", { token: TOKEN, env: "production" });
    await anna.send("POST", "/api/push/unsubscribe", { endpoint: `apns:production:${TOKEN}` });
    expect(t.state.db.all("SELECT endpoint FROM push_subscriptions")).toEqual([]);
  });
});
