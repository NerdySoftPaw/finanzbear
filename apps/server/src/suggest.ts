// "Taler, ordne zu": suggestions which bank bookings belong to which planned payments,
// categories and tax relevance. Only on request; nothing is stored here – the client
// shows the suggestions and the user confirms them.
import { fixed } from "@finanzbear/core";
import type { Hono } from "hono";
import { z } from "zod";
import { authUser } from "./auth";
import { badRequest } from "./error";
import { body, route } from "./http";
import { structured } from "./openai";
import { requireMember } from "./plans";
import type { State } from "./state";

const MAX_BOOKINGS = 250;
const MAX_PAYMENTS = 200;

const BookingIn = z.object({ id: z.string(), date: z.string(), amount: z.number(), payee: z.string().default(""), purpose: z.string().default("") });
const PaymentIn = z.object({
  /** `<kind>:<entity>:<due>` */
  id: z.string(),
  name: z.string(),
  /** "cost" | "income" | "debt" */
  kind: z.string(),
  date: z.string(),
  amount: z.number(),
  payee: z.string().default(""),
  /** Mandate reference / creditor id from the contract. */
  reference: z.string().default(""),
  /** Plausible bookings (ids) pre-selected by the client; empty = any. */
  candidates: z.array(z.string()).default([]),
});
const SuggestRequest = z.object({ bookings: z.array(BookingIn), payments: z.array(PaymentIn) });
type SuggestReq = z.infer<typeof SuggestRequest>;
const CategorizeRequest = z.object({ bookings: z.array(BookingIn), categories: z.array(z.string()) });
const TaxRequest = z.object({ bookings: z.array(BookingIn) });

const INSTRUCTIONS =
  "Zu jeder geplanten Zahlung stehen ihre Kandidaten-Buchungen (gleiches Konto, ähnlicher Betrag " +
  "und Datum oder derselbe Empfänger bzw. Lastschrift-Gläubiger). Wähle pro geplanter Zahlung höchstens eine ihrer " +
  "Kandidaten-Buchungen. Stimmen Empfänger, Mandatsreferenz oder Gläubiger-ID eindeutig überein, darf der Betrag auch deutlich " +
  "abweichen (Jahresabrechnung, Nachzahlung, Erhöhung) – das ist dann trotzdem ein Treffer. " +
  "Du ordnest Kontobewegungen eines Haushalts den geplanten Zahlungen aus seinem Finanzplan zu. " +
  "Ordne zu, wenn Empfänger/Verwendungszweck und Betrag plausibel zusammenpassen (z. B. PayPal- oder Klarna-Rate zu einer " +
  "Ratenzahlung, Händlername im Verwendungszweck, Abkürzungen wie „SWKA“ für Stadtwerke Karlsruhe, leicht abweichender Betrag " +
  "bei Strom oder Versicherung, Datum einige Tage verschoben). Vorzeichen: negative Buchungen sind Ausgaben (Kosten, Raten), " +
  "positive Einnahmen. Jede Buchung und jede geplante Zahlung höchstens einmal. Schlage auch wahrscheinliche Treffer vor " +
  "(sure=false); lass nur Zuordnungen weg, bei denen Empfänger und Betrag beide nicht passen oder die Art (Einnahme/Ausgabe) " +
  "falsch ist. reason: kurz auf Deutsch (max. 12 Wörter), was zusammenpasst – bei abweichendem Betrag auch das. sure: true nur, " +
  "wenn Name bzw. Mandat eindeutig passen.";

const schema = () => ({
  type: "object",
  additionalProperties: false,
  required: ["matches"],
  properties: {
    matches: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["booking", "payment", "reason", "sure"],
        properties: {
          booking: { type: "string", description: "B-Nummer der Buchung" },
          payment: { type: "string", description: "P-Nummer der geplanten Zahlung" },
          reason: { type: "string" },
          sure: { type: "boolean" },
        },
      },
    },
  },
});

export const clip = (s: string, n: number) =>
  Array.from(s.split(/\s+/u).filter(Boolean).join(" "))
    .slice(0, n)
    .join("");

