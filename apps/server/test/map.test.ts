// Port of crates/server/tests/map.rs: tile proxy (signed, cached) and geocoding (cached)
// against fake upstreams.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { afterAll, describe, expect, it } from "vitest";
import { fakeFetch, start } from "./helpers";

const UP = "http://upstream.test";

describe("map", () => {
  const cache = mkdtempSync(join(tmpdir(), "fb-tiles-test-"));
  afterAll(() => rmSync(cache, { recursive: true, force: true }));

  it("tiles and geocoding", { timeout: 15_000 }, async () => {
    let tiles = 0;
    let lookups = 0;
    const errors: string[] = [];
    const upstream = new Hono()
      .get("/tile/:z/:x/:y", (c) => {
        if (!c.req.header("user-agent")?.startsWith("finanzbear/")) errors.push(`user-agent ${c.req.header("user-agent")}`);
        tiles++;
        return c.body(new TextEncoder().encode("PNG"));
      })
      .get("/search", (c) => {
        lookups++;
        if (c.req.query("addressdetails") !== "1") errors.push("addressdetails missing");
        const q = c.req.query("q");
        const plz = c.req.query("postalcode");
        if (q === "Am Forlenspitzen 1, 76473 Iffezheim") return c.json([{ lat: "48.8241", lon: "8.1427", address: { postcode: "76473" } }]);
        // Typo: a street of the same name in Würzburg …
        if (q !== undefined) return c.json([{ lat: "49.79", lon: "9.95", address: { postcode: "97080" } }]);
        // … so the postcode area is used.
        if (plz === "04159") return c.json([{ lat: "51.37", lon: "12.35" }]);
        return c.json([]);
      });

    const t = start({ tileUrl: `${UP}/tile/{z}/{x}/{y}`, tileCacheDir: cache, nominatimUrl: UP }, { fetch: fakeFetch({ [UP]: upstream }) });
    const anna = await t.login("anna@example.de");

    // Tiles: only with a valid key, cached after the first load.
    expect((await t.req("/tiles/5/16/10.png?k=nope")).status).toBe(403);
    const [, key] = await anna.get("/api/map/key");
    const url = `/tiles/5/16/10.png?k=${key.key}`;
    const r = await t.req(url);
    expect(r.headers.get("content-type")).toBe("image/png");
    expect(await r.text()).toBe("PNG");
    await new Promise((res) => setTimeout(res, 200));
    expect(await (await t.req(url)).text()).toBe("PNG");
    expect(tiles, "second request from the cache").toBe(1);
    expect((await t.req(`/tiles/5/99/10.png?k=${key.key}`)).status).toBe(404);

    // Geocoding: looked up once.
    const geo = async (address: string) => (await anna.send("POST", "/api/geocode", { address }))[1];
    expect(await geo("Am Forlenspitzen 1, 76473 Iffezheim")).toEqual({ lat: 48.8241, lng: 8.1427 });
    expect(await geo("Am Forlenspitzen 1, 76473 Iffezheim")).toEqual({ lat: 48.8241, lng: 8.1427 });
    expect(lookups).toBe(1);
    expect(await geo("Georg-Schuhmann-Str. 270, 04159 Leizig"), "not Würzburg").toEqual({ lat: 51.37, lng: 12.35 });
    expect(errors).toEqual([]);
  });
});
