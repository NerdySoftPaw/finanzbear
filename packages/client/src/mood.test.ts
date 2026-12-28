import * as core from "@finanzbear/core";
import { describe, expect, it } from "vitest";
import { accountMood } from "./mood";
import type { Project } from "./types";

const entry = (id: string, name: string, amount: number, startDate: string, owner: string) => ({ id, name, amount, interval: "monthly", startDate, owner, category: "", note: "" });
const booking = (id: string, account: string, date: string, amount: number) => ({ id, account, date, amount, payee: id, purpose: "", source: "bank" });
const make = (balance: number, extra: object = {}): Project =>
  core.projectToJson(
    core.parseProject({
      version: 1,
      year: 2026,
      referenceMonth: "2026-12",
      persons: [{ id: "a", name: "Anna" }],
      incomes: [entry("salary", "Gehalt", 3000, "2026-01-28", "a"), entry("child", "Kindergeld", 255, "2026-01-15", "a")],
      costs: [entry("rent", "Miete", 900, "2026-01-20", "a")],
      accounts: [{ id: "a", balance, balanceDate: "2026-12-10" }],
      ...extra,
    }),
  ) as unknown as Project;

describe("accountMood", () => {
  it("plus: enough until the salary", () => {
    const m = accountMood(make(1000), "2026-12-10");
    expect(m).toMatchObject({ level: "plus", date: null, account: null });
    expect(m.future[0]).toEqual({ date: "2026-12-10", balance: 1000 });
    expect(m.future.at(-1)!.balance).toBe(1000 + 255 - 900 + 3000);
    expect(m.past).toEqual([]);
  });

  it("tight: below 0 € before the salary – child benefit in between doesn't count as salary", () => {
    expect(accountMood(make(500), "2026-12-10")).toMatchObject({ level: "tight", date: "2026-12-20" });
  });

  it("below 0 € only after the salary is not tight", () => {
    const big = { costs: [entry("rent", "Miete", 3500, "2026-01-29", "a")] };
    expect(accountMood(make(100, big), "2026-12-10").level).toBe("plus");
  });

  it("exactly 0 € is not below", () => {
    expect(accountMood(make(645), "2026-12-10").level).toBe("plus");
  });

  it("overdraft: an account is below 0 € today", () => {
    expect(accountMood(make(-1), "2026-12-10").level).toBe("overdraft");
  });

  it("past: the bookings back from today's balance", () => {
    const m = accountMood(make(1000, { bookings: [booking("x", "a", "2026-12-09", -50)] }), "2026-12-10", 3);
    expect(m.past.map((x) => x.balance)).toEqual([1050, 1050, 1000, 1000]);
  });

  it("no known balance: plus without a curve", () => {
    expect(accountMood(make(0, { accounts: [] }), "2026-12-10")).toEqual({ level: "plus", date: null, account: null, past: [], future: [] });
  });
});
