// The user's language: stored with PATCH /api/me, used for answers and push; Accept-Language otherwise.
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { reqLang, userLang } from "../src/i18n";
import { jsonOf, start } from "./helpers";

describe("user language", () => {
  it("is stored per user and old clients keep working", async () => {
    const t = start();
    const anna = await t.login("anna@example.de");
    const send = (method: string, body?: unknown) =>
      jsonOf(anna.req(method, "/api/me", body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
    expect((await send("GET")).lang).toBeNull();
    expect((await send("PATCH", { name: "Anna B." })).name).toBe("Anna B.");
    const me = await send("PATCH", { lang: "en" });
    expect(me).toMatchObject({ name: "Anna B.", lang: "en" });
    expect((await send("GET")).lang).toBe("en");
    const id = me.id as string;
    expect(userLang(t.state, id)).toBe("en");
    expect((await send("PATCH", { lang: null })).lang).toBeNull();
    expect(userLang(t.state, id)).toBe("de");
    const bad = await anna.req("PATCH", "/api/me", { body: JSON.stringify({ lang: "fr" }), headers: { "content-type": "application/json" } });
    expect(bad.status).toBe(400);
  });

  it("answers follow the stored language, else Accept-Language", async () => {
    const t = start();
    const anna = await t.login("anna@example.de");
    const id = (await jsonOf(anna.req("GET", "/api/me"))).id as string;
    const probe = new Hono().get("/", (c) => c.text(`${reqLang(t.state, c, c.req.query("u") || null)}`));
    const ask = async (h: string, u = "") => (await probe.request(`/?u=${u}`, { headers: { "accept-language": h } })).text();
    expect(await ask("en-US,en;q=0.9")).toBe("en");
    expect(await ask("de-DE")).toBe("de");
    expect(await ask("en-US", id)).toBe("en");
    t.state.db.run("UPDATE users SET lang = 'de' WHERE id = ?", id);
    expect(await ask("en-US", id)).toBe("de");
  });
});
