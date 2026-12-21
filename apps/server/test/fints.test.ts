// FinTS on the server: hand-over from the app, encrypted login, fetch into the plan without
// duplicates, decoupled approval (push + wait), TAN the server cannot give, removal.
// The FinTS client itself is faked here (its own tests: packages/client/src/bank/fints.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { start } from "./helpers";

const bank = vi.hoisted(() => ({
  logins: [] as any[],
  tanSteps: 0,
  mode: "ok" as "ok" | "decoupled" | "tan",
  txs: [] as { date: string; amount: number; payee: string; purpose: string }[],
}));
vi.mock("@finanzbear/client/bank/fints", () => {
  const saved = { bankingInformation: { bpd: { bankName: "Testbank" } }, tanMethodId: 921, tanMediaName: null };
  const statements = () => ({
    state: "statements",
    account: "DE89370400440532013000",
    statements: [{ format: "mt940", iban: "DE89370400440532013000", accountRef: null, txs: bank.txs, balance: { amount: 1234.5, date: "2026-12-20" } }],
    saved,
  });
  return {
    connect: async (_id: string, login: any) => {
      bank.logins.push(login);
      return { state: "ready", bankName: "Testbank", accounts: [], saved };
    },
    fetchStatements: async () => {
      if (bank.mode === "tan") return { state: "tan", reference: "r1", challenge: "TAN eingeben", decoupled: false, media: null, photo: null };
      if (bank.mode === "decoupled") return { state: "tan", reference: "r1", challenge: "Freigeben", decoupled: true, media: null, photo: null };
      return statements();
    },
    sendTan: async () => (++bank.tanSteps < 2 ? { state: "tan", reference: "r1", challenge: "Freigeben", decoupled: true, media: null, photo: null } : statements()),
    close: () => true,
  };
});
const pushes = vi.hoisted(() => [] as any[]);
vi.mock("../src/push", async (orig) => ({
  ...(await orig<typeof import("../src/push")>()),
  sendToUser: async (_s: unknown, userId: string, payload: unknown) => {
    pushes.push({ userId, payload });
    return 1;
  },
}));

import { timing } from "../src/fints";

const SECRET = Buffer.alloc(32, 7).toString("base64");
const ID = "conn-0000-0001";
const IBAN = "DE89370400440532013000";
const upload = (pin: string | null = "12345") => ({
  bankName: "Testbank",
  blz: "37040044",
  url: "https://fints.bank.example/fints",
  userId: "anna",
  customerId: null,
  pin,
  saved: { bankingInformation: { bpd: { bankName: "Testbank" } }, tanMethodId: 921, tanMediaName: null },
  links: [{ iban: IBAN, accountNumber: "532013000", name: "Girokonto", planAccount: "anna" }],
});

beforeEach(() => {
  bank.logins = [];
  bank.tanSteps = 0;
  bank.mode = "ok";
  bank.txs = [
    { date: "2026-12-02", amount: -1150, payee: "Hausverwaltung", purpose: "Miete" },
    { date: "2026-12-03", amount: 958.81, payee: "Lena", purpose: "" },
    { date: "2026-12-04", amount: -64.3, payee: "dm", purpose: "" },
  ];
  pushes.length = 0;
  timing.pollMs = 1;
  timing.waitMs = 2000;
});
afterEach(() => vi.useRealTimers());

async function setup(over: Record<string, unknown> = {}) {
  const t = start({ bankKeySecret: SECRET, fintsProductId: "TESTPRODUCT", ...over });
  const anna = await t.login("anna@example.de");
  const send = async (method: string, path: string, body?: unknown) => {
    const r = await anna.req(method, path, body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } });
    return [r.status, (await r.json().catch(() => null)) as any] as const;
  };
  const plan = (await send("POST", "/api/plans", { name: "H" }))[1].id as string;
  return { t, anna, send, plan };
}
const until = async (f: () => boolean) => {
  for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 5));
};
const bookings = (t: ReturnType<typeof start>, plan: string) =>
  t.state.db.all<{ id: string; data: string }>("SELECT id, data FROM entities WHERE plan_id = ? AND kind = 'booking' AND deleted = 0", plan).map((r) => ({ id: r.id, ...JSON.parse(r.data) }));

