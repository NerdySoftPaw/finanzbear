# Self-hosting the finanzbear Server

*Deutsch weiter unten.*

The finanzbear Server stores and syncs your household plan between your devices and serves
the web app. The iPhone, iPad and Mac app works without any server ("Ohne Konto starten");
you need one to plan together on several devices.

- Image: `ghcr.io/nerdysoftpaw/finanzbear-server` (amd64 and arm64 – also Raspberry Pi 4/5
  and most NAS)
- Data: one SQLite file in `/data` – back this volume up
- Sign-in: **passkeys** (Face ID, Touch ID, Windows Hello, security keys …), optionally an
  **OpenID Connect** provider such as Authentik, Keycloak, Pocket ID or Auth0
- No open sign-up: the first account comes from a setup link in the log, everyone else from
  an invite link

## Requirements

- A domain or subdomain with **HTTPS** (passkeys only work over HTTPS and are bound to that
  domain – choose it once; changing it later means creating new passkeys).
- Docker with Compose, or a Kubernetes cluster with Helm.

## Docker Compose

Files: [`deploy/compose`](../deploy/compose).

**You already have a reverse proxy** (Traefik, nginx, Caddy, Cloudflare Tunnel …):

```sh
mkdir finanzbear && cd finanzbear
curl -fsSLO https://raw.githubusercontent.com/NerdySoftPaw/finanzbear/main/deploy/compose/compose.yaml
curl -fsSL -o .env https://raw.githubusercontent.com/NerdySoftPaw/finanzbear/main/deploy/compose/.env.example
# edit .env: PUBLIC_URL=https://finanzbear.example.com (and the rest you need)
docker compose up -d
```

Point your proxy at `127.0.0.1:8080`. WebSockets (`/api/plans/*/ws`) must pass through.

**Without a proxy:** `compose.caddy.yaml` puts Caddy in front, which gets the certificate
from Let's Encrypt by itself. Ports 80 and 443 must be reachable and DNS for the domain must
point at the host. Set `DOMAIN` and `PUBLIC_URL` in `.env`, then
`docker compose -f compose.caddy.yaml up -d`.

## Kubernetes (Helm)

```sh
helm install finanzbear oci://ghcr.io/nerdysoftpaw/charts/finanzbear-server \
  --namespace finanzbear --create-namespace \
  --set publicUrl=https://finanzbear.example.com \
  --set ingress.enabled=true --set ingress.host=finanzbear.example.com
```

See [`values.yaml`](../deploy/helm/finanzbear-server/values.yaml) for OIDC, an existing
secret for API keys, storage and resources. The chart always runs one replica with the
`Recreate` strategy (SQLite has one writer) and keeps the volume when the release is removed.

## First account

While the server has no account, it prints a setup link to its log at every start (valid
24 hours):

```sh
docker compose logs finanzbear | grep -A1 "Noch kein Konto"
# Kubernetes: kubectl -n finanzbear logs deploy/finanzbear-finanzbear-server | grep -A1 "Noch kein Konto"
```

Open it, enter e-mail and name, and create your passkey. Then invite others: in the web app
or the iPhone app under *Einstellungen → Zugriff auf diesen Plan*, enter their e-mail address
and pass on the invite link that appears (valid 7 days, single use).

In the iPhone/Mac app choose *Eigener Sync-Server*, enter your `PUBLIC_URL` and sign in.
Passkeys you created in Safari are available in the app through the iCloud Keychain.

## Lost all passkeys?

Print an invite link for the account's e-mail address and create a new passkey with it:

```sh
docker compose exec finanzbear node /app/dist/main.js invite you@example.com
```

## Sign-in through your identity provider (optional)

Create an OpenID Connect client (confidential or public with PKCE) with the redirect URI
`<PUBLIC_URL>/auth/oidc/callback` and the scopes `openid email profile`, then set
`OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` and `OIDC_NAME` (button text).
The login page then offers "Mit <OIDC_NAME> anmelden". By default only people with an
account or an invite get in; `OIDC_ALLOW_SIGNUP=true` lets everyone in your provider sign up.
Authentik doesn't send `email_verified` by default – set `OIDC_REQUIRE_VERIFIED_EMAIL=false`.

## Optional features

| Feature | Setting |
|---|---|
| Push reminders in the browser/PWA | works out of the box (the server makes its own key) |
| Reading receipts and contracts | `OPENAI_API_KEY` (any OpenAI-compatible API via `OPENAI_BASE_URL`) |
| Fuel prices | `TANKERKOENIG_API_KEY` |
| Documents in Paperless-ngx | `PAPERLESS_URL`, `PAPERLESS_TOKEN`, `PAPERLESS_PUBLIC_URL` |
| Bank access | `BANK_KEY_SECRET` (`openssl rand -base64 32`); each user then adds their own Enable Banking application in the settings ([guide](enable-banking.md)) |
| FinTS fetched by the server | `FINTS_PRODUCT_ID` – your own registration with the Deutsche Kreditwirtschaft (free); without it FinTS stays in the app |

All settings: [README → Server configuration](../README.md#server-configuration).

**Limits of self-hosting:** push notifications to the App Store app need Apple's key of the
app's developer and only work with app.finanzbear.de; web push works everywhere. Account
statements can always be imported (CAMT, MT940, CSV), also by sharing them to the app.

## Updates and backups

```sh
docker compose pull && docker compose up -d
```

Database migrations run at start. Pin `FINANZBEAR_VERSION` in `.env` to update deliberately,
and read the release notes first. Back up the `/data` volume (or just `finanzbear.db` with
`sqlite3 finanzbear.db ".backup backup.db"` while the server runs); for continuous backups
Litestream works well.

---

## Deutsch

Der finanzbear Server speichert euren Haushaltsplan, synchronisiert ihn zwischen euren Geräten
und liefert die Web-App aus. Ihr braucht eine eigene (Sub-)Domain mit **HTTPS** – Passkeys
funktionieren nur darüber und sind an die Domain gebunden.

1. `compose.yaml` und `.env.example` (als `.env`) aus `deploy/compose` holen, in `.env`
   `PUBLIC_URL` setzen, `docker compose up -d` (ohne eigenen Reverse-Proxy:
   `compose.caddy.yaml`, Caddy holt das Zertifikat selbst).
2. Den Einrichtungslink aus dem Log öffnen (`docker compose logs finanzbear`), E-Mail und
   Namen eingeben, Passkey anlegen.
3. Partner einladen: *Einstellungen → Zugriff auf diesen Plan*, E-Mail eingeben, den
   Einladungslink weitergeben (7 Tage gültig, einmal nutzbar).
4. In der iPhone-/Mac-App *Eigener Sync-Server* wählen, eure Adresse eintragen, anmelden.

Alle Passkeys verloren? `docker compose exec finanzbear node /app/dist/main.js invite eure@adresse.de`
druckt einen neuen Einladungslink für das Konto. Optional meldet ihr euch zusätzlich über
euren Identity Provider an (OIDC, siehe oben). Sichert das Volume `/data` regelmäßig.
