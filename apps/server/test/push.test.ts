// Port of crates/server/tests/push.rs: web push end to end – subscribe, daily job, encrypted
// delivery (decrypted like a browser, RFC 8291), de-duplication; backup-check reminder.
import { createDecipheriv, createECDH, hkdfSync, type ECDH } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addDays } from "@finanzbear/core";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { Db } from "../src/db";
import { backupReminder, runOnce, Vapid } from "../src/push";
import { localToday } from "../src/time";
import { fakeFetch, jsonOf, start } from "./helpers";

const PUSH = "http://127.0.0.1:9";

interface Delivery {
  headers: Headers;
  body: Buffer;
}

/** Fake push service: stores every delivery and answers with `status`. */
function pushService(status: number) {
  const inbox: Delivery[] = [];
  const app = new Hono().post("/push/:id", async (c) => {
    inbox.push({ headers: c.req.raw.headers, body: Buffer.from(await c.req.arrayBuffer()) });
    return c.body(null, status as 201);
  });
  return { endpoint: `${PUSH}/push/device1`, inbox, app };
}

/** RFC 8291 / RFC 8188 (aes128gcm) decryption, as the browser does it. */
function decrypt(body: Buffer, ua: ECDH, authSecret: Buffer): Buffer {
  const salt = body.subarray(0, 16);
  const rs = body.readUInt32BE(16);
  const idlen = body[20];
  const asPublic = body.subarray(21, 21 + idlen);
  const ciphertext = body.subarray(21 + idlen);
  expect(idlen).toBe(65);
  expect(ciphertext.length).toBeLessThanOrEqual(rs);
  const ecdhSecret = ua.computeSecret(asPublic);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), ua.getPublicKey(), asPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", ecdhSecret, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const decipher = createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
  const padded = Buffer.concat([decipher.update(ciphertext.subarray(0, ciphertext.length - 16)), decipher.final()]);
  // Single (last) record: content, then the delimiter 0x02, then zero padding.
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end--;
  expect(padded[end], "last-record delimiter").toBe(2);
  return padded.subarray(0, end);
}

describe("push", () => {
  it("reminder is pushed once and decryptable", async () => {
    const [priv, pub] = Vapid.generate();
    const svc = pushService(201);
    const t = start({ vapidPrivateKey: priv }, { fetch: fakeFetch({ [PUSH]: svc.app }) });
    const anna = await t.login("anna@example.de");

    const config = await jsonOf(t.req("/api/push/config"));
    expect(config.publicKey).toBe(pub);

    // Plan with Anna and a PayPal payment of Anna due tomorrow.
    const [today] = localToday("Europe/Berlin");
    const tomorrow = addDays(today, 1);
    const project = {
      version: 1, year: 2026, referenceMonth: "2026-10",
      persons: [{ id: "p-anna", name: "Anna" }, { id: "p-ben", name: "Ben" }],
      debts: [
        { id: "d1", name: "Kopfhörer", owner: "p-anna", provider: "PayPal", kind: "later", amount: 99, firstDueDate: tomorrow },
        { id: "d2", name: "Schuhe", owner: "p-ben", provider: "Klarna", kind: "later", amount: 50, firstDueDate: tomorrow },
      ],
    };
    const [, plan] = await anna.send("POST", "/api/plans/import", { name: "Haushalt", project });
    await anna.send("PATCH", `/api/plans/${plan.id}/me`, { personId: "p-anna" });

    // Browser side: key pair + auth secret.
    const ua = createECDH("prime256v1");
    ua.generateKeys();
    const authSecret = Buffer.alloc(16, 7);
    const [st] = await anna.send("POST", "/api/push/subscriptions", {
      endpoint: svc.endpoint,
      keys: { p256dh: ua.getPublicKey().toString("base64url"), auth: authSecret.toString("base64url") },
      leadDays: 2,
    });
    expect(st).toBe(200);

    // In-app list: only Anna's reminder (Ben's is not for her).
    const [, list] = await anna.get(`/api/plans/${plan.id}/reminders?days=2`);
    expect(list.length, JSON.stringify(list)).toBe(1);
    expect(list[0].key).toBe(`debt:d1:${tomorrow}`);

    // Date-dependent reminders (monthly summary early in the month, weekly digest, …) may be
    // sent alongside, so look for the debt reminder by its tag.
    const first = await runOnce(t.state);
    expect(first).toBe(svc.inbox.length);
    expect(await runOnce(t.state), "sent only once").toBe(0);
    const debt = svc.inbox.filter((d) => JSON.parse(decrypt(d.body, ua, authSecret).toString("utf8")).tag === `debt:d1:${tomorrow}`);
    expect(debt.length, "debt reminder delivered once").toBe(1);

    const { headers, body } = debt[0];
    expect(headers.get("content-encoding")).toBe("aes128gcm");
    expect(headers.get("authorization")!.startsWith("vapid t=")).toBe(true);
    const msg = JSON.parse(decrypt(body, ua, authSecret).toString("utf8"));
    expect(msg.title).toBe("Zahlung morgen: Kopfhörer");
    expect(msg.body, JSON.stringify(msg)).toContain("99,00 € an PayPal");

    // Test notification endpoint reaches the device too.
    const [, tst] = await anna.send("POST", "/api/push/test", {});
    expect(tst.delivered).toBe(1);
    expect(JSON.parse(decrypt(svc.inbox.at(-1)!.body, ua, authSecret).toString("utf8")).tag).toBe("test");
  });

  it("gone subscriptions are removed", async () => {
    const [priv] = Vapid.generate();
    const svc = pushService(410);
    const t = start({ vapidPrivateKey: priv }, { fetch: fakeFetch({ [PUSH]: svc.app }) });
    const ben = await t.login("ben@example.de");
    const ua = createECDH("prime256v1");
    ua.generateKeys();
    await ben.send("POST", "/api/push/subscriptions", {
      endpoint: svc.endpoint,
      keys: { p256dh: ua.getPublicKey().toString("base64url"), auth: Buffer.alloc(16, 1).toString("base64url") },
    });
    const [, tst] = await ben.send("POST", "/api/push/test", {});
    expect(tst.delivered).toBe(0);
    expect(svc.inbox.length).toBe(1);
    const left = t.state.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM push_subscriptions")!.n;
    expect(left, "410 Gone removes the subscription").toBe(0);
  });

  it("backup check reminder", () => {
    const dir = mkdtempSync(join(tmpdir(), "fb-backup-"));
    try {
      const t = start({ databasePath: join(dir, "finanzbear.db") }, { db: new Db(":memory:") });
      const [today] = localToday(t.state.config.timezone);
      const write = (v: unknown) => writeFileSync(join(dir, "backup-check.json"), JSON.stringify(v));
      // No status file: test not set up, nothing to report.
      expect(backupReminder(t.state, today)).toBeNull();
      const now = Date.now();
      write({ checkedAt: new Date(now).toISOString(), ok: true });
      expect(backupReminder(t.state, today)).toBeNull();
      write({ checkedAt: new Date(now).toISOString(), ok: false, detail: "r2: integrity_check fehlgeschlagen" });
      const r = backupReminder(t.state, today)!;
      expect(r.body.includes("fehlgeschlagen") && r.key.endsWith(":failed"), JSON.stringify(r)).toBe(true);
      write({ checkedAt: new Date(now - 12 * 86_400_000).toISOString(), ok: true });
      expect(backupReminder(t.state, today)!.key.endsWith(":stale")).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
