# finanzbear

Household finances, planned together: costs, incomes, loans and instalments per person and
joint, a fair split of joint costs by income, savings goals, bank balances and bookings,
reminders and an Excel export. A web app (PWA) and a native app for iPhone, iPad and Mac,
synced in real time through your own server – usable offline as a fallback.

> The native app works on its own without any account (*local-first*). The server is the
> optional sync server for planning together on several devices – hosted at
> app.finanzbear.de or [self-hosted](https://docs.finanzbear.de/en/self-hosting/).

**Documentation (English / Deutsch): [docs.finanzbear.de](https://docs.finanzbear.de)** –
self-hosting, configuration, sign-in, bank access (FinTS, Enable Banking), updates and backups.
Sources in [`docs/`](docs), built with MkDocs on Read the Docs.

*Deutsch weiter unten.*

```
packages/core    Calculations, payment schedules, Excel export, sync mapping (TypeScript)
packages/client  DOM-free client logic (sync state, imports, matching …) for web and iOS;
                 engine.ts → fbengine.js for JavaScriptCore
apps/server      Hono + SQLite (node:sqlite): login, plans, sync (REST + WebSocket),
                 reminders/push, bank access, Paperless; serves web/
web              React UI, sync client (IndexedDB + outbox), PWA
apps/ios         Native SwiftUI app for iOS and macOS (XcodeGen) incl. widgets;
                 calculates with fbengine.js in JavaScriptCore
```

All calculations run on the client through `@finanzbear/core`, so previews and the Excel
export are identical on every device, offline too. The server only stores and distributes
changes (last writer wins per field, idempotent ops) and uses the same core for reminders.
Up to 0.3.2 everything was written in Rust; the Rust core's answers for the demo plans are
kept as a reference in `packages/core/test/golden`.

## Self-hosting

Run your own finanzbear Server with Docker Compose or Helm – passkey sign-in, optional
OpenID Connect, no Cloudflare needed: **[docs.finanzbear.de → Self-hosting](https://docs.finanzbear.de/en/self-hosting/)**.
Image: `ghcr.io/nerdysoftpaw/finanzbear-server` (amd64, arm64).

## Development

Requires Node 26 (and Xcode 26+ with XcodeGen for the native app).

```sh
npm install
# server with dev login (just an e-mail, no passkey) on :8080
DEV_LOGIN=true COOKIE_SECURE=false npm run dev -w @finanzbear/server
# web UI with hot reload on :1420 (proxies /api and /auth to the server)
npm run dev
# native app: generate the project and open it in Xcode (a pre-build step builds fbengine.js)
cd apps/ios && xcodegen && open Finanzbear.xcodeproj
# local server for the simulator:
#   xcrun simctl spawn booted defaults write de.finanzbear.app finanzbear.server http://127.0.0.1:8080
# regenerate the Swift models after type changes in the core
scripts/gen-swift-types.sh
```

To build the native app under your own Apple developer account, change `DEVELOPMENT_TEAM`
and the bundle identifiers in `apps/ios/project.yml`.

Tests:

```sh
npm test -w @finanzbear/core      # core, against the Rust reference
npm test -w @finanzbear/client
npm test -w @finanzbear/server    # API, sync, push, bank, Paperless …
npm test -w web
```

## Server configuration

| Variable | Meaning |
|---|---|
| `BIND` | Address, default `0.0.0.0:8080` |
| `DATABASE_PATH` | SQLite file, default `./finanzbear.db` (in the image `/data/finanzbear.db`) |
| `PUBLIC_URL` | e.g. `https://finanzbear.example` |
| `OPERATOR_NAME` / `CONTACT_EMAIL` | Operator and contact shown on the privacy page and the "no access" page |
| `OIDC_ISSUER` / `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` | Optional sign-in through an OpenID Connect provider next to passkeys (Authentik, Keycloak, Pocket ID, Auth0 …); redirect URI `<PUBLIC_URL>/auth/oidc/callback`, scopes `openid email profile`; the secret may be empty for a public client (PKCE) |
| `OIDC_NAME` | Button text "Mit … anmelden", default `Single Sign-on` |
| `OIDC_ALLOW_SIGNUP` | `true` = anyone the provider lets in gets an account (default: only existing or invited addresses) |
| `OIDC_REQUIRE_VERIFIED_EMAIL` | `false` = trust the provider's e-mail without `email_verified` (e.g. Authentik by default) |
| `DEV_LOGIN` | `true` = login with just an e-mail (local development only!) |
| `COOKIE_SECURE` | `false` for plain HTTP locally |
| `CORS_ORIGINS` | Allowed foreign origins (default: none; the native app sends no origin) |
| `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | Web push reminders |
| `APNS_KEY` / `APNS_KEY_ID` / `APNS_TEAM_ID` / `APNS_TOPIC` | Push to the native app (optional) |
| `BANK_KEY_SECRET` | Bank access via Enable Banking (optional): 32 random bytes, base64 (`openssl rand -base64 32`). Every user stores their own Enable Banking application in the settings; the server keeps it encrypted with this key. Losing or changing it means users enter their key again. |
| `FINTS_PRODUCT_ID` | FinTS on the server (optional, needs `BANK_KEY_SECRET`): your own product registration with the Deutsche Kreditwirtschaft ([fints.org](https://www.fints.org/de/hersteller/produktregistrierung)). Users can then hand a FinTS connection from the app to the server ("Auf Server-Abruf umstellen"); login and PIN are stored encrypted, the server fetches about hourly 6–23 h. Never put the id into code or a public image. |
| `PAPERLESS_URL` / `PAPERLESS_PUBLIC_URL` / `PAPERLESS_TOKEN` | Documents in Paperless-ngx (optional) |
| `OPENAI_API_KEY` / `OPENAI_MODEL` | Reading contracts and receipts (optional) |
| `TANKERKOENIG_API_KEY` | Fuel prices (optional) |

## Login

**Passkeys.** The server has its own login page (`/auth/login`,
for the app `/auth/mobile`) – no passwords and no open sign-up:

- A fresh server prints a **setup link** to its log (valid 24 h, again after every restart
  while there is no account). It creates the first account and its passkey.
- Further people get an **invite link**: inviting an e-mail into a plan returns one (the
  owner passes it on); it is valid for 7 days and creates that person's account.
- Emergency access (e.g. all passkeys lost): `node dist/main.js invite <e-mail>` in the
  container prints an invite link for that address – an existing account gets a new passkey.
- Under *Einstellungen* everyone can add, rename and delete own passkeys (the last one stays).

**OIDC (optional).** With `OIDC_ISSUER` set, the login and invite pages also offer
"Mit <OIDC_NAME> anmelden". The provider account is remembered by issuer and subject. The first
time, it is tied to: the invited account (when started from an invite link), an account with
the same verified e-mail, an open invite for that e-mail – or, with `OIDC_ALLOW_SIGNUP`, a new
account. Otherwise the person sees "Kein Zugang". Logged-in people can link a provider account
at `/auth/oidc/start?link=1`; the last way to sign in can't be removed.

Passkeys are bound to the server's domain and need HTTPS (`PUBLIC_URL` must start with
`https://`, except `http://localhost`).

After signing in the server issues its own sessions: an HttpOnly cookie (90 days, sliding)
for browser/PWA and a bearer token in the keychain for the native app (`/auth/mobile` →
`finanzbear://auth`). State-changing API calls need the `x-finanzbear` header (CSRF
protection).

## Release

Everything runs locally, no CI:

```sh
# bump the version in package.json, web/, apps/server and apps/ios/project.yml, then
npm install --package-lock-only && git commit … && git tag vX.Y.Z && git push --tags
cp scripts/deploy.env.example scripts/deploy.env   # once: image, GitOps repo, health URL
scripts/build-image.sh X.Y.Z      # image <IMAGE>:X.Y.Z (podman)
scripts/deploy.sh X.Y.Z           # bump the GitOps repo, check the rollout, else roll back
scripts/upload-ios.sh             # native app → App Store Connect / TestFlight
```

The database schema has been unchanged since the Rust server (incl. `_sqlx_migrations`).

## License

[GNU Affero General Public License v3.0](LICENSE) or later. If you run a modified version
for others, you have to offer them its source code.

---

## Deutsch

finanzbear plant Haushaltsfinanzen gemeinsam: Kosten, Einkommen, Kredite und Raten pro Person
und gemeinsam, faire Aufteilung aufs Gemeinschaftskonto nach Einkommen, Sparziele, Kontostände
und Buchungen, Erinnerungen und Excel-Export – als Web-App (PWA) und als native App für iPhone,
iPad und Mac, synchronisiert über den eigenen Server.

Doku auf Deutsch und Englisch: **[docs.finanzbear.de](https://docs.finanzbear.de)**.

Die native App wird gerade zur *Local-first*-App: Sie soll ohne Konto für sich allein
funktionieren, der Server wird ein optionaler Sync-Server zum Selbsthosten. Entwicklung,
Konfiguration und Release: siehe oben. Lizenz: AGPL-3.0 oder neuer.
