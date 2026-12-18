// The HTTP application: /api (JSON, CSRF-protected), /auth, /tiles, the web client.
import { Hono } from "hono";
import { Apns } from "./apns";
import { cors } from "hono/cors";
import type { UpgradeWebSocket } from "hono/ws";
import { AccessVerifier, registerAuthApi, registerLogin } from "./auth";
import { registerBank } from "./bank";
import type { Config } from "./config";
import { Db } from "./db";
import { AppError } from "./error";
import { registerExtract } from "./extract";
import { registerFuel } from "./fuel";
import { registerHistory } from "./history";
import { openApi } from "./http";
import { registerLink } from "./link";
import { registerMap, registerTiles } from "./map";
import { isAllowedOrigin } from "./origins";
import { registerOidcApi, registerOidcPages } from "./oidc";
import { registerPaperless } from "./paperless";
import { registerPasskeyApi, registerPasskeyPages } from "./passkey";
import { registerPlans } from "./plans";
import { registerPublic } from "./public";
import { registerPush, Vapid } from "./push";
import { registerReceipt } from "./receipt";
import { registerRules } from "./rules";
import { httpFetch, type State } from "./state";
import { registerSuggest } from "./suggest";
import { Hub, registerSync } from "./sync";
import { webHandler } from "./web";

/** Header every state-changing API request must carry. Browsers can't send it cross-site
 *  without a CORS preflight, which protects the cookie session (CSRF). */
export const CSRF_HEADER = "x-finanzbear";

/** The Web-Push key: configured, or made once and kept in the database (self-hosting
 *  needs no setup for push). Not for in-memory databases (tests, tools). */
function vapidKey(config: Config, db: Db): string {
  if (config.vapidPrivateKey || config.databasePath === ":memory:") return config.vapidPrivateKey;
  const stored = db.get<{ value: string }>("SELECT value FROM server_settings WHERE key = 'vapid_private_key'");
  if (stored) return stored.value;
  const [priv] = Vapid.generate();
  db.run("INSERT INTO server_settings (key, value) VALUES ('vapid_private_key', ?)", priv);
  console.info("Web-Push-Schlüssel erzeugt und in der Datenbank gespeichert.");
  return priv;
}

export function createState(config: Config, over: Partial<State> = {}): State {
  const db = over.db ?? new Db(config.databasePath);
  // A configured but invalid key is a deployment error: fail at startup.
  const key = vapidKey(config, db);
  const vapid = key ? new Vapid(key, config.vapidSubject) : null;
  const apns = config.apnsKey ? new Apns(config.apnsKey, config.apnsKeyId, config.apnsTeamId, config.apnsTopic) : null;
  return {
    db,
    config,
    access: new AccessVerifier(config.accessTeamDomain, config.accessAud, config.accessCertsUrl),
    hub: new Hub(),
    vapid,
    apns,
    fetch: httpFetch,
    ...over,
  };
}

const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
  "x-frame-options": "DENY",
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'",
};

export function createApp(s: State, upgradeWebSocket: UpgradeWebSocket): Hono {
  const app = new Hono();

  app.use(async (c, next) => {
    await next();
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!c.res.headers.has(k)) c.res.headers.set(k, v);
  });

  app.onError((e, c) => {
    if (e instanceof AppError) {
      if (e.status === 500) console.error(e.detail ?? e.message);
      return c.json({ error: e.message }, e.status);
    }
    console.error(e);
    return c.json({ error: "Interner Fehler" }, 500);
  });

  registerLogin(app, s);
  registerPasskeyPages(app, s);
  registerOidcPages(app, s);
  app.get("/healthz", (c) => {
    s.db.get("SELECT 1");
    return c.text("ok");
  });
  registerTiles(app, s);

  const api = new Hono();
  api.use(
    cors({
      origin: (origin) => (isAllowedOrigin(s.config, origin) ? origin : null),
      allowMethods: ["GET", "POST", "PATCH", "DELETE"],
      allowHeaders: ["authorization", "content-type", CSRF_HEADER],
      maxAge: 3600,
    }),
  );
  api.use(async (c, next) => {
    const mutating = !["GET", "HEAD", "OPTIONS"].includes(c.req.method);
    if (mutating && !c.req.header(CSRF_HEADER)) throw new AppError(403, "Keine Berechtigung");
    await next();
  });
  registerAuthApi(api, s);
  registerPasskeyApi(api, s);
  registerOidcApi(api, s);
  registerLink(api, s);
  registerPlans(api, s);
  registerSync(api, s, upgradeWebSocket);
  registerPush(api, s);
  registerHistory(api, s);
  registerPaperless(api, s);
  registerExtract(api, s);
  registerReceipt(api, s);
  registerMap(api, s);
  registerFuel(api, s);
  registerBank(api, s);
  registerRules(api, s);
  registerPublic(api, s);
  registerSuggest(api, s);
  api.get("/openapi.json", (c) => c.json(openApi(s.config.publicUrl)));
  api.all("*", () => {
    throw new AppError(404, "Nicht gefunden");
  });
  app.route("/api", api);

  app.all("*", webHandler(s.config.webDir, { OPERATOR_NAME: s.config.operatorName, CONTACT_EMAIL: s.config.contactEmail }, s.config.publicUrl));
  return app;
}
