// Receipt photo/PDF: archive it in Paperless and read amount, date and merchant with
// OpenAI – both at the same time, so nobody waits for the OCR.
import type { Hono } from "hono";
import { z } from "zod";
import { authUser } from "./auth";
import { badRequest, errorText } from "./error";
import { query, route } from "./http";
import { reqLang } from "./i18n";
import { msg } from "./messages";
import { field, structured } from "./openai";
import { limitedBody, uploadDoc, type DocInfo } from "./paperless";
import { requireMember } from "./plans";
import type { State } from "./state";

export const schema = () => ({
  type: "object",
  properties: {
    merchant: field("string", "Händler/Geschäft, kurz (z. B. 'REWE', 'Aral', 'Amazon')"),
    date: field("string", "Kauf-/Rechnungsdatum YYYY-MM-DD"),
    total: field("number", "Gezahlter Gesamtbetrag in EUR (Endsumme inkl. MwSt.)"),
    category: field("string", "Passende Kategorie, möglichst aus der vorgegebenen Liste"),
    description: field("string", "Sehr kurz, wofür (z. B. 'Wocheneinkauf', 'Tanken', 'Drogerie')"),
  },
  required: ["merchant", "date", "total", "category", "description"],
  additionalProperties: false,
});

export const fuelSchema = () => ({
  type: "object",
  properties: {
    station: field("string", "Name der Tankstelle"),
    address: field("string", "Adresse der Tankstelle (Straße, PLZ Ort)"),
    date: field("string", "Datum YYYY-MM-DD"),
    time: field("string", "Uhrzeit HH:MM"),
    liters: field("number", "Getankte Menge in Litern"),
    product: field("string", "Kraftstoff, z. B. 'Super E10', 'Super E5', 'Diesel'"),
    amount: field("number", "Betrag in EUR, nur falls auf dem Beleg angegeben"),
    odometer: field("number", "Kilometerstand in km, nur falls auf dem Beleg angegeben (z. B. bei Tankkarten oft abgefragt)"),
  },
  required: ["station", "address", "date", "time", "liters", "product", "amount", "odometer"],
  additionalProperties: false,
});

const FUEL_INSTRUCTIONS =
  "Du liest Lieferscheine und Belege von Tankkarten (z. B. Hoyer Card) aus. Gib nur Werte an, " +
  "die auf dem Beleg stehen; sonst null, nie raten. Liter als Zahl (z. B. 42.31). Ein Betrag steht auf Lieferscheinen oft nicht – dann null.";

const INSTRUCTIONS =
  "Du liest Kassenbons und Rechnungen (deutsch) aus. Gib nur Werte an, die auf dem Beleg stehen " +
  "oder sich eindeutig ergeben; sonst null, nie raten. total ist die tatsächlich gezahlte Endsumme in EUR (nach Rabatten, inkl. MwSt.), " +
  "als Zahl ohne Tausenderpunkte. Datum als YYYY-MM-DD.";

const Q = z.object({ filename: z.string().default(""), categories: z.string().default(""), kind: z.string().default("") });

const timeout = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<"timeout">((r) => setTimeout(() => r("timeout"), ms))]);

export function registerReceipt(api: Hono, s: State) {
  route(api, "post", "/plans/:id/receipt", { summary: "Beleg archivieren und auslesen (Body: Bild/PDF)", query: Q }, async (c) => {
    const a = authUser(s, c);
    requireMember(s, c.req.param("id")!, a.user.id);
    const q = query(c, Q);
    const bytes = await limitedBody(c, 20 * 1024 * 1024);
    if (!bytes.length) throw badRequest("err.emptyFile");
    const mime = c.req.header("content-type") ?? "image/jpeg";
    if (!(mime.startsWith("image/") || mime === "application/pdf")) throw badRequest("err.photoOrPdf");
    const filename = q.filename.trim() ? q.filename : `beleg.${mime === "application/pdf" ? "pdf" : "jpg"}`;
    const paperlessOn = !!s.config.paperlessUrl && !!s.config.paperlessToken;
    const aiOn = !!s.config.openaiApiKey;
    const lang = reqLang(s, c, a.user.id);

    const archive = async (): Promise<DocInfo> => {
      if (!paperlessOn) throw msg(lang, "err.paperlessOff");
      let r: DocInfo | "timeout";
      try {
        r = await timeout(uploadDoc(s, bytes, mime, filename, ""), 80_000);
      } catch (e) {
        throw msg(lang, "err.archiveFailed", { error: errorText(e, lang) });
      }
      if (r === "timeout") throw msg(lang, "err.paperlessBusyReceipt");
      return r;
    };
    const read = async (): Promise<unknown> => {
      if (!aiOn) throw msg(lang, "err.aiOff");
      const data = Buffer.from(bytes).toString("base64");
      const file =
        mime === "application/pdf"
          ? { type: "input_file", filename, file_data: `data:application/pdf;base64,${data}` }
          : { type: "input_image", image_url: `data:${mime};base64,${data}` };
      try {
        if (q.kind === "fuel")
          return await structured(s, FUEL_INSTRUCTIONS, [{ role: "user", content: [{ type: "input_text", text: "Lies diesen Tank-Lieferschein aus." }, file] }], "tanken", fuelSchema());
        const cats = q.categories
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean)
          .slice(0, 40)
          .join(", ");
        const text = `Lies diesen Beleg aus. Vorhandene Kategorien im Haushaltsplan: ${cats || "keine"}.`;
        return await structured(s, INSTRUCTIONS, [{ role: "user", content: [{ type: "input_text", text }, file] }], "beleg", schema());
      } catch (e) {
        throw errorText(e, lang);
      }
    };
    const [archived, values] = await Promise.allSettled([archive(), read()]);
    const warnings: string[] = [];
    const doc = archived.status === "fulfilled" ? archived.value : (warnings.push(String(archived.reason)), null);
    const vals = values.status === "fulfilled" ? values.value : (warnings.push(String(values.reason)), null);
    return c.json({ values: vals, doc, warnings });
  });
}
