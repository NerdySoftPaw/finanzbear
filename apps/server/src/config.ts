// Runtime configuration from environment variables (same names as the Rust server).
import { dirname, join } from "node:path";

export const DEFAULT_TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

export interface Config {
  bind: string;
  databasePath: string;
  publicUrl: string;
  accessTeamDomain: string;
  accessAud: string;
  accessCertsUrl: string;
  /** How people sign in: 'access' = Cloudflare Access in front of /auth/* (the hosted
   *  instance until it moves), 'local' = passkeys on the server's own login page. */
  authMode: "access" | "local";
  /** Optional OpenID Connect provider next to passkeys (empty issuer = off). */
  oidcIssuer: string;
  oidcClientId: string;
  oidcClientSecret: string;
  /** Button text: "Mit <name> anmelden". */
  oidcName: string;
  /** New accounts from the provider without an invite (default: only invited addresses). */
  oidcAllowSignup: boolean;
  /** Only trust the provider's e-mail when it says `email_verified` (default true; e.g.
   *  Authentik doesn't send it unless configured – then set OIDC_REQUIRE_VERIFIED_EMAIL=false). */
  oidcRequireVerifiedEmail: boolean;
  devLogin: boolean;
  cookieSecure: boolean;
  corsOrigins: string[];
  vapidPrivateKey: string;
  vapidSubject: string;
  /** APNs token key (.p8 contents) for the iOS app; empty = no iOS push. */
  apnsKey: string;
  apnsKeyId: string;
  apnsTeamId: string;
  apnsTopic: string;
  timezone: string;
  reminderHour: number;
  paperlessUrl: string;
  paperlessPublicUrl: string;
  paperlessToken: string;
  paperlessTag: string;
  openaiApiKey: string;
  openaiModel: string;
  openaiBaseUrl: string;
  enablebankingAppId: string;
  enablebankingKey: string;
  enablebankingUrl: string;
  tankerkoenigKey: string;
  tankerkoenigUrl: string;
  tileUrl: string;
  tileCacheDir: string;
  tileCacheMb: number;
  nominatimUrl: string;
  /** Auth0 tenant and the "finanzbear Link" app: linking further logins (Apple/Google). Empty = off. */
  auth0Domain: string;
  /** Tenant domain for the Management API (the custom domain can't be its audience); default auth0Domain. */
  auth0MgmtDomain: string;
  auth0LinkClientId: string;
  auth0LinkClientSecret: string;
  /** Directory of the built web client (served for all non-API paths). */
  webDir: string;
  /** Operator of this instance and contact address, filled into the static pages
   *  (privacy policy, "no access"): {{OPERATOR_NAME}}, {{CONTACT_EMAIL}}. */
  operatorName: string;
  contactEmail: string;
}

type Env = Record<string, string | undefined>;

const trimSlash = (s: string) => s.replace(/\/+$/, "");