describe("FinTS on the server", () => {
  it("is offered only with a product registration", async () => {
    let { send } = await setup();
    expect((await send("GET", "/api/bank/config"))[1].fints).toBe(true);
    ({ send } = await setup({ fintsProductId: "" }));
    expect((await send("GET", "/api/bank/config"))[1].fints).toBe(false);
    const [st] = await send("PUT", `/api/plans/x/fints/${ID}`, upload());
    expect(st).not.toBe(200);
  });

  it("hand-over, encrypted login, fetch without duplicates", async () => {
    const { t, send, plan } = await setup();
    // Already in the plan from Enable Banking: same day and amount → skipped.
    await send("POST", `/api/plans/${plan}/ops`, {
      ops: [{ opId: "o1", kind: "booking", id: "bank:anna:x1", ts: "0000000000100-0000-a", set: { account: "anna", date: "2026-12-02", amount: -1150, payee: "HAUSVERWALTUNG GMBH", purpose: "", source: "bank" } }],
    });
    const [st, conn] = await send("PUT", `/api/plans/${plan}/fints/${ID}`, upload());
    expect(st).toBe(200);
    expect(JSON.stringify(conn)).not.toContain("12345");
    await until(() => bookings(t, plan).length === 3);
    expect(bank.logins[0]).toMatchObject({ productId: "TESTPRODUCT", userId: "anna", pin: "12345", blz: "37040044" });
    const b = bookings(t, plan);
    expect(b.map((x) => x.payee).sort()).toEqual(["HAUSVERWALTUNG GMBH", "Lena", "dm"]);
    expect(b.filter((x) => x.id.startsWith("fints:anna:")).length).toBe(2);
    const acc = JSON.parse(t.state.db.get<{ data: string }>("SELECT data FROM entities WHERE plan_id = ? AND kind = 'account' AND id = 'anna'", plan)!.data);
    expect(acc.balance).toBe(1234.5);

    // At rest: nothing readable.
    const row = t.state.db.get<{ secret_enc: string; saved_enc: string; last_error: string | null; last_day: string }>("SELECT * FROM fints_links")!;
    expect(row.secret_enc).not.toContain("12345");
    expect(row.saved_enc).not.toContain("Testbank");
    expect(row.last_error).toBeNull();

    // Next fetch (rate limit lifted): same bookings again → nothing new.
    t.state.db.run("UPDATE fints_links SET last_sync = 0");
    const [, again] = await send("POST", `/api/plans/${plan}/fints/${ID}/sync`);
    expect(again.started).toBe(true);
    await until(() => bank.logins.length === 2);
    await new Promise((r) => setTimeout(r, 30));
    expect(bookings(t, plan).length).toBe(3);
    // Right after: rate-limited.
    expect((await send("POST", `/api/plans/${plan}/fints/${ID}/sync`))[1].started).toBe(false);

    // Accounts changed without PIN: the stored PIN stays.
    t.state.db.run("UPDATE fints_links SET last_sync = 0");
    expect((await send("PUT", `/api/plans/${plan}/fints/${ID}`, upload(null)))[0]).toBe(200);
    await until(() => bank.logins.length === 3);
    expect(bank.logins[2].pin).toBe("12345");

    const list = (await send("GET", `/api/plans/${plan}/fints`))[1];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: ID, bankName: "Testbank", needsTan: false, mine: true });
    expect((await send("DELETE", `/api/plans/${plan}/fints/${ID}`))[0]).toBe(200);
    expect(t.state.db.get("SELECT 1 FROM fints_links")).toBeUndefined();
  });

  it("decoupled approval: push, wait, then fetch", async () => {
    bank.mode = "decoupled";
    const { t, send, plan } = await setup();
    await send("PUT", `/api/plans/${plan}/fints/${ID}`, upload());
    await until(() => bookings(t, plan).length === 3);
    expect(pushes.map((p) => p.payload.title)).toEqual(["Testbank: Freigabe nötig"]);
    expect(t.state.db.get<{ needs_tan: number }>("SELECT needs_tan FROM fints_links")!.needs_tan).toBe(0);
  });

  it("a TAN the server cannot give stops the connection and tells the owner", async () => {
    bank.mode = "tan";
    const { t, send, plan } = await setup();
    await send("PUT", `/api/plans/${plan}/fints/${ID}`, upload());
    await until(() => pushes.length === 1);
    const r = t.state.db.get<{ needs_tan: number; last_error: string }>("SELECT needs_tan, last_error FROM fints_links")!;
    expect(r.needs_tan).toBe(1);
    expect(r.last_error).toContain("TAN");
    expect(pushes[0].payload.title).toBe("Testbank: Abruf angehalten");
    expect(bookings(t, plan)).toEqual([]);
  });

  it("only the owner can replace a connection", async () => {
    const { t, send, plan } = await setup();
    await send("PUT", `/api/plans/${plan}/fints/${ID}`, upload());
    const ben = await t.login("ben@example.de");
    const r = await ben.req("PUT", `/api/plans/${plan}/fints/${ID}`, { body: JSON.stringify(upload()), headers: { "content-type": "application/json" } });
    expect([403, 404]).toContain(r.status);
  });
});
