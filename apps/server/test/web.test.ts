import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { webHandler } from "../src/web";

describe("web", () => {
  it("serves static pages from <path>/index.html, other routes get the app", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fb-web-"));
    writeFileSync(join(dir, "index.html"), "APP");
    mkdirSync(join(dir, "datenschutz"));
    writeFileSync(join(dir, "datenschutz", "index.html"), "PRIVACY");
    const app = new Hono().get("*", webHandler(dir));
    expect(await (await app.request("/datenschutz")).text()).toBe("PRIVACY");
    expect(await (await app.request("/datenschutz/")).text()).toBe("PRIVACY");
    expect(await (await app.request("/fixkosten")).text()).toBe("APP");
    expect(await (await app.request("/")).text()).toBe("APP");
    expect((await app.request("/missing.js")).status).toBe(404);
    expect(await (await app.request("/../etc/passwd")).text()).toBe("APP");
  });

  it("fills operator placeholders in static pages, escaped", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fb-web-"));
    writeFileSync(join(dir, "index.html"), "APP {{OPERATOR_NAME}}");
    mkdirSync(join(dir, "datenschutz"));
    writeFileSync(join(dir, "datenschutz", "index.html"), "<p>{{OPERATOR_NAME}} {{CONTACT_EMAIL}} {{UNKNOWN}}</p>");
    const app = new Hono().get("*", webHandler(dir, { OPERATOR_NAME: "A & <B>", CONTACT_EMAIL: "x@example.org" }));
    expect(await (await app.request("/datenschutz")).text()).toBe("<p>A &amp; &lt;B&gt; x@example.org {{UNKNOWN}}</p>");
    expect(await (await app.request("/")).text()).toBe("APP {{OPERATOR_NAME}}");
  });
});
