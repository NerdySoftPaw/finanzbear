# Server selbst hosten

Der finanzbear Server speichert euren Haushaltsplan, synchronisiert ihn zwischen euren Geräten
und liefert die Web-App aus. Die App für iPhone, iPad und Mac funktioniert auch ohne Server
(„Ohne Konto starten“) – ihr braucht ihn, um zu zweit auf mehreren Geräten zu planen.

- Image: `ghcr.io/nerdysoftpaw/finanzbear-server` (amd64 und arm64 – auch Raspberry Pi 4/5 und
  die meisten NAS)
- Daten: eine SQLite-Datei in `/data` – dieses Volume sichern
- Anmeldung: **Passkeys** (Face ID, Touch ID, Windows Hello, Sicherheitsschlüssel …), optional
  über einen **OpenID-Connect**-Provider wie Authentik, Keycloak, Pocket ID oder Auth0
- Keine offene Registrierung: Das erste Konto entsteht über einen Einrichtungslink im Log, alle
  weiteren über Einladungslinks

## Voraussetzungen

- Eine Domain oder Subdomain mit **HTTPS**. Passkeys funktionieren nur über HTTPS und sind an
  die Domain gebunden – wählt sie einmal; wer sie später ändert, legt neue Passkeys an.
- Docker mit Compose oder ein Kubernetes-Cluster mit Helm.

## Docker Compose

Dateien: [`deploy/compose`](https://github.com/NerdySoftPaw/finanzbear/tree/main/deploy/compose).

=== "Mit eigenem Reverse-Proxy"

    Traefik, nginx, Caddy, Cloudflare Tunnel …

    ```sh
    mkdir finanzbear && cd finanzbear
    curl -fsSLO https://raw.githubusercontent.com/NerdySoftPaw/finanzbear/main/deploy/compose/compose.yaml
    curl -fsSL -o .env https://raw.githubusercontent.com/NerdySoftPaw/finanzbear/main/deploy/compose/.env.example
    # .env bearbeiten: PUBLIC_URL=https://finanzbear.example.com (und was ihr sonst braucht)
    docker compose up -d
    ```

    Den Proxy auf `127.0.0.1:8080` zeigen lassen. WebSockets (`/api/plans/*/ws`) müssen
    durchgereicht werden.

=== "Ohne Proxy (Caddy)"

    `compose.caddy.yaml` stellt Caddy davor, der das Zertifikat selbst von Let's Encrypt holt.
    Ports 80 und 443 müssen erreichbar sein, DNS der Domain muss auf den Rechner zeigen.
    In `.env` `DOMAIN` und `PUBLIC_URL` setzen, dann:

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

OIDC, ein vorhandenes Secret für API-Schlüssel, Speicher und Ressourcen: siehe
[`values.yaml`](https://github.com/NerdySoftPaw/finanzbear/blob/main/deploy/helm/finanzbear-server/values.yaml). Das Chart läuft
immer mit einer Replica und der Strategie `Recreate` (SQLite hat einen Schreiber) und behält
das Volume, wenn das Release entfernt wird.

## Erstes Konto

Solange der Server kein Konto hat, schreibt er bei jedem Start einen Einrichtungslink ins Log
(24 Stunden gültig):

```sh
docker compose logs finanzbear | grep -A1 "Noch kein Konto"
# Kubernetes: kubectl -n finanzbear logs deploy/finanzbear-finanzbear-server | grep -A1 "Noch kein Konto"
```

Öffnen, E-Mail und Namen eingeben, Passkey anlegen. Danach weitere Personen einladen: in der
Web-App oder der App unter *Einstellungen → Zugriff auf diesen Plan* die E-Mail-Adresse
eingeben und den Einladungslink weitergeben (7 Tage gültig, einmal nutzbar).

In der iPhone-/Mac-App *Eigener Sync-Server* wählen, eure `PUBLIC_URL` eintragen und anmelden.
Passkeys aus Safari sind über den iCloud-Schlüsselbund auch in der App verfügbar.

## Optionale Funktionen

| Funktion | Einstellung |
|---|---|
| Push-Erinnerungen im Browser/PWA | funktioniert sofort (der Server erzeugt seinen eigenen Schlüssel) |
| Belege und Verträge auslesen | `OPENAI_API_KEY` (jede OpenAI-kompatible API über `OPENAI_BASE_URL`) |
| Spritpreise | `TANKERKOENIG_API_KEY` |
| Dokumente in Paperless-ngx | `PAPERLESS_URL`, `PAPERLESS_TOKEN`, `PAPERLESS_PUBLIC_URL` |
| Bankabruf (Enable Banking) | `BANK_KEY_SECRET` – siehe [Enable Banking](enable-banking.md) |
| FinTS-Abruf durch den Server | `FINTS_PRODUCT_ID` – siehe [FinTS](fints.md) |

Alle Einstellungen: [Konfiguration](configuration.md).

!!! note "Grenzen beim Selbsthosten"
    Push an die App aus dem App Store braucht Apples Schlüssel des App-Entwicklers und
    funktioniert nur mit app.finanzbear.de; Web-Push funktioniert überall. Kontoauszüge lassen
    sich immer importieren (CAMT, MT940, CSV), auch per „Teilen“ an die App.
