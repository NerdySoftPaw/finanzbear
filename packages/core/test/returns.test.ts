// Returned direct debits (`returned:` / `return:`, paired in packages/client/src/import/returns.ts):
// handled, but no payment, no spending, no receipt, no double debit.
import { describe, expect, it } from "vitest";
import { matchedOf } from "../src/accounts";
import { actuals } from "../src/actuals";
import { missingReceipts } from "../src/health";
import { anomalies } from "../src/insights";
import { covers, isReturnPair } from "../src/model";
import { parseProject } from "../src/sync";
import type { Booking } from "../src/types";

const b = (id: string, x: Partial<Booking>): Booking => ({ id, account: "joint", date: "2026-11-02", amount: -300, payee: "Autobank", purpose: "", source: "bank", matched: null, note: "", ...x });
const p = (bookings: Booking[]) => parseProject({ version: 1, year: 2026, referenceMonth: "2026-11", persons: [], incomes: [], debts: [], savings: [], transfers: [], budgets: [], expenses: [], matches: [], fuelCards: [], vehicles: [], fuelUps: [], accounts: [], rules: [], costs: [{ id: "auto", name: "Auto", amount: 300, interval: "monthly", startDate: "2026-01-02", owner: "joint", category: "Auto" }], bookings } as never);

const debit = b("d1", { matched: "returned:r1", also: ["cost:auto:2026-11-02"], category: "Auto" });
const ret = b("r1", { date: "2026-11-05", amount: 300, purpose: "Rücklastschrift", matched: "return:d1" });
const retry = b("d2", { date: "2026-11-03", matched: "cost:auto:2026-11-02" });

describe("returned debits in the core", () => {
  it("are handled but cover no payment", () => {
    expect([isReturnPair(debit.matched), isReturnPair(ret.matched), isReturnPair("cost:auto:2026-11-02"), isReturnPair(null)]).toEqual([true, true, false, false]);
    expect(covers(debit)).toEqual([]);
    expect(covers(ret)).toEqual([]);
    expect(covers(retry)).toEqual(["cost:auto:2026-11-02"]);
    expect([matchedOf(debit), matchedOf(ret), matchedOf(retry)]).toEqual([null, null, "cost:auto:2026-11-02"]);
  });

  it("count neither as spending nor need a receipt nor look like a double debit", () => {
    const q = p([debit, ret, retry]);
    expect(actuals(q, 2026, 11, "2026-11-20").rows.find((r) => r.category === "Auto")?.actual).toBe(300);
    expect(missingReceipts(q, "2026-11-20", 100).map((x) => x.id)).toEqual([]);
    expect(anomalies(q, "2026-11-20", 30)).toEqual([]);
    // Without the pairing the same bookings would.
    const plain = p([{ ...debit, matched: null, also: [] }, retry]);
    expect(anomalies(plain, "2026-11-20", 30).map((a) => a.kind)).toEqual(["duplicate"]);
  });
});
