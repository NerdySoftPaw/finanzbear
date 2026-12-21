// finanzbear server: stores and distributes plans, runs reminders and bank fetches.
import { serve } from "@hono/node-server";
import { createNodeWebSocket } from "@hono/node-ws";
import { Hono } from "hono";
import { createApp, createState } from "./app";
import { startBankScheduler } from "./bank";
import { startFintsScheduler } from "./fints";
import { fromEnv } from "./config";
import { createInviteLink, ensureSetupLink } from "./passkey";
import { startScheduler, Vapid } from "./push";

if (process.argv[2] === "gen-vapid") {
  const [priv, pub] = Vapid.generate();
  console.log(`VAPID_PRIVATE_KEY=${priv}\nVAPID_PUBLIC_KEY=${pub}`);
  process.exit(0);
}

const config = fromEnv();

// Emergency access / first invites without the web app: prints a sign-up link for an e-mail.
if (process.argv[2] === "invite") {
  const email = (process.argv[3] ?? "").trim().toLowerCase();
  if (!email.includes("@")) {
    console.error("Aufruf: invite <e-mail>");
    process.exit(1);
  }
  const s = createState(config);
  console.log(createInviteLink(s, email, null));
  s.db.close();
  process.exit(0);
}

if (config.devLogin) console.warn("DEV_LOGIN aktiv: Anmeldung nur mit E-Mail – nur für lokale Entwicklung!");
const state = createState(config);
const setup = ensureSetupLink(state);
if (setup) console.info(`\n  Noch kein Konto auf diesem Server. Zum Einrichten öffnen (24 h gültig):\n  ${setup}\n`);

const root = new Hono();
const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({ app: root });
root.route("/", createApp(state, upgradeWebSocket));

const [host, portStr] = config.bind.includes(":") ? [config.bind.slice(0, config.bind.lastIndexOf(":")), config.bind.slice(config.bind.lastIndexOf(":") + 1)] : ["0.0.0.0", config.bind];
const server = serve({ fetch: root.fetch, hostname: host, port: Number(portStr) }, (info) => console.info(`finanzbear läuft auf ${info.address}:${info.port} (DB ${config.databasePath})`));
injectWebSocket(server);

const stops = [startScheduler(state), startBankScheduler(state), startFintsScheduler(state)];

// Ctrl-C locally, SIGTERM from Kubernetes: close cleanly so the WAL is checkpointed.
let closing = false;
const shutdown = () => {
  if (closing) return;
  closing = true;
  console.info("Beende …");
  stops.forEach((stop) => stop());
  server.close(() => {
    state.db.close();
    process.exit(0);
  });
  setTimeout(() => {
    state.db.close();
    process.exit(0);
  }, 10_000).unref();
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
