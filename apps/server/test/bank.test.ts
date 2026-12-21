// Port of crates/server/tests/bank.rs: bank access against a fake Enable Banking API,
// with every user's own Enable Banking key (BYOK).
import { Hono } from "hono";
import { decodeProtectedHeader } from "jose";
import { describe, expect, it } from "vitest";
import { keyOf, openKey, sealKey } from "../src/bank";
import { fakeFetch, fixture, jsonOf, start } from "./helpers";

const EB = "http://enablebanking.test";
const SECRET = Buffer.alloc(32, 7).toString("base64");
const APP = "app-1-0000-test";
const PEM = fixture("enablebanking-test.pem");

function fakeBank() {
  const fake = { auth: null as any, deleted: [] as string[], errors: [] as string[] };
  // Assertions inside the fake are collected and checked by the test (a throw here would only become a 500).
  const check = (ok: boolean, msg: string) => {
    if (!ok) fake.errors.push(msg);
  };
  const app = new Hono()
    .get("/aspsps", (c) => {
      const header = decodeProtectedHeader(c.req.header("authorization")!.replace(/^Bearer /, ""));
      if (header.kid !== APP) return c.json({ message: "Application not found" }, 401);
      return c.json({ aspsps: [{ name: "Revolut", country: "LT", logo: "x", maximum_consent_validity: 15552000 }] });
    })
    .post("/auth", async (c) => {
      const token = c.req.header("authorization")!.replace(/^Bearer /, "");
      const header = decodeProtectedHeader(token);
      check(header.kid === APP, `kid ${header.kid}`);
      check(header.alg === "RS256", `alg ${header.alg}`);
      fake.auth = await c.req.json();
      return c.json({ url: "https://bank.example/consent", authorization_id: "a1" });
    })
    .post("/sessions", async (c) => {
      const body = await c.req.json();
      check(body.code === "c1", `code ${body.code}`);
      return c.json({
        session_id: "s1",
        access: { valid_until: "2027-04-01T00:00:00Z" },
        accounts: [
          { uid: "u-other", account_id: { iban: "LT00 0000 0000 0000 0001" }, currency: "EUR", cash_account_type: "CACC" },
          { uid: "u1", account_id: { iban: "LT12 1000 0111 0100 1000" }, currency: "EUR", cash_account_type: "CACC" },
        ],
      });
    })
    .delete("/sessions/:id", (c) => {
      fake.deleted.push(c.req.param("id"));
      return c.json({});
    })
    .get("/accounts/:uid/balances", (c) => {
      check(c.req.param("uid") === "u1", `balances of ${c.req.param("uid")}`);
      return c.json({
        balances: [
          { balance_type: "ITAV", balance_amount: { amount: "1000.00", currency: "EUR" } },
          { balance_type: "ITBD", balance_amount: { amount: "812.40", currency: "EUR" } },
        ],
      });
    })
    .get("/accounts/:uid/transactions", (c) => {
      check(c.req.query("date_from") !== undefined, "date_from missing");
      const cont = c.req.query("continuation_key");
      if (cont === undefined)
        return c.json({
          continuation_key: "next/1",
          transactions: [
            { entry_reference: "r1", booking_date: "2026-10-02", transaction_amount: { amount: "1150.00", currency: "EUR" },
              credit_debit_indicator: "DBIT", status: "BOOK", creditor: { name: "Hausverwaltung" }, remittance_information: ["Miete 10/2026"] },
            { entry_reference: "r2", booking_date: "2026-10-03", transaction_amount: { amount: "958.81", currency: "EUR" },
              credit_debit_indicator: "CRDT", status: "BOOK", debtor: { name: "Lena" } },
          ],
        });
      if (cont === "next/1")
        return c.json({
          transactions: [
            { entry_reference: "r3", booking_date: "2026-10-04", transaction_amount: { amount: "64.30", currency: "EUR" },
              credit_debit_indicator: "DBIT", status: "BOOK", creditor: { name: "dm" } },
            { booking_date: "2026-10-05", transaction_amount: { amount: "9.99", currency: "EUR" }, credit_debit_indicator: "DBIT", status: "PDNG" },
          ],
        });
      check(false, `unexpected continuation ${cont}`);
      return c.json({}, 500);
    });
  return { fake, app };
}