/** Compact listing with short ids (B1…, P1…) – fewer tokens, no internal ids to OpenAI. */
export function prompt(req: SuggestReq): string {
  let out = "Buchungen:\n";
  req.bookings.forEach((b, i) => (out += `B${i + 1} | ${clip(b.date, 10)} | ${fixed(b.amount, 2)} € | ${clip(b.payee, 60)} | ${clip(b.purpose, 140)}\n`));
  out += "\nGeplante Zahlungen:\n";
  req.payments.forEach((p, i) => {
    const kind = p.kind === "income" ? "Einnahme" : p.kind === "debt" ? "Rate" : "Kosten";
    const candidates = p.candidates
      .map((c) => req.bookings.findIndex((b) => b.id === c))
      .filter((j) => j >= 0)
      .map((j) => `B${j + 1}`);
    out +=
      `P${i + 1} | ${clip(p.date, 10)} | ${fixed(p.amount, 2)} € | ${kind} | ${clip(p.name, 60)}` +
      (p.payee ? ` (${clip(p.payee, 40)})` : "") +
      (p.reference ? ` | Mandat/Gläubiger: ${clip(p.reference, 60)}` : "") +
      (candidates.length ? ` | Kandidaten: ${candidates.join(", ")}` : "") +
      "\n";
  });
  return out;
}

/** "B12" → 12 (≥ 1), like `strip_prefix(...).parse::<usize>()`. */
const num = (s: unknown, prefix: string): number | null => {
  if (typeof s !== "string") return null;
  const t = s.trim();
  if (!t.startsWith(prefix)) return null;
  const n = t.slice(prefix.length);
  return /^\+?\d+$/.test(n) && Number(n) >= 1 ? Number(n) : null;
};

/** Maps the model's B/P numbers back to ids; drops unknown numbers and double use. */
export function resolve(req: SuggestReq, answer: unknown) {
  const usedB = new Set<number>();
  const usedP = new Set<number>();
  const out: { booking: string; payment: string; reason: string; sure: boolean }[] = [];
  const matches = (answer as { matches?: unknown })?.matches;
  for (const m of (Array.isArray(matches) ? matches : []) as Record<string, unknown>[]) {
    const b = num(m?.booking ?? "", "B");
    const p = num(m?.payment ?? "", "P");
    if (b == null || p == null) continue;
    const booking = req.bookings[b - 1];
    const payment = req.payments[p - 1];
    if (!booking || !payment) continue;
    // Direction must fit: income ↔ incoming.
    const allowed = !payment.candidates.length || payment.candidates.includes(booking.id);
    if (!allowed || (payment.kind === "income") !== booking.amount > 0 || usedB.has(b) || usedP.has(p)) continue;
    usedB.add(b);
    usedP.add(p);
    out.push({ booking: booking.id, payment: payment.id, reason: clip(typeof m.reason === "string" ? m.reason : "", 120), sure: m.sure === true });
  }
  return out;
}

const CATEGORY_INSTRUCTIONS =
  "Ordne jede Ausgabe eines Haushalts genau einer Kategorie aus der Liste zu, anhand von " +
  "Empfänger und Verwendungszweck (z. B. REWE/Lidl → Lebensmittel, Aral/Shell → Mobilität, Amazon → Sonstiges, falls nichts " +
  "besser passt). Nutze nur Kategorien aus der Liste.";

/** Tax categories for the German income tax return; "" = not relevant. */
export const TAX_CATEGORIES = ["Handwerker", "Haushaltsnahe Dienstleistung", "Spende", "Versicherung", "Arbeitsmittel", "Fortbildung", "Kinderbetreuung", "Gesundheit"];
const NOT_RELEVANT = "nicht relevant";

const TAX_INSTRUCTIONS =
  "Prüfe Ausgaben eines Haushalts in Deutschland darauf, ob sie für die Einkommensteuererklärung " +
  "relevant sein können: Handwerkerleistungen (Reparatur, Wartung, Schornsteinfeger), haushaltsnahe Dienstleistungen (Reinigung, " +
  "Gartenpflege, Hausmeister), Spenden an gemeinnützige Organisationen, Versicherungen (Haftpflicht, Berufsunfähigkeit, Kranken-, " +
  "Unfall-, Rentenversicherung; nicht Kfz-Kasko oder Hausrat), Arbeitsmittel (Computer, Fachliteratur, Arbeitskleidung), " +
  "Fortbildung, Kinderbetreuung, Gesundheit (Arzt, Apotheke, Brille). Alltägliches (Lebensmittel, Tanken, Streaming, Kleidung, " +
  "Miete) ist „nicht relevant“. Im Zweifel „nicht relevant“.";

const itemsSchema = (field: string, options: string[]) => ({
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["booking", field],
        properties: { booking: { type: "string", description: "B-Nummer" }, [field]: { type: "string", enum: options } },
      },
    },
  },
});

