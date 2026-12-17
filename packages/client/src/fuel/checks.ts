// "Prüfen" on the fuel page (and the to-do list on the start page): fill-ups without
// amount or receipt, a monthly debit that is missing or differs, a card near its limit.
import type { FuelUp, Project, Summary } from "../types";
import { addDays, fmtDate, money, MONTHS_LONG, todayIso } from "../util";

export interface FuelCheck {
  key: string;
  tone: "warn" | "neg" | "accent";
  title: string;
  sub: string;
  /** Fill-ups concerned (opened from the list). */
  fuelUps: FuelUp[];
}

const monthName = (ym: string) => MONTHS_LONG[Number(ym.slice(5, 7)) - 1];

export function fuelChecks(project: Project, summary: Summary | null, receipts: boolean, today = todayIso()): FuelCheck[] {
  const out: FuelCheck[] = [];
  const since = addDays(today, -62);
  const recent = project.fuelUps.filter((f) => f.date >= since).sort((a, b) => b.date.localeCompare(a.date));

  const noAmount = recent.filter((f) => !f.amount);
  if (noAmount.length > 0)
    out.push({
      key: "fuel:amount",
      tone: "warn",
      title: `${noAmount.length} ${noAmount.length === 1 ? "Tankvorgang" : "Tankvorgänge"} ohne Betrag`,
      sub: noAmount
        .slice(0, 3)
        .map((f) => `${fmtDate(f.date).slice(0, 6)} ${f.station.name || ""}`.trim())
        .join(" · "),
      fuelUps: noAmount,
    });

  if (receipts) {
    const noDoc = recent.filter((f) => Object.keys(f.documents ?? {}).length === 0);
    if (noDoc.length > 0)
      out.push({
        key: "fuel:receipt",
        tone: "accent",
        title: `${noDoc.length} ${noDoc.length === 1 ? "Beleg fehlt" : "Belege fehlen"}`,
        sub: "Lieferschein fotografieren oder aus Paperless anhängen",
        fuelUps: noDoc,
      });
  }

  for (const c of summary?.fuelCards ?? []) {
    if (c.ratio !== null && c.ratio >= 0.85)
      out.push({
        key: `fuel:limit:${c.id}`,
        tone: c.ratio > 1 ? "neg" : "warn",
        title: c.ratio > 1 ? `${c.name}: Limit überschritten` : `${c.name}: ${Math.round(c.ratio * 100)} % vom Limit`,
        sub: c.remaining !== null && c.remaining >= 0 ? `noch ${money(c.remaining)} frei bis Monatsende` : `${money(-(c.remaining ?? 0))} über dem Limit`,
        fuelUps: [],
      });

    // Monthly debit of the previous month: found in the bank and the right amount?
    const prev = c.previous;
    const card = project.fuelCards.find((x) => x.id === c.id);
    const bank = project.bookings.some((b) => b.source !== "manual");
    if (!card || !bank || prev.spent <= 0 || addDays(prev.debitDate, 3) > today) continue;
    const key = `cost:fuel:${c.id}:${prev.month}:${prev.debitDate}`;
    const match = project.matches.find((m) => m.id === key);
    const booked = match ? -match.amount : project.bookings.find((b) => b.matched === key)?.amount;
    if (booked === undefined) {
      out.push({
        key: `fuel:debit:${c.id}:${prev.month}`,
        tone: "warn",
        title: `Abbuchung ${monthName(prev.month)} nicht gefunden`,
        sub: `${c.name}: ${money(prev.spent)} am ${fmtDate(prev.debitDate)} erwartet`,
        fuelUps: [],
      });
    } else {
      const amount = Math.abs(booked);
      if (Math.abs(amount - prev.spent) >= 0.01)
        out.push({
          key: `fuel:debit:${c.id}:${prev.month}`,
          tone: "neg",
          title: `Abbuchung ${monthName(prev.month)} weicht ab`,
          sub: `${c.name}: ${money(amount)} abgebucht, Tankvorgänge ergeben ${money(prev.spent)}`,
          fuelUps: [],
        });
    }
  }
  return out;
}