const setup = (over: Record<string, unknown> = {}) => {
  const { fake, app: eb } = fakeBank();
  const t = start({ bankKeySecret: SECRET, enablebankingUrl: EB, publicUrl: "https://finanzbear.example", ...over }, { fetch: fakeFetch({ [EB]: eb }) });
  return { fake, t };
};

describe("bank keys (BYOK)", () => {
  it("stores, checks and never returns the user's key", async () => {
    const { t } = setup();
    const anna = await t.login("anna@example.de");
    const ben = await t.login("ben@example.de");
    const json = async (who: typeof anna, method: string, path: string, body?: unknown) => {
      const r = await who.req(method, path, body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } });
      return [r.status, (await r.json().catch(() => null)) as any] as const;
    };

    let [st, cfg] = await json(anna, "GET", "/api/bank/config");
    expect(cfg).toEqual({ enabled: false, byok: true, redirectUrl: "https://finanzbear.example/api/bank/callback", fints: false });
    [st] = await json(anna, "GET", "/api/bank/aspsps?country=DE");
    expect(st, "no own key: no bank list").toBe(400);

    // Not a key / wrong application: rejected, nothing stored.
    [st] = await json(anna, "PUT", "/api/me/bank-key", { appId: APP, key: "nope" });
    expect(st).toBe(400);
    let body: any;
    [st, body] = await json(anna, "PUT", "/api/me/bank-key", { appId: "other-app-0000", key: PEM });
    expect(st).toBe(400);
    expect(body.error ?? body.message ?? "", JSON.stringify(body)).toContain("lehnt den Schlüssel ab");

    // Pasted the env way (literal \n): accepted.
    [st] = await json(anna, "PUT", "/api/me/bank-key", { appId: APP, key: PEM.trim().replaceAll("\n", "\\n") });
    expect(st).toBe(200);
    [st, body] = await json(anna, "GET", "/api/me/bank-key");
    expect(body.configured).toBe(true);
    expect(body.readable).toBe(true);
    expect(body.appId).toBe(APP);
    expect(JSON.stringify(body)).not.toContain("PRIVATE");
    expect((await json(anna, "GET", "/api/bank/config"))[1].enabled).toBe(true);
    expect((await json(ben, "GET", "/api/bank/config"))[1].enabled, "per user").toBe(false);

    // At rest: encrypted, bound to the user.
    const row = t.state.db.get<{ user_id: string; key_enc: string }>("SELECT user_id, key_enc FROM bank_keys")!;
    expect(row.key_enc.startsWith("v1:")).toBe(true);
    expect(row.key_enc).not.toContain("PRIVATE");
    expect(openKey(t.state, row.user_id, row.key_enc).trim()).toBe(PEM.trim());
    expect(() => openKey(t.state, "someone-else", row.key_enc)).toThrow();
    expect(keyOf(t.state, row.user_id)?.appId).toBe(APP);

    // Another server secret cannot read it (reported as "not readable", not a crash).
    const other = { ...t.state, config: { ...t.state.config, bankKeySecret: Buffer.alloc(32, 9).toString("base64") } };
    expect(keyOf(other, row.user_id)).toBeNull();
    expect(openKey(t.state, "u", sealKey(t.state, "u", "x"))).toBe("x");

    [st] = await json(anna, "DELETE", "/api/me/bank-key");
    expect(st).toBe(200);
    expect((await json(anna, "GET", "/api/me/bank-key"))[1].configured).toBe(false);
  });

  it("without BANK_KEY_SECRET bank access is off", async () => {
    const { t } = setup({ bankKeySecret: "" });
    const anna = await t.login("anna@example.de");
    const r = await anna.req("GET", "/api/bank/config");
    expect(await r.json()).toMatchObject({ enabled: false, byok: false });
    expect((await anna.req("GET", "/api/me/bank-key")).status).toBe(404);
  });
});

