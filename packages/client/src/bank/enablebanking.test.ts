// Enable Banking from the device against a fake API (global fetch mocked, like the engine's
// bridge): bank list, consent, session, paged transactions, balance, errors.
import { afterEach, describe, expect, it, vi } from "vitest";
import { aspsps, end, fetchAccount, pickBalance, session, start, toTransactions } from "./enablebanking";

type Req = { method: string; url: string; body: unknown };
function fake(routes: (r: Req) => [number, unknown]) {
  const seen: Req[] = [];
  vi.stubGlobal("fetch", async (url: string, init: { method?: string; body?: string } = {}) => {
    const r = { method: init.method ?? "GET", url: String(url), body: init.body ? JSON.parse(init.body) : undefined };
    seen.push(r);
    const [status, v] = routes(r);
    return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(v) };
  });
  return seen;
}

afterEach(() => vi.unstubAllGlobals());

describe("Enable Banking on the device", () => {
  it("lists banks and starts the consent with the longest validity", async () => {
    const seen = fake((r) =>
      r.url.includes("/aspsps") ? [200, { aspsps: [{ name: "Volkswagen Bank", country: "DE", logo: "l", maximum_consent_validity: 15552000 }, { country: "DE" }] }]
        : r.url.endsWith("/auth") ? [200, { url: "https://bank.example/consent" }] : [404, {}],
    );
    expect(await aspsps("de")).toEqual([{ name: "Volkswagen Bank", country: "DE", logo: "l" }]);
    expect(seen[0].url).toBe("https://api.enablebanking.com/aspsps?country=DE&psu_type=personal&service=AIS");
    const now = Date.UTC(2026, 11, 21) / 1000;
    expect(await start({ name: "Volkswagen Bank", country: "DE" }, "st1", undefined, now)).toEqual({ url: "https://bank.example/consent" });
    const auth = seen.find((r) => r.url.endsWith("/auth"))!.body as any;
    expect(auth.redirect_url).toBe("https://finanzbear.de/bank/return");
    expect(auth.state).toBe("st1");
    expect(auth.access.valid_until).toBe(new Date((now + 15552000 - 600) * 1000).toISOString().replace(/\.\d{3}Z$/, "Z"));
    await expect(aspsps("Deutschland")).rejects.toThrow("Land ungültig");
  });

  it("session: accounts with IBAN or other id", async () => {
    fake(() => [200, {
      session_id: "s1", access: { valid_until: "2027-06-01T00:00:00Z" },
      accounts: [
        { uid: "u1", account_id: { iban: "DE12 3456" }, name: "Girokonto", cash_account_type: "CACC", currency: "EUR" },
        { uid: "u2", account_id: { other: { identification: "pp-123" } }, cash_account_type: "CARD" },
      ],
    }]);
    const s = await session("c1");
    expect(s.sessionId).toBe("s1");
    expect(s.validUntil).toBe(Date.UTC(2027, 5, 1) / 1000);
    expect(s.accounts).toEqual([
      { uid: "u1", id: "DE123456", isIban: true, name: "Girokonto", type: "CACC", currency: "EUR" },
      { uid: "u2", id: "PP-123", isIban: false, name: "PP-123", type: "CARD", currency: "EUR" },
    ]);
  });

  it("fetches all pages, skips pending, signs debits, takes the booked balance", async () => {
    const seen = fake((r) => {
      if (r.url.includes("/balances")) return [200, { balances: [{ balance_type: "ITAV", balance_amount: { amount: "1000.00" } }, { balance_type: "ITBD", balance_amount: { amount: "812.40" } }] }];
      if (!r.url.includes("continuation_key"))
        return [200, { continuation_key: "next/1", transactions: [
          { booking_date: "2026-12-02", transaction_amount: { amount: "1150.00" }, credit_debit_indicator: "DBIT", status: "BOOK", creditor: { name: "Hausverwaltung" }, remittance_information: ["Miete", " 12/2026 "] },
          { booking_date: "2026-12-03", transaction_amount: { amount: "958.81" }, credit_debit_indicator: "CRDT", status: "BOOK", debtor: { name: "Lena" } },
        ] }];
      return [200, { transactions: [
        { value_date: "2026-12-04T10:00:00", transaction_amount: { amount: "64.30" }, credit_debit_indicator: "DBIT", creditor: { name: "dm" } },
        { booking_date: "2026-12-05", transaction_amount: { amount: "9.99" }, credit_debit_indicator: "DBIT", status: "PDNG" },
      ] }];
    });
    const st = await fetchAccount("u/1", "2026-12-01", "2026-12-21", "DE123456");
    expect(seen.map((r) => r.url.replace("https://api.enablebanking.com", ""))).toEqual([
      "/accounts/u%2F1/balances",
      "/accounts/u%2F1/transactions?date_from=2026-12-01",
      "/accounts/u%2F1/transactions?date_from=2026-12-01&continuation_key=next%2F1",
    ]);
    expect(st).toEqual({
      format: "eb", iban: "DE123456", accountRef: null,
      balance: { amount: 812.4, date: "2026-12-21" },
      txs: [
        { date: "2026-12-02", amount: -1150, payee: "Hausverwaltung", purpose: "Miete 12/2026" },
        { date: "2026-12-03", amount: 958.81, payee: "Lena", purpose: "" },
        { date: "2026-12-04", amount: -64.3, payee: "dm", purpose: "" },
      ],
    });
  });

  it("errors: expired consent, rejected key, other", async () => {
    fake(() => [401, { message: "Session expired" }]);
    await expect(fetchAccount("u1", "2026-12-01", "2026-12-21")).rejects.toMatchObject({ expired: true, message: "Freigabe der Bank abgelaufen – bitte neu verbinden." });
    fake(() => [401, {}]);
    await expect(aspsps("DE")).rejects.toThrow("lehnt den Schlüssel ab");
    fake(() => [500, { error: "boom" }]);
    await expect(end("s1")).rejects.toThrow("Bank-Schnittstelle: boom");
  });

  it("parsing edge cases", () => {
    expect(toTransactions([{ booking_date: "2026-02-30", transaction_amount: { amount: "1" } }, { booking_date: "2026-02-01", transaction_amount: { amount: "x" } }])).toEqual([]);
    expect(pickBalance([])).toBeNull();
    expect(pickBalance([{ balance_type: "OTHER", balance_amount: { amount: 5 } }])).toBe(5);
  });
});