export function fromEnv(env: Env = process.env): Config {
  const v = (name: string, def: string) => {
    const x = env[name];
    return x !== undefined && x.trim() !== "" ? x : def;
  };
  const flag = (name: string, def: boolean) => (env[name] === undefined ? def : ["1", "true", "yes"].includes(env[name]!));
  const int = (name: string, def: string) => {
    const n = Number(v(name, def));
    if (!Number.isInteger(n) || n < 0) throw new Error(`${name}: keine gültige Zahl`);
    return n;
  };
  const team = v("ACCESS_TEAM_DOMAIN", "");
  const db = v("DATABASE_PATH", "./finanzbear.db");
  const timezone = v("TZ_NAME", "Europe/Berlin");
  try {
    new Intl.DateTimeFormat("de-DE", { timeZone: timezone });
  } catch {
    throw new Error(`TZ_NAME: unbekannte Zeitzone ${timezone}`);
  }
  const c: Config = {
    bind: v("BIND", "0.0.0.0:8080"),
    databasePath: db,
    publicUrl: trimSlash(v("PUBLIC_URL", "http://localhost:8080")),
    accessCertsUrl: v("ACCESS_CERTS_URL", `https://${team}/cdn-cgi/access/certs`),
    accessTeamDomain: team,
    accessAud: v("ACCESS_AUD", ""),
    authMode: "local",
    oidcIssuer: v("OIDC_ISSUER", "").trim(),
    oidcClientId: v("OIDC_CLIENT_ID", ""),
    oidcClientSecret: v("OIDC_CLIENT_SECRET", ""),
    oidcName: v("OIDC_NAME", "Single Sign-on"),
    oidcAllowSignup: flag("OIDC_ALLOW_SIGNUP", false),
    oidcRequireVerifiedEmail: flag("OIDC_REQUIRE_VERIFIED_EMAIL", true),
    devLogin: flag("DEV_LOGIN", false),
    cookieSecure: flag("COOKIE_SECURE", true),
    corsOrigins: v("CORS_ORIGINS", "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    vapidPrivateKey: v("VAPID_PRIVATE_KEY", ""),
    // Contact for the push services: the operator's address, else the server itself.
    vapidSubject: v("VAPID_SUBJECT", env.CONTACT_EMAIL?.trim() ? `mailto:${env.CONTACT_EMAIL.trim()}` : trimSlash(v("PUBLIC_URL", "http://localhost:8080"))),
    apnsKey: v("APNS_KEY", ""),
    apnsKeyId: v("APNS_KEY_ID", ""),
    apnsTeamId: v("APNS_TEAM_ID", ""),
    apnsTopic: v("APNS_TOPIC", "de.finanzbear.app"),
    timezone,
    reminderHour: int("REMINDER_HOUR", "7"),
    paperlessUrl: trimSlash(v("PAPERLESS_URL", "")),
    paperlessPublicUrl: trimSlash(v("PAPERLESS_PUBLIC_URL", "")),
    paperlessToken: v("PAPERLESS_TOKEN", ""),
    paperlessTag: env.PAPERLESS_TAG ?? "finanzbear",
    openaiApiKey: v("OPENAI_API_KEY", ""),
    openaiModel: v("OPENAI_MODEL", "gpt-5-nano"),
    openaiBaseUrl: trimSlash(v("OPENAI_BASE_URL", "https://api.openai.com/v1")),
    enablebankingAppId: v("ENABLEBANKING_APP_ID", ""),
    enablebankingKey: v("ENABLEBANKING_KEY", ""),
    enablebankingUrl: trimSlash(v("ENABLEBANKING_URL", "https://api.enablebanking.com")),
    tankerkoenigKey: v("TANKERKOENIG_API_KEY", ""),
    tankerkoenigUrl: trimSlash(v("TANKERKOENIG_URL", "https://creativecommons.tankerkoenig.de/json")),
    tileUrl: v("TILE_URL", DEFAULT_TILES),
    tileCacheDir: env.TILE_CACHE_DIR ?? (db === ":memory:" ? "" : join(dirname(db), "tiles")),
    tileCacheMb: int("TILE_CACHE_MB", "200"),
    nominatimUrl: trimSlash(v("NOMINATIM_URL", "https://nominatim.openstreetmap.org")),
    auth0Domain: v("AUTH0_DOMAIN", ""),
    auth0MgmtDomain: v("AUTH0_MGMT_DOMAIN", v("AUTH0_DOMAIN", "")),
    auth0LinkClientId: v("AUTH0_LINK_CLIENT_ID", ""),
    auth0LinkClientSecret: v("AUTH0_LINK_CLIENT_SECRET", ""),
    webDir: v("WEB_DIR", join(import.meta.dirname, "../web")),
    operatorName: v("OPERATOR_NAME", "Betreiber dieser finanzbear-Instanz"),
    contactEmail: v("CONTACT_EMAIL", ""),
  };
  const mode = v("AUTH_MODE", c.accessTeamDomain ? "access" : "local");
  if (mode !== "access" && mode !== "local") throw new Error("AUTH_MODE: 'local' oder 'access'");
  c.authMode = mode;
  if (mode === "access" && !c.devLogin && (!c.accessTeamDomain || !c.accessAud))
    throw new Error("AUTH_MODE=access: ACCESS_TEAM_DOMAIN und ACCESS_AUD müssen gesetzt sein");
  if (c.oidcIssuer && !c.oidcClientId) throw new Error("OIDC_ISSUER gesetzt, aber OIDC_CLIENT_ID fehlt");
  if (mode === "local" && !c.devLogin && !/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(c.publicUrl))
    throw new Error("PUBLIC_URL muss mit https:// beginnen – Passkeys funktionieren nur über HTTPS (Ausnahme: localhost)");
  return c;
}

/** Configuration for tests and local development. */
export const devConfig = (over: Partial<Config> = {}): Config => ({
  ...fromEnv({ DEV_LOGIN: "true", DATABASE_PATH: ":memory:", COOKIE_SECURE: "false", BIND: "127.0.0.1:0", VAPID_SUBJECT: "mailto:test@example.de", TILE_CACHE_DIR: "" }),
  ...over,
});
