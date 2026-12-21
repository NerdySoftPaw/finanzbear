# Self-hosting the server

The finanzbear server stores your household plan, syncs it between your devices and serves the
web app. The iPhone, iPad and Mac app also works without a server ("Ohne Konto starten") –
you need one to plan together on several devices.

- Image: `ghcr.io/nerdysoftpaw/finanzbear-server` (amd64 and arm64 – also Raspberry Pi 4/5 and
  most NAS)
- Data: one SQLite file in `/data` – back this volume up
- Sign-in: **passkeys** (Face ID, Touch ID, Windows Hello, security keys …), optionally an
  **OpenID Connect** provider such as Authentik, Keycloak, Pocket ID or Auth0
- No open sign-up: the first account comes from a setup link in the log, everyone else from an
  invite link

## Requirements

- A domain or subdomain with **HTTPS**. Passkeys only work over HTTPS and are bound to that
  domain – choose it once; changing it later means creating new passkeys.
- Docker with Compose, or a Kubernetes cluster with Helm.

## Docker Compose

Files: [`deploy/compose`](https://github.com/NerdySoftPaw/finanzbear/tree/main/deploy/compose).

=== "With your own reverse proxy"

    Traefik, nginx, Caddy, Cloudflare Tunnel …

    ```sh
    mkdir finanzbear && cd finanzbear
    curl -fsSLO https://raw.githubusercontent.com/NerdySoftPaw/finanzbear/main/deploy/compose/compose.yaml
    curl -fsSL -o .env https://raw.githubusercontent.com/NerdySoftPaw/finanzbear/main/deploy/compose/.env.example
    # edit .env: PUBLIC_URL=https://finanzbear.example.com (and the rest you need)
    docker compose up -d
    ```

    Point your proxy at `127.0.0.1:8080`. WebSockets (`/api/plans/*/ws`) must pass through.

=== "Without a proxy (Caddy)"

    `compose.caddy.yaml` puts Caddy in front, which gets the certificate from Let's Encrypt by
    itself. Ports 80 and 443 must be reachable and DNS for the domain must point at the host.
    Set `DOMAIN` and `PUBLIC_URL` in `.env`, then:

    ```sh
    docker compose -f compose.caddy.yaml up -d
    ```

## Kubernetes (Helm)

```sh
helm install finanzbear oci://ghcr.io/nerdysoftpaw/charts/finanzbear-server \
  --namespace finanzbear --create-namespace \
  --set publicUrl=https://finanzbear.example.com \
  --set ingress.enabled=true --set ingress.host=finanzbear.example.com
```

See [`values.yaml`](https://github.com/NerdySoftPaw/finanzbear/blob/main/deploy/helm/finanzbear-server/values.yaml) for OIDC, an
existing secret for API keys, storage and resources. The chart always runs one replica with the
`Recreate` strategy (SQLite has one writer) and keeps the volume when the release is removed.

## First account

While the server has no account, it prints a setup link to its log at every start (valid
24 hours):

```sh
docker compose logs finanzbear | grep -A1 "Noch kein Konto"
# Kubernetes: kubectl -n finanzbear logs deploy/finanzbear-finanzbear-server | grep -A1 "Noch kein Konto"
```

Open it, enter e-mail and name, and create your passkey. Then invite others: in the web app or
the app under *Einstellungen → Zugriff auf diesen Plan*, enter their e-mail address and pass on
the invite link that appears (valid 7 days, single use).

In the iPhone/Mac app choose *Eigener Sync-Server*, enter your `PUBLIC_URL` and sign in.
Passkeys created in Safari are available in the app through the iCloud Keychain.

## Optional features

| Feature | Setting |
|---|---|
| Push reminders in the browser/PWA | works out of the box (the server makes its own key) |
| Reading receipts and contracts | `OPENAI_API_KEY` (any OpenAI-compatible API via `OPENAI_BASE_URL`) |
| Fuel prices | `TANKERKOENIG_API_KEY` |
| Documents in Paperless-ngx | `PAPERLESS_URL`, `PAPERLESS_TOKEN`, `PAPERLESS_PUBLIC_URL` |
| Bank access (Enable Banking) | `BANK_KEY_SECRET` – see [Enable Banking](enable-banking.md) |
| FinTS fetched by the server | `FINTS_PRODUCT_ID` – see [FinTS](fints.md) |

All settings: [Configuration](configuration.md).

!!! note "Limits of self-hosting"
    Push notifications to the App Store app need Apple's key of the app's developer and only
    work with app.finanzbear.de; web push works everywhere. Account statements can always be
    imported (CAMT, MT940, CSV), also by sharing them to the app.

The app is in German for now; an English version is on its way.
