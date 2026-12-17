// Port of crates/server/tests/public.rs: read-only tokens for Home Assistant (bearer) and
// the calendar feed (URL).
import { addDays } from "@finanzbear/core";
import { describe, expect, it } from "vitest";
import { localToday } from "../src/time";
import { jsonOf, newPlan, start } from "./helpers";

describe("public", () => {
  it("HA and calendar tokens", async () => {
    const t = start();
    const anna = await t.login("anna@example.de");
    const plan = await newPlan(anna, "H");
    const [today] = localToday(t.state.config.timezone);
    const due = addDays(today, 3);
    const ops = {
      ops: [
        { opId: "p", kind: "person", id: "a", ts: "0000000000100-0000-a", set: { name: "Anna" } },
        { opId: "i", kind: "income", id: "lohn", ts: "0000000000100-0001-a", set: { name: "Lohn", amount: 3000.0, interval: "monthly", startDate: "2026-01-01", owner: "a", category: "", note: "" } },
        { opId: "c", kind: "cost", id: "miete", ts: "0000000000100-0002-a", set: { name: "Miete", amount: 1000.0, interval: "monthly", startDate: due, owner: "joint", category: "Wohnen", note: "" } },
      ],
    };
    expect((await anna.send("POST", `/api/plans/${plan}/ops`, ops))[0]).toBe(200);

    // Home Assistant
    const [, tok] = await anna.send("POST", `/api/plans/${plan}/tokens`, { kind: "ha" });
    const token: string = tok.token;
    const ha = (bearer: string) => t.req("/api/public/ha", { headers: { authorization: `Bearer ${bearer}` } });
    const r = await ha(token);
    expect(r.ok).toBe(true);
    const v = await jsonOf(r);
    expect(v.plan).toBe("H");
    expect(v.rest).toBe(2000);
    expect(v.nextPayment.name).toBe("Miete");
    expect((await ha("falsch")).status).toBe(401);

    // Calendar
    const [, c] = await anna.send("POST", `/api/plans/${plan}/tokens`, { kind: "ical" });
    const ical: string = c.token;
    const body = await (await t.req(`/api/public/calendar/${ical}.ics`)).text();
    expect(body.startsWith("BEGIN:VCALENDAR") && body.includes("SUMMARY:Miete −1.000\\,00 €"), body).toBe(true);
    // A new calendar link replaces the old one.
    const [, c2] = await anna.send("POST", `/api/plans/${plan}/tokens`, { kind: "ical" });
    expect((await t.req(`/api/public/calendar/${ical}`)).status).toBe(401);
    expect((await t.req(`/api/public/calendar/${c2.token}`)).ok).toBe(true);

    // List and revoke
    const [, list] = await anna.get(`/api/plans/${plan}/tokens`);
    expect(list.length).toBe(2);
    const haId = list.find((x: any) => x.kind === "ha").id;
    expect((await anna.send("DELETE", `/api/plans/${plan}/tokens/${haId}`, {}))[0]).toBe(200);
    expect((await ha(token)).status).toBe(401);
  });
});
