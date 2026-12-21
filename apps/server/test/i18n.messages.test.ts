// Server texts in English: API errors, login pages, push notifications – German stays the default.
import { addDays } from "@finanzbear/core";
import { describe, expect, it } from "vitest";
import { ensureSetupLink } from "../src/passkey";
import { runOnce } from "../src/push";
import { catalogs, KEYS, msg } from "../src/messages";
import { localToday } from "../src/time";
import { jsonOf, start } from "./helpers";

describe("server messages", () => {
  it("English catalog has every German key, and no empty text", () => {
    expect(Object.keys(catalogs.en).sort()).toEqual([...KEYS].sort());
    for (const k of KEYS) expect(catalogs.en[k].trim(), k).not.toBe("");
    // Placeholders match.
    const ph = (v: string) => [...v.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const k of KEYS) expect(ph(catalogs.en[k]), k).toEqual(ph(catalogs.de[k]));
    expect(msg("en", "err.maxBookings", { n: 5 })).toBe("at most 5 transactions at once");
  });

  it("API errors follow Accept-Language, then the stored language", async () => {
    const t = start();
    const plain = await jsonOf(t.req("/api/me"));
    expect(plain.error).toBe("Nicht angemeldet");
    const en = await jsonOf(t.req("/api/me", { headers: { "accept-language": "en-GB,en;q=0.9" } }));
    expect(en.error).toBe("Not signed in");

    // Stored language wins over the header (also for errors thrown after the login check).
    const anna = await t.login("anna@example.de");
    const [, bad] = await anna.send("PATCH", "/api/me", { name: "" });
    expect(bad.error).toBe("Name muss 1–60 Zeichen haben");
    await anna.send("PATCH", "/api/me", { lang: "en" });
    const [st, badEn] = await anna.send("PATCH", "/api/me", { name: "" });
    expect(st).toBe(400);
    expect(badEn.error).toBe("Name must be 1–60 characters");
    const r = await anna.req("POST", "/api/plans", { body: "{", headers: { "content-type": "application/json", "accept-language": "de" } });
    expect((await jsonOf(r)).error).toBe("Invalid JSON");
  });

  it("login and setup pages in English", async () => {
    const t = start({ devLogin: false });
    const de = await (await t.req("/auth/login")).text();
    expect(de).toContain('<html lang="de">');
    expect(de).toContain("Mit Passkey anmelden");
    const login = await (await t.req("/auth/login", { headers: { "accept-language": "en-US,en;q=0.9" } })).text();
    expect(login).toContain('<html lang="en">');
    expect(login).toContain("Sign in with passkey");
    expect(login).toContain('data-t-cancelled="Cancelled – please try again."');
    expect(login).not.toContain("Anmelden");

    const link = new URL(ensureSetupLink(t.state)!);
    const setup = await (await t.req(link.pathname + link.search, { headers: { "accept-language": "en" } })).text();
    expect(setup).toContain('<html lang="en">');
    expect(setup).toContain("Set up finanzbear");
    expect(setup).toContain("Create passkey");
    // The browser script reads its texts from the page.
    const js = await (await t.req("/auth/passkey.js")).text();
    expect(js).toContain("d.tCancelled");
    expect(js).not.toMatch(/[äöüß]/);
  });

  it("reminders are pushed in the recipient's stored language", async () => {
    const pushed: { token: string; payload: any }[] = [];
    const apns = { send: async (_env: string, token: string, payload: unknown) => (pushed.push({ token, payload }), "ok" as const) };
    const t = start({}, { apns: apns as never });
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
    const anna = await t.login("anna@example.de");
    const [, plan] = await anna.send("POST", "/api/plans/import", { name: "Haushalt", project });
    // Ben is invited and joins at his first login.
    await anna.send("POST", `/api/plans/${plan.id}/invites`, { email: "ben@example.de" });
    const ben = await t.login("ben@example.de");
    await anna.send("PATCH", `/api/plans/${plan.id}/me`, { personId: "p-anna" });
    await ben.send("PATCH", `/api/plans/${plan.id}/me`, { personId: "p-ben" });
    await ben.send("PATCH", "/api/me", { lang: "en" });
    const annaToken = "a".repeat(64);
    const benToken = "b".repeat(64);
    expect((await anna.send("POST", "/api/push/apns", { token: annaToken, env: "sandbox", leadDays: 2 }))[0]).toBe(200);
    expect((await ben.send("POST", "/api/push/apns", { token: benToken, env: "sandbox", leadDays: 2 }))[0]).toBe(200);

    await runOnce(t.state);
    const debt = (token: string, id: string) => pushed.find((p) => p.token === token && p.payload.tag === `debt:${id}:${tomorrow}`)?.payload;
    expect(debt(annaToken, "d1")?.title).toBe("Zahlung morgen: Kopfhörer");
    const en = debt(benToken, "d2");
    expect(en?.title, JSON.stringify(pushed)).toBe("Payment tomorrow: Schuhe");
    expect(en.body).toContain("to Klarna");
    expect(en.body).toContain("· Haushalt");

    // The test notification too.
    pushed.length = 0;
    await ben.send("POST", "/api/push/test", {});
    expect(pushed[0].payload.body).toBe("Notifications are working, Ben! 🐻");
  });
});
