import { describe, expect, it } from "vitest";
import type { Booking, Expected } from "../types";
import { candidatesFor, widerFor } from "./candidates";

const e = (kind: Expected["kind"], amount: number, date: string): Expected =>
  ({ kind, entity: "x", name: "Miete", owner: "joint", account: "joint", due: date, date, amount, recurring: true, names: [], mandateRef: "", creditorId: "", iban: "" }) as Expected;
const b = (id: string, amount: number, date: string, account = "joint"): Booking =>
  ({ id, account, date, amount, payee: "", purpose: "", source: "bank", matched: null, note: "" });

describe("Taler candidates", () => {
  it("same account and direction, similar amount and date", () => {
    const list = [b("ok", -1180, "2026-10-03"), b("far", -1150, "2026-10-20"), b("in", 1150, "2026-10-01"), b("other", -1150, "2026-10-01", "anna"), b("cheap", -500, "2026-10-01")];
    expect(candidatesFor(e("cost", 1150, "2026-10-01"), list).map((x) => x.id)).toEqual(["ok"]);
    expect(candidatesFor(e("income", 1150, "2026-10-01"), list).map((x) => x.id)).toEqual(["in"]);
  });
});

describe("wider choice", () => {
  it("all bookings of the account and direction within ±45 days, best fit first", async () => {
    
    const list = [b("near", -1180, "2026-10-03"), b("cheap", -500, "2026-10-01"), b("old", -1150, "2026-08-01"), b("in", 1150, "2026-10-01"), b("other", -1150, "2026-10-01", "anna")];
    const got = widerFor(e("cost", 1150, "2026-10-01"), list, [list[0]]).map((x) => x.id);
    expect(got).toEqual(["cheap"]);
  });
});

describe("same payee, much higher amount", () => {
  it("is a candidate when the name or mandate matches", async () => {
    
    const strom = { ...e("cost", 95, "2026-10-15"), name: "Strom", names: ["Stadtwerke Karlsruhe", "Strom"], mandateRef: "MREF-4711" };
    const list = [b("abrechnung", -480, "2026-10-20"), b("fremd", -480, "2026-10-20")];
    list[0].payee = "Stadtwerke Karlsruhe GmbH";
    list[1].payee = "Möbelhaus";
    expect(candidatesFor(strom, list).map((x) => x.id)).toEqual(["abrechnung"]);
    const byMandate = [{ ...b("m", -480, "2026-10-28"), payee: "SWKA", purpose: "Jahresabrechnung MREF-4711" }];
    expect(candidatesFor(strom, byMandate).map((x) => x.id)).toEqual(["m"]);
  });
});
