# Configuration

The server is configured with environment variables – in `.env` with Docker Compose, through
`values.yaml` or an existing secret with Helm. Secrets (keys, tokens) belong in a secret, not
in a repository.

## Basics

| Variable | Meaning |
|---|---|
| `PUBLIC_URL` | Public address, e.g. `https://finanzbear.example` – must start with `https://` (except `http://localhost`) |
| `BIND` | Address and port, default `0.0.0.0:8080` |
| `DATABASE_PATH` | SQLite file, default `./finanzbear.db` (in the image `/data/finanzbear.db`) |
| `OPERATOR_NAME` / `CONTACT_EMAIL` | Operator and contact shown on the privacy and "no access" pages |
| `TZ_NAME` | Time zone for reminders and fetch times, default `Europe/Berlin` |
| `REMINDER_HOUR` | Hour reminders go out, default `7` |
| `CORS_ORIGINS` | Allowed foreign origins (default: none; the app sends no origin) |
| `COOKIE_SECURE` | `false` only for plain HTTP locally |
| `DEV_LOGIN` | `true` = sign in with just an e-mail – **local development only!** |

## Sign-in through OIDC (optional)

| Variable | Meaning |
|---|---|
| `OIDC_ISSUER` / `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` | OpenID Connect provider next to passkeys (Authentik, Keycloak, Pocket ID, Auth0 …). Redirect URI `<PUBLIC_URL>/auth/oidc/callback`, scopes `openid email profile`; the secret may be empty for a public client (PKCE) |
| `OIDC_NAME` | Button text "Mit … anmelden", default `Single Sign-on` |
| `OIDC_ALLOW_SIGNUP` | `true` = anyone the provider lets in gets an account (default: only known or invited addresses) |
| `OIDC_REQUIRE_VERIFIED_EMAIL` | `false` = trust the provider's e-mail without `email_verified` (e.g. Authentik) |

More: [Sign-in](login.md).

## Push

| Variable | Meaning |
|---|---|
| `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | Web push. If unset, the server creates its own key on first start and keeps it in the database |
| `APNS_KEY` / `APNS_KEY_ID` / `APNS_TEAM_ID` / `APNS_TOPIC` | Push to the native app – only with the app developer's key |

## Bank access

| Variable | Meaning |
|---|---|
| `BANK_KEY_SECRET` | Turns bank access on. 32 random bytes, base64 (`openssl rand -base64 32`). The server encrypts users' Enable Banking keys and FinTS logins with it (AES-256-GCM). If it is lost or changed, everyone enters their key again and hands FinTS connections over again |
| `FINTS_PRODUCT_ID` | FinTS fetched by the server (needs `BANK_KEY_SECRET`): your **own** product registration with the Deutsche Kreditwirtschaft. Never put it into code or a public image. See [FinTS](fints.md) |
| `ENABLEBANKING_URL` / `TANKERKOENIG_URL` / `WEB_DIR` | Tests and development only |

## Other services (optional)

| Variable | Meaning |
|---|---|
| `OPENAI_API_KEY` / `OPENAI_MODEL` / `OPENAI_BASE_URL` | Reading contracts, receipts and fuel slips; any OpenAI-compatible API |
| `PAPERLESS_URL` / `PAPERLESS_PUBLIC_URL` / `PAPERLESS_TOKEN` / `PAPERLESS_TAG` | Documents in Paperless-ngx |
| `TANKERKOENIG_API_KEY` | Fuel prices (Tankerkönig) |
| `TILE_URL` / `TILE_CACHE_DIR` / `TILE_CACHE_MB` | Map tiles for fuel (cached by the server) |
| `NOMINATIM_URL` | Address search |
