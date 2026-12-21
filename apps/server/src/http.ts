// Small layer over Hono: zod validation of bodies/queries and a route registry from
// which /api/openapi.json is generated (for future native clients).
import type { Context, Hono } from "hono";
import { z } from "zod";
import { AppError, badRequest } from "./error";
import { msg } from "./messages";
import { VERSION } from "./version";

type Method = "get" | "post" | "put" | "patch" | "delete";

export interface RouteSpec {
  method: Method;
  path: string;
  summary: string;
  body?: z.ZodType;
  query?: z.ZodType;
}

export const routes: RouteSpec[] = [];

/** Registers a route under /api and records it for the OpenAPI document. */
export function route(api: Hono, method: Method, path: string, spec: Omit<RouteSpec, "method" | "path">, handler: (c: Context) => Response | Promise<Response>) {
  routes.push({ method, path, ...spec });
  api[method](path, handler);
}

/** The first problem (zod's own message stays as it is). */
function invalid(e: z.ZodError): AppError {
  const i = e.issues[0];
  return new AppError(400, (l) => (i ? `${i.path.join(".") || msg(l, "err.input")}: ${i.message}` : msg(l, "err.invalidInput")));
}

export async function body<S extends z.ZodType>(c: Context, schema: S): Promise<z.infer<S>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw badRequest("err.invalidJson");
  }
  const r = schema.safeParse(raw);
  if (!r.success) throw invalid(r.error);
  return r.data;
}

export function query<S extends z.ZodType>(c: Context, schema: S): z.infer<S> {
  const r = schema.safeParse(c.req.query());
  if (!r.success) throw invalid(r.error);
  return r.data;
}

export function openApi(publicUrl: string) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of routes) {
    const p = `/api${r.path.replace(/:([A-Za-z_]+)/g, "{$1}")}`;
    const params = [...r.path.matchAll(/:([A-Za-z_]+)/g)].map((m) => ({ name: m[1], in: "path", required: true, schema: { type: "string" } }));
    const q = r.query ? (z.toJSONSchema(r.query, { io: "input", unrepresentable: "any" }) as { properties?: Record<string, unknown>; required?: string[] }) : null;
    for (const [name, schema] of Object.entries(q?.properties ?? {})) params.push({ name, in: "query", required: !!q?.required?.includes(name), schema: schema as never });
    (paths[p] ??= {})[r.method] = {
      summary: r.summary,
      parameters: params.length ? params : undefined,
      requestBody: r.body ? { required: true, content: { "application/json": { schema: z.toJSONSchema(r.body, { io: "input", unrepresentable: "any" }) } } } : undefined,
      responses: { 200: { description: "OK" }, 400: { description: "Ungültige Eingabe" }, 401: { description: "Nicht angemeldet" }, 403: { description: "Keine Berechtigung" }, 404: { description: "Nicht gefunden" } },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: "finanzbear API", version: VERSION },
    servers: [{ url: publicUrl }],
    components: { securitySchemes: { session: { type: "apiKey", in: "cookie", name: "fb_session" }, bearer: { type: "http", scheme: "bearer" } } },
    security: [{ session: [] }, { bearer: [] }],
    paths,
  };
}
