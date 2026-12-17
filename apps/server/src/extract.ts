// Contract terms from a Paperless document: OCR text → OpenAI (structured output) →
// suggestions the user reviews before anything is saved.
import type { Hono } from "hono";
import { z } from "zod";
import { authUser } from "./auth";
import { badRequest } from "./error";
import { body, route } from "./http";
import { field, structured } from "./openai";
import { content } from "./paperless";
import { requireMember } from "./plans";
import type { State } from "./state";

/** Contract texts are short; this keeps cost and latency bounded. */
const MAX_CHARS = 60_000;

/** JSON schema of the answer (strict: every field present, null when not in the text). */
export function schema() {
  const props: Record<string, unknown> = {
    name: field("string", "Kurze Bezeichnung, z. B. 'Autokredit', 'Handyvertrag'"),
    provider: field("string", "Vertragspartner/Bank/Anbieter"),
    contractNumber: field("string", "Vertrags-, Kunden- oder Darlehensnummer"),
    startDate: field("string", "Vertragsbeginn YYYY-MM-DD"),
    endDate: field("string", "Vereinbartes Vertragsende/letzte Rate YYYY-MM-DD"),
    minTermMonths: field("integer", "Mindestlaufzeit in Monaten"),
    noticeValue: field("integer", "Kündigungsfrist (Zahl)"),
    noticeUnit: { type: ["string", "null"], enum: ["days", "weeks", "months", null], description: "Einheit der Kündigungsfrist" },
    renewalMonths: field("integer", "Automatische Verlängerung um x Monate, wenn nicht gekündigt"),
    amount: field("number", "Kredite: Nettodarlehensbetrag/Kaufpreis in EUR. Sonst: regelmäßiger Betrag"),
    rate: field("number", "Regelmäßige Rate/Beitrag in EUR"),
    interval: { type: ["string", "null"], enum: ["weekly", "biweekly", "monthly", "bimonthly", "quarterly", "halfyearly", "yearly", null], description: "Zahlungsrhythmus" },
    count: field("integer", "Anzahl der Raten"),
    firstDueDate: field("string", "Erste Rate/Fälligkeit YYYY-MM-DD"),
    interestRate: field("number", "Gebundener Sollzins in % p.a."),
    effectiveRate: field("number", "Effektiver Jahreszins in %"),
    fixedRateUntil: field("string", "Ende der Zinsbindung YYYY-MM-DD"),
    extraFreePercent: field("number", "Kostenlose Sondertilgung pro Jahr in % des Darlehensbetrags"),
    extraFreeAmount: field("number", "Kostenlose Sondertilgung pro Jahr in EUR"),
    extraConditions: field("string", "Bedingungen/Kosten für Sondertilgungen darüber hinaus"),
    prepaymentPenalty: field("string", "Vorfälligkeitsentschädigung (Regel kurz)"),
    fees: field("string", "Laufende oder einmalige Gebühren, kurz"),
    creditorId: field("string", "SEPA-Gläubiger-ID"),
    mandateRef: field("string", "SEPA-Mandatsreferenz"),
    iban: field("string", "IBAN des Zahlungsempfängers (nicht die eigene)"),
    payee: field("string", "Name, unter dem die Abbuchung auf dem Kontoauszug erscheint"),
    summary: field("string", "2–4 Sätze: das Wichtigste für den Haushalt (Kosten, Fristen, Besonderheiten)"),
  };
  return { type: "object", properties: props, required: Object.keys(props).sort(), additionalProperties: false };
}

const INSTRUCTIONS =
  "Du liest deutsche Verträge (Kredite, Ratenkäufe, Versicherungen, Mobilfunk, Strom, Sparverträge, " +
  "Arbeitsverträge) aus. Antworte nur mit Werten, die wörtlich im Text stehen oder sich eindeutig daraus berechnen lassen; " +
  "sonst null – nie raten, nie Platzhalter wie 'unbekannt' (z. B. Effektivzins nur, wenn er genannt ist). " +
  "Datumsangaben als YYYY-MM-DD, Beträge als Zahl in EUR ohne Tausenderpunkte, Prozent als Zahl (5 für 5 %). " +
  "Die IBAN/Gläubiger-ID muss die des Vertragspartners sein, nicht die des Kunden. " +
  "Vertragsende ist nicht das Ende der Zinsbindung: bei Krediten das Datum der letzten Rate, sonst das Ende der Laufzeit.";

const ExtractRequest = z.object({ doc: z.number().int(), target: z.string() });

export function registerExtract(api: Hono, s: State) {
  route(api, "post", "/plans/:id/extract", { summary: "Vertragsdaten aus einem Paperless-Dokument vorschlagen", body: ExtractRequest }, async (c) => {
    const a = authUser(s, c);
    requireMember(s, c.req.param("id")!, a.user.id);
    const req = await body(c, ExtractRequest);
    if (!s.config.openaiApiKey) throw badRequest("Auslesen ist nicht eingerichtet (OPENAI_API_KEY fehlt).");
    const doc = await content(s, req.doc);
    const text = Array.from(doc.text).slice(0, MAX_CHARS).join("");
    if (Buffer.byteLength(text.trim()) < 40) throw badRequest("Paperless hat (noch) keinen Text zu diesem Dokument erkannt.");
    const what =
      req.target === "debt"
        ? "einen Kredit oder Ratenkauf"
        : req.target === "income"
          ? "ein Einkommen (z. B. Arbeitsvertrag, Rente)"
          : req.target === "saving"
            ? "ein Sparkonto/einen Sparvertrag"
            : "laufende Kosten (z. B. Versicherung, Mobilfunk, Strom, Abo)";
    const values = await structured(s, INSTRUCTIONS, `Der Eintrag im Haushaltsplan ist ${what}.\nDokument: ${doc.title}\n\n${text}`, "vertrag", schema());
    return c.json({ doc: req.doc, title: doc.title, model: s.config.openaiModel, values });
  });
}