describe("bank", () => {
  it("connect, fetch, disconnect", async () => {
    const { fake, t } = setup();
    const anna = await t.login("anna@example.de");
    const json = async (method: string, path: string, body?: unknown) =>
      jsonOf(anna.req(method, path, body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }));

    await json("PUT", "/api/me/bank-key", { appId: APP, key: PEM });
    expect((await json("GET", "/api/bank/config")).enabled).toBe(true);
    const plan = (await json("POST", "/api/plans", { name: "H" })).id;
    // The joint account's IBAN picks the right one of the bank's accounts.
    // Plus the rent and a rule "Hausverwaltung → Miete": the fetch assigns the booking.
    const ops = {
      ops: [
        { opId: "o1", kind: "account", id: "joint", ts: "0000000000100-0000-a", set: { iban: "LT121000011101001000", note: "" } },
        { opId: "o2", kind: "cost", id: "miete", ts: "0000000000100-0001-a", set: {
          name: "Miete", amount: 1150.0, interval: "monthly", startDate: "2026-01-01", owner: "joint", category: "Wohnen", note: "" } },
        { opId: "o3", kind: "rule", id: "r1", ts: "0000000000100-0002-a", set: { target: "cost:miete", payee: "Hausverwaltung" } },
        { opId: "o4", kind: "rule", id: "bad", ts: "0000000000100-0003-a", set: { target: "transfer:x" } },
        { opId: "o5", kind: "rule", id: "r2", ts: "0000000000100-0004-a", set: { target: "none", payee: "dm" } },
      ],
    };
    const res = await json("POST", `/api/plans/${plan}/ops`, ops);
    expect(res.rejected.map((r: any) => r.opId), `invalid rule target is rejected: ${JSON.stringify(res)}`).toEqual(["o4"]);

    const banks = await json("GET", "/api/bank/aspsps?country=LT");
    expect(banks[0].name).toBe("Revolut");
    const r = await json("POST", `/api/plans/${plan}/bank/connect`, { account: "joint", aspsp: { name: "Revolut", country: "LT" } });
    expect(r.url).toBe("https://bank.example/consent");
    expect(fake.auth.redirect_url).toBe("https://finanzbear.example/api/bank/callback");
    expect(fake.auth.aspsp.name).toBe("Revolut");
    const st = fake.auth.state as string;

    // Unknown state: back to the app with an error.
    let cb = await t.req("/api/bank/callback?code=c1&state=nope");
    expect(cb.headers.get("location")!.startsWith("/?bank=error")).toBe(true);
    // The bank sends the user back (no cookie needed).
    cb = await t.req(`/api/bank/callback?code=c1&state=${st}`);
    expect(cb.headers.get("location")).toBe("/?bank=ok");
    // State is single-use.
    cb = await t.req(`/api/bank/callback?code=c1&state=${st}`);
    expect(cb.headers.get("location")!.startsWith("/?bank=error")).toBe(true);

    // Started in the native app: the bank sends the user back into the app.
    await json("POST", `/api/plans/${plan}/bank/connect`, { account: "joint", aspsp: { name: "Revolut", country: "LT" }, app: true });
    const appState = fake.auth.state as string;
    expect(appState.startsWith("app-")).toBe(true);
    cb = await t.req(`/api/bank/callback?error=access_denied&state=${appState}`);
    expect(cb.headers.get("location")!.startsWith("finanzbear://bank?bank=error")).toBe(true);

    let links = await json("GET", `/api/plans/${plan}/bank`);
    expect(links[0].account).toBe("joint");
    expect(links[0].iban).toBe("LT121000011101001000");
    expect(Number.isInteger(links[0].lastSync)).toBe(true);
    expect(links[0].lastError, JSON.stringify(links)).toBeNull();

    const changes = await json("GET", `/api/plans/${plan}/changes?since=0`);
    const entities: any[] = changes.entities;
    const bookings = entities.filter((e) => e.kind === "booking");
    expect(bookings.length, `pending skipped: ${JSON.stringify(bookings)}`).toBe(3);
    const rent = bookings.find((b) => b.data.payee === "Hausverwaltung");
    expect(rent.data.amount).toBe(-1150);
    expect(rent.data.source).toBe("bank");
    expect(rent.data.purpose).toBe("Miete 10/2026");
    expect(rent.data.matched, "assigned by the rule").toBe("cost:miete:2026-10-01");
    expect(entities.some((e) => e.kind === "match" && e.id === "cost:miete:2026-10-01" && e.data.auto === true)).toBe(true);
    const dm = bookings.find((b) => b.data.payee === "dm");
    expect(dm.data.matched, "rule 'belongs to nothing'").toBe("none");
    const lena = bookings.find((b) => b.data.payee === "Lena");
    expect(lena.data.matched ?? null).toBeNull();
    expect(rent.id.startsWith("bank:joint:")).toBe(true);
    const account = entities.find((e) => e.kind === "account");
    expect(account.data.balance).toBe(812.4);
    expect(account.data.bank).toBe("Revolut");
    expect(Object.keys(account.data).some((k) => k.startsWith("stmt."))).toBe(true);

    // Manual sync right after: skipped (rate limit), nothing changes.
    await anna.req("POST", `/api/plans/${plan}/bank/sync`);
    const again = await json("GET", `/api/plans/${plan}/changes?since=${changes.seq}`);
    expect(again.entities).toEqual([]);

    expect((await anna.req("DELETE", `/api/plans/${plan}/bank/joint`)).ok).toBe(true);
    expect(fake.deleted).toEqual(["s1"]);
    links = await json("GET", `/api/plans/${plan}/bank`);
    expect(links).toEqual([]);
    expect(fake.errors).toEqual([]);
  });

  it("a connection fetches with its owner's key; without it the link reports why", async () => {
    const { fake, t } = setup();
    const anna = await t.login("anna@example.de");
    const send = (method: string, path: string, body?: unknown) =>
      anna.req(method, path, body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } });
    await send("PUT", "/api/me/bank-key", { appId: APP, key: PEM });
    const plan = ((await (await send("POST", "/api/plans", { name: "H" })).json()) as any).id;
    await send("POST", `/api/plans/${plan}/ops`, {
      ops: [{ opId: "o1", kind: "account", id: "joint", ts: "0000000000100-0000-a", set: { iban: "LT121000011101001000", note: "" } }],
    });
    await send("POST", `/api/plans/${plan}/bank/connect`, { account: "joint", aspsp: { name: "Revolut", country: "LT" } });
    await t.req(`/api/bank/callback?code=c1&state=${fake.auth.state}`);
    // Key removed: the next fetch records the reason instead of calling the bank.
    await send("DELETE", "/api/me/bank-key");
    t.state.db.run("UPDATE bank_links SET last_sync = 0");
    await send("POST", `/api/plans/${plan}/bank/sync`);
    const links = (await (await send("GET", `/api/plans/${plan}/bank`)).json()) as any[];
    expect(links[0].lastError).toContain("Kein eigener Enable-Banking-Schlüssel");
    // Disconnecting still works (the bank session cannot be ended without the key).
    expect((await send("DELETE", `/api/plans/${plan}/bank/joint`)).ok).toBe(true);
    expect(fake.deleted).toEqual([]);
    expect(fake.errors).toEqual([]);
  });
});
