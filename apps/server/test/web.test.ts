import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { RETIRE_SW, webHandler } from "../src/web";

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

  it("retires the PWA service worker on hosts other than the public one", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fb-web-"));
    writeFileSync(join(dir, "index.html"), "APP");
    writeFileSync(join(dir, "sw.js"), "REAL SW");
    const app = new Hono().get("*", webHandler(dir, {}, "https://app.finanzbear.de"));
    const own = await app.request("https://app.finanzbear.de/sw.js", { headers: { host: "app.finanzbear.de" } });
    expect(await own.text()).toBe("REAL SW");
    const old = await app.request("https://finanzbear.de/sw.js", { headers: { host: "finanzbear.de" } });
    expect(old.headers.get("content-type")).toBe("text/javascript");
    expect(await old.text()).toBe(RETIRE_SW);
  });
});
