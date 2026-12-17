// Port of crates/server/tests/paperless.rs: Paperless integration against a fake Paperless
// API, contract extraction and receipt reading against a fake OpenAI Responses API.
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { fakeFetch, jsonOf, newPlan, start } from "./helpers";

const PAPERLESS = "http://paperless.test";
const OPENAI = "http://openai.test";

function fakePaperless() {
  const fake = { uploads: [] as string[] };
  const app = new Hono()
    .get("/api/documents/", (c) => {
      const all = [
        { id: 42, title: "Kreditvertrag Auto", created: "2025-03-01T00:00:00+01:00" },
        { id: 7, title: "Handyvertrag", created: "2024-01-10" },
      ];
      const q = c.req.query("query");
      return c.json({ results: q === undefined ? all : all.filter((d) => d.title.toLowerCase().includes(q.toLowerCase())) });
    })
    .get("/api/documents/:id/", (c) => {
      const id = Number(c.req.param("id"));
      return c.json({
        id,
        title: `Dok ${id}`,
        created: "2026-10-17",
        content: id === 42 ? "Darlehensvertrag. Sondertilgung jährlich 5 % kostenfrei. Zinsbindung bis 15.07.2031." : "kurz",
      });
    })
    .get("/api/documents/:id/thumb/", (c) => c.body(new Uint8Array([1, 2, 3]), 200, { "content-type": "image/webp" }))
    .get("/api/tags/", (c) => c.json({ results: [{ id: 9 }] }))
    .post("/api/documents/post_document/", async (c) => {
      const text = new TextDecoder().decode(await c.req.arrayBuffer());
      fake.uploads.push(text);
      return c.json(text.includes("dup.pdf") ? "task-dup" : "task-ok");
    })
    .get("/api/tasks/", (c) =>
      c.json(
        c.req.query("task_id") === "task-dup"
          ? [{ status: "FAILURE", result: "Not consuming dup.pdf: It is a duplicate of Kreditvertrag Auto (#42)." }]
          : { count: 1, results: [{ status: "success", result_data: { document_id: 77 }, related_document_ids: [77] }] },
      ),
    );
  return { fake, app };
}

/** Fake OpenAI Responses API: records the request body (and authorization) and answers with `text`. */
function fakeOpenai(text: string, output: unknown[] = []) {
  const seen = { body: null as any, authorization: null as string | null };
  const app = new Hono().post("/v1/responses", async (c) => {
    seen.authorization = c.req.header("authorization") ?? null;
    seen.body = await c.req.json();
    return c.json({ output: [...output, { type: "message", content: [{ type: "output_text", text }] }] });
  });
  return { seen, app };
}