const listing = (bookings: z.infer<typeof BookingIn>[]) => bookings.map((b, i) => `B${i + 1} | ${fixed(b.amount, 2)} € | ${clip(b.payee, 60)} | ${clip(b.purpose, 140)}\n`).join("");
const items = (answer: unknown) => {
  const it = (answer as { items?: unknown })?.items;
  return (Array.isArray(it) ? it : []) as Record<string, unknown>[];
};

export function registerSuggest(api: Hono, s: State) {
  route(api, "post", "/plans/:id/bank/suggest", { summary: "Buchungen geplanten Zahlungen zuordnen (Vorschläge)", body: SuggestRequest }, async (c) => {
    const a = authUser(s, c);
    requireMember(s, c.req.param("id")!, a.user.id);
    const req = await body(c, SuggestRequest);
    if (!req.bookings.length || !req.payments.length) return c.json([]);
    if (req.bookings.length > MAX_BOOKINGS || req.payments.length > MAX_PAYMENTS) throw badRequest(`höchstens ${MAX_BOOKINGS} Buchungen auf einmal`);
    const answer = await structured(s, INSTRUCTIONS, prompt(req), "zuordnung", schema(), "medium");
    const out = resolve(req, answer);
    const raw = (answer as { matches?: unknown[] })?.matches;
    console.info(`Taler ordnet zu: ${req.bookings.length} Buchungen, ${req.payments.length} geplante Zahlungen → ${out.length} Vorschläge (${Array.isArray(raw) ? raw.length : 0} roh)`);
    return c.json(out);
  });

  route(api, "post", "/plans/:id/bank/categorize", { summary: "Kategorien für Ausgaben vorschlagen", body: CategorizeRequest }, async (c) => {
    const a = authUser(s, c);
    requireMember(s, c.req.param("id")!, a.user.id);
    const req = await body(c, CategorizeRequest);
    if (!req.bookings.length) return c.json([]);
    if (req.bookings.length > MAX_BOOKINGS) throw badRequest(`höchstens ${MAX_BOOKINGS} Buchungen auf einmal`);
    const categories = req.categories
      .map((x) => clip(x, 40))
      .filter(Boolean)
      .slice(0, 60);
    if (!categories.includes("Sonstiges")) categories.push("Sonstiges");
    const input = `Kategorien: ${categories.join(", ")}\n\nAusgaben:\n${listing(req.bookings)}`;
    const answer = await structured(s, CATEGORY_INSTRUCTIONS, input, "kategorien", itemsSchema("category", categories), "low");
    const out: { booking: string; category: string }[] = [];
    for (const m of items(answer)) {
      const n = num(m?.booking, "B");
      const category = m?.category;
      if (n == null || typeof category !== "string" || !categories.includes(category)) continue;
      const b = req.bookings[n - 1];
      if (b) out.push({ booking: b.id, category });
    }
    console.info(`Taler Kategorien: ${req.bookings.length} Buchungen → ${out.length} zugeordnet`);
    return c.json(out);
  });

  route(api, "post", "/plans/:id/bank/tax", { summary: "Steuerlich relevante Ausgaben erkennen", body: TaxRequest }, async (c) => {
    const a = authUser(s, c);
    requireMember(s, c.req.param("id")!, a.user.id);
    const req = await body(c, TaxRequest);
    if (!req.bookings.length) return c.json([]);
    if (req.bookings.length > MAX_BOOKINGS) throw badRequest(`höchstens ${MAX_BOOKINGS} Buchungen auf einmal`);
    const answer = await structured(s, TAX_INSTRUCTIONS, `Ausgaben:\n${listing(req.bookings)}`, "steuer", itemsSchema("tax", [...TAX_CATEGORIES, NOT_RELEVANT]), "low");
    // Every booking gets an answer; missing ones count as checked and not relevant.
    const byIndex = new Map<number, string>();
    for (const m of items(answer)) {
      const n = num(m?.booking, "B");
      if (n != null && typeof m.tax === "string" && TAX_CATEGORIES.includes(m.tax)) byIndex.set(n, m.tax);
    }
    const out = req.bookings.map((b, i) => ({ booking: b.id, tax: byIndex.get(i + 1) ?? "" }));
    console.info(`Taler Steuer: ${out.length} Buchungen → ${out.filter((o) => o.tax).length} relevant`);
    return c.json(out);
  });
}
