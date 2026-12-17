// Port of crates/server/tests/api.rs: end-to-end API tests (dev login, in-memory DB).
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { createNodeWebSocket } from "@hono/node-ws";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { createApp, createState } from "../src/app";
import { devConfig } from "../src/config";
import { takeMissing } from "../src/history";
import { cost, newPlan, noNetwork, op, session, start, type Session } from "./helpers";

describe("api", () => {
  it("login, session and CSRF", async () => {
    const t = start();
    const [st] = await session(t, "fb_session=nope").get("/api/me");
    expect(st).toBe(401);

    const r = await t.req("/auth/login?email=Anna@Example.de&next=/app");
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/app");
    const setCookie = r.headers.get("set-cookie")!;
    expect(setCookie.includes("HttpOnly") && setCookie.includes("SameSite=Lax"), setCookie).toBe(true);
    const s = session(t, setCookie.split(";")[0]);
    const [st2, me] = await s.get("/api/me");
    expect(st2).toBe(200);
    expect(me.email).toBe("anna@example.de");
    expect(me.name).toBe("Anna");

    // Mutation without the CSRF header is refused.
    const noCsrf = await t.req("/api/plans", { method: "POST", headers: { cookie: s.cookie, "content-type": "application/json" }, body: JSON.stringify({ name: "x" }) });
    expect(noCsrf.status).toBe(403);

    // Open redirect is not possible.
    const evil = await t.req("/auth/login?email=a@b.de&next=//evil.com");
    expect(evil.headers.get("location")).toBe("/");

    // Logout invalidates the session.
    const [st3] = await s.send("POST", "/api/auth/logout", {});
    expect(st3).toBe(200);
    expect((await s.get("/api/me"))[0]).toBe(401);
  });

  it("expired session is rejected", async () => {
    const t = start();
    const s = await t.login("a@example.de");
    t.state.db.run("UPDATE sessions SET expires_at = 1");
    expect((await s.get("/api/me"))[0]).toBe(401);
  });

  it("plans, members and invites", async () => {
    const t = start();
    const anna = await t.login("anna@example.de");
    const plan = await newPlan(anna, "Haushalt");

    // Ben is not a member yet: the plan does not exist for him.
    const ben = await t.login("ben@example.de");
    expect((await ben.get(`/api/plans/${plan}/changes`))[0]).toBe(404);

    // Invite an existing user → direct membership; unknown e-mail → pending invite.
    let [st, m] = await anna.send("POST", `/api/plans/${plan}/invites`, { email: "Ben@example.de" });
    expect(st).toBe(200);
    expect(m.members.length).toBe(2);
    [, m] = await anna.send("POST", `/api/plans/${plan}/invites`, { email: "carla@example.de" });
    expect(m.invites).toEqual(["carla@example.de"]);

    // Members can't invite (owner only), but see the plan.
    [st] = await ben.send("POST", `/api/plans/${plan}/invites`, { email: "x@example.de" });
    expect(st).toBe(403);
    let [, plans] = await ben.get("/api/plans");
    expect(plans[0].name).toBe("Haushalt");
    expect(plans[0].role).toBe("member");

    // Carla's first login accepts the invite.
    const carla = await t.login("carla@example.de");
    [, plans] = await carla.get("/api/plans");
    expect(plans.length).toBe(1);

    // The last owner can't leave; members can.
    const [, me] = await anna.get("/api/me");
    [st] = await anna.send("DELETE", `/api/plans/${plan}/members/${me.id}`, {});
    expect(st).toBe(400);
    const [, meC] = await carla.get("/api/me");
    [st, m] = await carla.send("DELETE", `/api/plans/${plan}/members/${meC.id}`, {});
    expect(st).toBe(200);
    expect(m.members.length).toBe(2);

    // Only the owner can delete the plan.
    expect((await ben.send("DELETE", `/api/plans/${plan}`, {}))[0]).toBe(403);
    expect((await anna.send("DELETE", `/api/plans/${plan}`, {}))[0]).toBe(200);
    expect((await ben.get(`/api/plans/${plan}/changes`))[0]).toBe(404);
  });

  it("last writer wins per field", async () => {
    const t = start();
    const s = await t.login("anna@example.de");
    const plan = await newPlan(s, "H");
    const path = `/api/plans/${plan}/ops`;

    let [, r] = await s.send("POST", path, { ops: [op("o1", "cost", "c1", "0000000000100-0000-a", cost(1000))] });
    expect(r.seq).toBe(1);
    expect(r.entities[0].createdSeq).toBe(1);

    // Newer amount from device A, then an older (offline) amount and a newer note from device B.
    await s.send("POST", path, { ops: [op("o2", "cost", "c1", "0000000000300-0000-a", { amount: 1200 })] });
    [, r] = await s.send("POST", path, { ops: [op("o3", "cost", "c1", "0000000000200-0000-b", { amount: 900, note: "von B" })] });
    const data = r.entities[0].data;
    expect(data.amount, "older amount must not win").toBe(1200);
    expect(data.note, "independent field is applied").toBe("von B");

    // Same op again (retry after reconnect) is a no-op.
    [, r] = await s.send("POST", path, { ops: [op("o3", "cost", "c1", "0000000000200-0000-b", { amount: 900 })] });
    expect(r.entities.length).toBe(0);

    const [, all] = await s.get(`/api/plans/${plan}/changes?since=0`);
    expect(all.seq).toBe(3);
    expect(all.entities[0].data.amount).toBe(1200);
    const [, none] = await s.get(`/api/plans/${plan}/changes?since=3`);
    expect(none.entities.length).toBe(0);
  });

  it("invalid ops are rejected and overrides merge", async () => {
    const t = start();
    const s = await t.login("anna@example.de");
    const plan = await newPlan(s, "H");
    const path = `/api/plans/${plan}/ops`;

    const [, r] = await s.send("POST", path, { ops: [op("bad", "cost", "c1", "1", cost("viel"))] });
    expect(r.rejected[0].opId).toBe("bad");
    let [, all] = await s.get(`/api/plans/${plan}/changes`);
    expect(all.entities.length, "invalid entity is not stored").toBe(0);

    const debt = {
      name: "Sofa", owner: "joint", provider: "Klarna", kind: "installments", purchaseDate: null,
      amount: 300, interestRate: 0, rate: 0, count: 3, interval: "monthly",
      firstDueDate: "2026-02-10", currentBalance: null, note: "",
    };
    await s.send("POST", path, { ops: [op("d1", "debt", "d1", "0000000000001-0000-a", debt)] });
    // Two devices shift different payments concurrently.
    await s.send("POST", path, {
      ops: [
        op("d2", "debt", "d1", "0000000000005-0000-a", { "overrides.2026-02-10": { newDate: "2026-03-01" } }),
        op("d3", "debt", "d1", "0000000000004-0000-b", { "overrides.2026-03-10": { paid: true } }),
      ],
    });
    [, all] = await s.get(`/api/plans/${plan}/changes`);
    const data = all.entities[0].data;
    expect(data["overrides.2026-02-10"].newDate).toBe("2026-03-01");
    expect(data["overrides.2026-03-10"].paid).toBe(true);

    // null clears a field (here: an override).
    await s.send("POST", path, { ops: [op("d4", "debt", "d1", "0000000000009-0000-a", { "overrides.2026-02-10": null })] });
    [, all] = await s.get(`/api/plans/${plan}/changes`);
    expect(all.entities[0].data).not.toHaveProperty("overrides.2026-02-10");
  });

  it("delete wins over late edits but not over a new version", async () => {
    const t = start();
    const s = await t.login("anna@example.de");
    const plan = await newPlan(s, "H");
    const path = `/api/plans/${plan}/ops`;
    await s.send("POST", path, { ops: [op("o1", "cost", "c1", "1", cost(10))] });
    let [, r] = await s.send("POST", path, { ops: [{ opId: "o2", kind: "cost", id: "c1", ts: "2", delete: true }] });
    expect(r.entities[0].deleted).toBe(true);
    // A late edit (e.g. from an offline device) does not resurrect it.
    [, r] = await s.send("POST", path, { ops: [op("o3", "cost", "c1", "9", { amount: 99 })] });
    expect(r.entities.length).toBe(0);
    let [, all] = await s.get(`/api/plans/${plan}/changes`);
    expect(all.entities[0].deleted).toBe(true);
    // A complete version older than the deletion stays ignored …
    [, r] = await s.send("POST", path, { ops: [op("o4", "cost", "c1", "0", cost(5))] });
    expect(r.entities.length).toBe(0);
    // … a complete new version (same id, e.g. a transfer `<month>:<person>`) brings it back.
    [, r] = await s.send("POST", path, { ops: [op("o5", "cost", "c1", "3", cost(42))] });
    expect(r.entities[0].deleted).toBe(false);
    expect(r.entities[0].data.amount).toBe(42);
    [, all] = await s.get(`/api/plans/${plan}/changes`);
    expect(all.entities[0].deleted).toBe(false);
  });

  it("no desktop login anymore, CORS only for configured origins", async () => {
    const t = start();
    expect((await t.req("/auth/desktop?port=53682&state=xyz12345&email=anna@example.de")).status).not.toBe(303);
    const pre = await t.req("/api/plans", { method: "OPTIONS", headers: { origin: "tauri://localhost", "access-control-request-method": "POST" } });
    expect(pre.headers.get("access-control-allow-origin")).toBeNull();
    const evil = await t.req("/api/plans", { method: "OPTIONS", headers: { origin: "https://evil.example", "access-control-request-method": "POST" } });
    expect(evil.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("import kostenplan file", async () => {
    const t = start();
    const s = await t.login("anna@example.de");
    const project = {
      version: 1, year: 2026, referenceMonth: "2026-10",
      persons: [{ id: "p1", name: "Anna" }, { id: "p2", name: "Ben" }],
      costs: [{ id: "c1", name: "Miete", amount: 1200, interval: "monthly", startDate: "2026-01-01", owner: "joint" }],
      incomes: [{ id: "i1", name: "Gehalt", amount: 3000, interval: "monthly", startDate: "2026-01-01", owner: "p1" }],
      debts: [{ id: "d1", name: "Sofa", owner: "joint", provider: "Klarna", kind: "installments", amount: 300,
                count: 3, firstDueDate: "2026-02-10", overrides: { "2026-02-10": { paid: true } } }],
    };
    const [st, plan] = await s.send("POST", "/api/plans/import", { name: "Import", project });
    expect(st, JSON.stringify(plan)).toBe(200);
    expect(plan.seq).toBe(5);
    const [, all] = await s.get(`/api/plans/${plan.id}/changes`);
    expect(all.entities.length).toBe(5);
    const debt = all.entities.find((e: any) => e.kind === "debt");
    expect(debt.data["overrides.2026-02-10"].paid).toBe(true);
  });

  it("serves SPA fallback and API 404", async () => {
    const t = start();
    expect((await t.req("/api/does-not-exist")).status).toBe(404);
    expect(await (await t.req("/healthz")).text()).toBe("ok");
    const r = await t.req("/some/client/route");
    // Rust: script-src 'self' 'wasm-unsafe-eval' (for the WASM core). The web client now uses
    // the TS core (no WASM), so the TS server deliberately drops 'wasm-unsafe-eval'.
    expect(r.headers.get("content-security-policy")).toContain("script-src 'self';");
    expect(r.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect((await t.req("/assets/missing.js")).status).toBe(404);
  });

  it("monthly snapshots", async () => {
    const t = start();
    const s = await t.login("anna@example.de");
    const empty = await newPlan(s, "Leer");
    const plan = await newPlan(s, "H");
    await s.send("POST", `/api/plans/${plan}/ops`, { ops: [op("o1", "cost", "c1", "1", cost(1000))] });
    expect(takeMissing(t.state, "2026-11-01"), "empty plans are skipped").toBe(1);
    expect(takeMissing(t.state, "2026-11-01"), "only once per month").toBe(0);
    const [, hist] = await s.get(`/api/plans/${plan}/history`);
    expect(hist[0].month).toBe("2026-10");
    expect(hist[0].costs).toBe(1000);
    const [, none] = await s.get(`/api/plans/${empty}/history`);
    expect(none.length).toBe(0);
  });

  it("tours are per user", async () => {
    const t = start();
    const anna = await t.login("anna@example.de");
    const ben = await t.login("ben@example.de");
    let [st, v] = await anna.get("/api/me/tours");
    expect(v).toEqual([]);
    [st, v] = await anna.send("POST", "/api/me/tours", { tours: ["welcome", "tab:debts", "welcome"] });
    expect(st).toBe(200);
    expect(v).toEqual(["tab:debts", "welcome"]);
    expect((await ben.get("/api/me/tours"))[1]).toEqual([]);
    [st] = await anna.send("POST", "/api/me/tours", { tours: [""] });
    expect(st).toBe(400);
    await anna.send("DELETE", "/api/me/tours", {});
    expect((await anna.get("/api/me/tours"))[1]).toEqual([]);
  });
});

// ---------- WebSocket (real server on a random port) ----------

describe("websocket", () => {
  const cleanup: (() => void)[] = [];
  afterEach(() => cleanup.splice(0).forEach((f) => f()));

  async function startServer() {
    const state = createState(devConfig(), { fetch: noNetwork });
    const root = new Hono();
    const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({ app: root });
    root.route("/", createApp(state, upgradeWebSocket));
    const server = await new Promise<ReturnType<typeof serve>>((resolve) => {
      const srv = serve({ fetch: root.fetch, hostname: "127.0.0.1", port: 0 }, () => resolve(srv));
    });
    injectWebSocket(server);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    cleanup.push(() => {
      server.close();
      (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.();
    });
    return { base, req: (path: string, init?: RequestInit) => fetch(`${base}${path}`, { redirect: "manual", ...init }) };
  }

  interface Ws {
    ws: WebSocket;
    next: (type: string) => Promise<any>;
  }

  /** Connects with cookie (and origin); resolves once open, rejects if the upgrade is refused. */
  function connect(base: string, s: Session, plan: string, origin?: string): Promise<Ws> {
    const headers: Record<string, string> = { cookie: s.cookie };
    if (origin) headers.origin = origin;
    // Node's WebSocket (undici) takes extra handshake headers as a non-standard option.
    const ws = new WebSocket(`${base.replace("http://", "ws://")}/api/plans/${plan}/ws`, { headers } as unknown as string[]);
    const queue: any[] = [];
    let wake: (() => void) | null = null;
    ws.addEventListener("message", (ev) => {
      if (typeof ev.data === "string") queue.push(JSON.parse(ev.data));
      wake?.();
    });
    cleanup.push(() => ws.close());
    const next = async (type: string) => {
      const deadline = Date.now() + 3000;
      for (;;) {
        const i = queue.findIndex((m) => m.type === type);
        if (i >= 0) return queue.splice(0, i + 1).pop();
        queue.length = 0;
        if (Date.now() > deadline) throw new Error(`ws timeout waiting for ${type}`);
        await new Promise<void>((r) => {
          wake = r;
          setTimeout(r, 100);
        });
      }
    };
    return new Promise((resolve, reject) => {
      ws.addEventListener("open", () => resolve({ ws, next }));
      ws.addEventListener("error", () => reject(new Error("ws refused")));
    });
  }

  it("pushes changes and presence", async () => {
    const { base, req } = await startServer();
    const login = async (email: string) => {
      const r = await req(`/auth/login?email=${email}&next=/`);
      return session({ req: (p, i) => req(p, i) }, r.headers.get("set-cookie")!.split(";")[0]);
    };
    const anna = await login("anna@example.de");
    const ben = await login("ben@example.de");
    const plan = await newPlan(anna, "H");
    await anna.send("POST", `/api/plans/${plan}/invites`, { email: "ben@example.de" });

    await expect(connect(base, ben, plan, "https://evil.example"), "foreign origin refused").rejects.toThrow();

    const wsBen = await connect(base, ben, plan, "http://localhost:8080");
    // Same host as the request is always fine (e.g. 127.0.0.1 instead of PUBLIC_URL).
    await connect(base, ben, plan, base);
    expect((await wsBen.next("hello")).seq).toBe(0);

    const wsAnna = await connect(base, anna, plan);
    await wsAnna.next("hello");
    wsAnna.ws.send(JSON.stringify({ type: "presence", where: "costs" }));
    for (;;) {
      const p = await wsBen.next("presence");
      if (p.users.some((u: any) => u.name === "Anna" && u.where === "costs")) break;
    }

    await anna.send("POST", `/api/plans/${plan}/ops`, { ops: [op("o1", "cost", "c1", "1", cost(50))] });
    const changes = await wsBen.next("changes");
    expect(changes.seq).toBe(1);
    expect(changes.entities[0].data.amount).toBe(50);

    await anna.send("PATCH", `/api/plans/${plan}`, { name: "Haushalt 2" });
    expect((await wsBen.next("plan")).name).toBe("Haushalt 2");
  });
});

describe("mobile login", () => {
  it("hands a one-time code to the app scheme, which the token endpoint exchanges", async () => {
    const t = start();
    const bad = await t.app.request("/auth/mobile?state=x&email=anna@example.de");
    expect(bad.status).toBe(400);
    const r = await t.app.request("/auth/mobile?state=abcdefgh12&email=anna@example.de");
    expect(r.status).toBe(303);
    const loc = r.headers.get("location")!;
    expect(loc).toMatch(/^finanzbear:\/\/auth\?code=[A-Za-z0-9_-]+&state=abcdefgh12$/);
    const code = new URL(loc).searchParams.get("code");
    const tok = await t.app.request("/api/auth/token", { method: "POST", headers: { "content-type": "application/json", "x-finanzbear": "1" }, body: JSON.stringify({ code }) });
    expect(tok.status).toBe(200);
    expect(((await tok.json()) as { token?: string }).token).toBeTruthy();
  });
});

describe("delete account", () => {
  it("deletes own plans, hands shared plans over, removes the user", async () => {
    const t = start();
    const anna = await t.login("anna@example.de");
    const ben = await t.login("ben@example.de");
    const shared = await newPlan(anna, "BearCave");
    const own = await newPlan(anna, "Nur Anna");
    await anna.send("POST", `/api/plans/${shared}/invites`, { email: "ben@example.de" });
    await anna.send("POST", `/api/plans/${own}/invites`, { email: "carla@example.de" });
    await anna.send("POST", "/api/push/apns", { token: "a".repeat(64), env: "sandbox" });

    const [st, r] = await anna.send("DELETE", "/api/me");
    expect(st).toBe(200);
    expect(r).toEqual({ ok: true, deletedPlans: 1, keptPlans: 1 });

    // Anna is gone: her session no longer works, a new login is a new, empty account.
    expect((await anna.get("/api/me"))[0]).toBe(401);
    expect(t.state.db.all("SELECT endpoint FROM push_subscriptions")).toEqual([]);
    expect(t.state.db.get("SELECT 1 AS x FROM plans WHERE id = ?", own)).toBeUndefined();

    // Ben keeps the shared plan and now owns it.
    const [, plans] = await ben.get("/api/plans");
    expect(plans.map((p: { id: string; role: string }) => [p.id, p.role])).toEqual([[shared, "owner"]]);
    const [, members] = await ben.get(`/api/plans/${shared}/members`);
    expect(members.members.map((m: { email: string }) => m.email)).toEqual(["ben@example.de"]);
    expect((await ben.send("POST", `/api/plans/${shared}/invites`, { email: "dora@example.de" }))[0]).toBe(200);

    const again = await t.login("anna@example.de");
    expect((await again.get("/api/plans"))[1]).toEqual([]);
  });
});