describe("paperless", () => {
  it("search, link, preview, upload", { timeout: 15_000 }, async () => {
    const { fake, app: paperless } = fakePaperless();
    const t = start({ paperlessUrl: PAPERLESS, paperlessToken: "t" }, { fetch: fakeFetch({ [PAPERLESS]: paperless }) });
    const anna = await t.login("anna@example.de");
    const eve = await t.login("eve@example.de");
    const plan = await newPlan(anna, "H");

    // Search
    const [, hits] = await anna.get(`/api/plans/${plan}/paperless/search?q=kredit`);
    expect(hits).toEqual([{ id: 42, title: "Kreditvertrag Auto", created: "2025-03-01" }]);
    expect((await eve.get(`/api/plans/${plan}/paperless/search?q=x`))[0], "not a member").toBe(404);

    // Thumbnail only once linked in the plan.
    const thumb = `/api/plans/${plan}/paperless/42/thumb`;
    expect((await anna.req("GET", thumb)).status).toBe(404);
    const op = {
      ops: [{ opId: "o1", kind: "cost", id: "c1", ts: "0000000000100-0000-a", set: {
        name: "Auto", amount: 200, interval: "monthly", startDate: "2026-01-01", owner: "joint",
        "doc.42": { title: "Kreditvertrag Auto" } } }],
    };
    expect((await anna.send("POST", `/api/plans/${plan}/ops`, op))[0]).toBe(200);
    const r = await anna.req("GET", thumb);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/webp");
    expect([...new Uint8Array(await r.arrayBuffer())]).toEqual([1, 2, 3]);
    expect((await eve.req("GET", thumb)).status).toBe(404);
    expect((await anna.req("GET", `/api/plans/${plan}/paperless/7/thumb`)).status).toBe(404);
    // Receipts linked to an expense (Auslagen) are previewable too.
    const expense = {
      ops: [{ opId: "o2", kind: "expense", id: "e1", ts: "0000000000101-0000-a", set: {
        date: "2026-11-02", amount: 42.5, paidBy: "p1", description: "Baumarkt", "doc.7": { title: "Quittung", added: "2026-11-02" } } }],
    };
    const [st, res] = await anna.send("POST", `/api/plans/${plan}/ops`, expense);
    expect(st, JSON.stringify(res)).toBe(200);
    expect((await anna.req("GET", `/api/plans/${plan}/paperless/7/thumb`)).status).toBe(200);

    // Upload → new document; duplicate → existing document.
    const up = async (name: string) =>
      jsonOf(
        anna.req("POST", `/api/plans/${plan}/paperless/upload?filename=${name}&title=Vertrag`, {
          headers: { "content-type": "application/pdf" },
          body: new TextEncoder().encode("%PDF-1.4 test"),
        }),
      );
    expect((await up("vertrag.pdf")).id).toBe(77);
    const sent = fake.uploads[0];
    expect(sent.includes('name="tags"') && sent.includes("\r\n9\r\n") && sent.includes("Vertrag"), sent).toBe(true);
    expect((await up("dup.pdf")).id).toBe(42);
  });

  it("extract contract terms", async () => {
    const { app: paperless } = fakePaperless();
    const { seen, app: openai } = fakeOpenai('{"extraFreePercent":5,"fixedRateUntil":"2031-07-15"}', [{ type: "reasoning" }]);
    const t = start(
      { paperlessUrl: PAPERLESS, paperlessToken: "t", openaiApiKey: "sk-test", openaiBaseUrl: `${OPENAI}/v1` },
      { fetch: fakeFetch({ [PAPERLESS]: paperless, [OPENAI]: openai }) },
    );
    const anna = await t.login("anna@example.de");
    const plan = await newPlan(anna, "H");

    const [st, v] = await anna.send("POST", `/api/plans/${plan}/extract`, { doc: 42, target: "debt" });
    expect(st).toBe(200);
    expect(v.values.extraFreePercent).toBe(5);
    expect(v.model).toBe("gpt-5-nano");
    expect(seen.authorization).toBe("Bearer sk-test");
    expect(seen.body.model).toBe("gpt-5-nano");
    expect(seen.body.store).toBe(false);
    expect(seen.body.text.format.strict).toBe(true);
    expect(seen.body.input).toContain("Zinsbindung bis 15.07.2031");

    // A document without OCR text is not sent.
    seen.body = null;
    const [st2] = await anna.send("POST", `/api/plans/${plan}/extract`, { doc: 7, target: "cost" });
    expect(st2).toBe(400);
    expect(seen.body).toBeNull();
  });

  it("receipt is archived and read in parallel", { timeout: 15_000 }, async () => {
    const { app: paperless } = fakePaperless();
    const { seen, app: openai } = fakeOpenai(
      '{"merchant":"REWE","date":"2026-10-17","total":54.2,"category":"Lebensmittel","description":"Wocheneinkauf"}',
    );
    for (const withAi of [true, false]) {
      const t = start(
        { paperlessUrl: PAPERLESS, paperlessToken: "t", openaiApiKey: withAi ? "sk-test" : "", openaiBaseUrl: `${OPENAI}/v1` },
        { fetch: fakeFetch({ [PAPERLESS]: paperless, [OPENAI]: openai }) },
      );
      const anna = await t.login("anna@example.de");
      const plan = await newPlan(anna, "H");

      const r = await jsonOf(anna.req("POST", `/api/plans/${plan}/receipt?filename=bon.jpg&categories=Lebensmittel,Mobilit%C3%A4t`, {
          headers: { "content-type": "image/jpeg" },
          body: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]),
        }));
      expect(r.doc.id, JSON.stringify(r)).toBe(77);
      if (withAi) {
        expect(r.values.total).toBe(54.2);
        const content = seen.body.input[0].content;
        expect(content[0].text).toContain("Lebensmittel, Mobilität");
        expect(content[1].image_url.startsWith("data:image/jpeg;base64,/9j/")).toBe(true);
        expect(r.warnings).toEqual([]);
      } else {
        expect(r.values).toBeNull();
        expect(r.warnings[0]).toBe("Auslesen ist nicht eingerichtet.");
      }
    }
  });
});
