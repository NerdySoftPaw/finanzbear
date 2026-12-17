// Shared test setup: the app in-process (dev login, in-memory DB), a cookie client and
// fake upstream services (Hono apps behind an injected `fetch`, never the network).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createNodeWebSocket } from "@hono/node-ws";
import { Hono } from "hono";
import { expect } from "vitest";
import { createApp, createState, CSRF_HEADER } from "../src/app";
import { devConfig, type Config } from "../src/config";
import type { State } from "../src/state";

export { CSRF_HEADER };

export const fixture = (name: string) => readFileSync(join(import.meta.dirname, "fixtures", name), "utf8");

/** `fetch` that routes by origin to fake upstream apps; anything else fails (no network in tests). */
export function fakeFetch(upstreams: Record<string, Hono>): typeof fetch {
  return async (input, init) => {
    const req = new Request(input, init);
    const up = upstreams[new URL(req.url).origin];
    if (!up) throw new Error(`no network in tests: ${req.url}`);
    return up.fetch(req);
  };
}

export const noNetwork: typeof fetch = async (input) => {
  throw new Error(`no network in tests: ${input instanceof Request ? input.url : String(input)}`);
};

export interface TestApp {
  state: State;
  app: Hono;
  /** Raw request (no cookie, no redirect following). */
  req: (path: string, init?: RequestInit) => Promise<Response>;
  login: (email: string, next?: string) => Promise<Session>;
}

export interface Session {
  cookie: string;
  get: (path: string) => Promise<[number, any]>;
  send: (method: string, path: string, body?: unknown) => Promise<[number, any]>;
  /** Request with cookie and CSRF header. */
  req: (method: string, path: string, init?: RequestInit) => Promise<Response>;
}

const json = async (r: Response) => {
  const t = await r.text();
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
};

export function session(t: { req: TestApp["req"] }, cookie: string): Session {
  const req = (method: string, path: string, init: RequestInit = {}) =>
    t.req(path, { ...init, method, headers: { cookie, [CSRF_HEADER]: "1", ...(init.headers as Record<string, string> | undefined) } });
  return {
    cookie,
    req,
    get: async (path) => {
      const r = await t.req(path, { headers: { cookie } });
      return [r.status, await json(r)];
    },
    send: async (method, path, body = {}) => {
      const r = await req(method, path, { body: JSON.stringify(body), headers: { "content-type": "application/json" } });
      return [r.status, await json(r)];
    },
  };
}

export function start(over: Partial<Config> = {}, stateOver: Partial<State> = {}): TestApp {
  const state = createState(devConfig(over), { fetch: noNetwork, ...stateOver });
  const { upgradeWebSocket } = createNodeWebSocket({ app: new Hono() });
  const app = createApp(state, upgradeWebSocket);
  const req = async (path: string, init?: RequestInit) => app.request(path, init);
  const t: TestApp = {
    state,
    app,
    req,
    login: async (email, next = "/") => {
      const r = await req(`/auth/login?email=${email}&next=${next}`);
      expect(r.status).toBe(303);
      const setCookie = r.headers.get("set-cookie")!;
      return session(t, setCookie.split(";")[0]);
    },
  };
  return t;
}

export async function newPlan(s: Session, name: string): Promise<string> {
  const [st, plan] = await s.send("POST", "/api/plans", { name });
  expect(st, JSON.stringify(plan)).toBe(200);
  return plan.id;
}

export const cost = (amount: unknown) => ({
  name: "Miete",
  amount,
  interval: "monthly",
  startDate: "2026-01-01",
  endDate: null,
  owner: "joint",
  category: "Wohnen",
  note: "",
});

export const op = (opId: string, kind: string, id: string, ts: string, set: unknown) => ({ opId, kind, id, ts, set });

/** JSON body of a response (untyped, like serde_json::Value in the Rust tests). */
export const jsonOf = async (r: Response | Promise<Response>): Promise<any> => (await r).json();
