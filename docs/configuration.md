# Konfiguration

Der Server wird über Umgebungsvariablen eingestellt – bei Docker Compose in der `.env`, bei
Helm über `values.yaml` bzw. ein vorhandenes Secret. Geheimnisse (Schlüssel, Tokens) gehören
in ein Secret, nicht ins Repository.

## Grundlagen

| Variable | Bedeutung |
|---|---|
| `PUBLIC_URL` | Öffentliche Adresse, z. B. `https://finanzbear.example` – muss mit `https://` beginnen (Ausnahme `http://localhost`) |
| `BIND` | Adresse und Port, Standard `0.0.0.0:8080` |
| `DATABASE_PATH` | SQLite-Datei, Standard `./finanzbear.db` (im Image `/data/finanzbear.db`) |
| `OPERATOR_NAME` / `CONTACT_EMAIL` | Betreiber und Kontakt für Datenschutz- und „Kein Zugang“-Seite |
| `TZ_NAME` | Zeitzone für Erinnerungen und Abrufzeiten, Standard `Europe/Berlin` |
| `REMINDER_HOUR` | Stunde, zu der Erinnerungen rausgehen, Standard `7` |
| `CORS_ORIGINS` | Erlaubte fremde Origins (Standard: keine; die App sendet keinen Origin) |
| `COOKIE_SECURE` | `false` nur für lokales HTTP |
| `DEV_LOGIN` | `true` = Anmeldung nur mit E-Mail – **nur für lokale Entwicklung!** |

## Anmeldung über OIDC (optional)

| Variable | Bedeutung |
|---|---|
| `OIDC_ISSUER` / `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` | OpenID-Connect-Provider neben Passkeys (Authentik, Keycloak, Pocket ID, Auth0 …). Redirect-URI `<PUBLIC_URL>/auth/oidc/callback`, Scopes `openid email profile`; das Secret darf bei einem öffentlichen Client (PKCE) leer sein |
| `OIDC_NAME` | Text auf dem Knopf „Mit … anmelden“, Standard `Single Sign-on` |
| `OIDC_ALLOW_SIGNUP` | `true` = jeder, den der Provider durchlässt, bekommt ein Konto (Standard: nur bekannte oder eingeladene Adressen) |
| `OIDC_REQUIRE_VERIFIED_EMAIL` | `false` = E-Mail des Providers auch ohne `email_verified` vertrauen (z. B. Authentik) |

Mehr dazu: [Anmeldung](login.md).

## Push

| Variable | Bedeutung |
|---|---|
| `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | Web-Push. Ohne Angabe erzeugt der Server beim ersten Start einen eigenen Schlüssel und legt ihn in der Datenbank ab |
| `APNS_KEY` / `APNS_KEY_ID` / `APNS_TEAM_ID` / `APNS_TOPIC` | Push an die native App – nur mit dem Schlüssel des App-Entwicklers |

## Bankabruf

| Variable | Bedeutung |
|---|---|
| `BANK_KEY_SECRET` | Schaltet den Bankabruf ein. 32 zufällige Bytes, base64 (`openssl rand -base64 32`). Damit verschlüsselt der Server die Enable-Banking-Schlüssel der Nutzer und FinTS-Zugangsdaten (AES-256-GCM). Geht er verloren oder ändert sich, müssen alle ihre Schlüssel neu eintragen und FinTS-Verbindungen neu übergeben |
| `FINTS_PRODUCT_ID` | FinTS-Abruf durch den Server (braucht `BANK_KEY_SECRET`): eure **eigene** Produktregistrierung bei der Deutschen Kreditwirtschaft. Nie in Code oder ein öffentliches Image schreiben. Siehe [FinTS](fints.md) |
| `ENABLEBANKING_URL` / `TANKERKOENIG_URL` / `WEB_DIR` | Nur für Tests und Entwicklung |

## Weitere Dienste (optional)

| Variable | Bedeutung |
|---|---|
| `OPENAI_API_KEY` / `OPENAI_MODEL` / `OPENAI_BASE_URL` | Verträge, Belege und Tankquittungen auslesen; jede OpenAI-kompatible API |
| `PAPERLESS_URL` / `PAPERLESS_PUBLIC_URL` / `PAPERLESS_TOKEN` / `PAPERLESS_TAG` | Dokumente in Paperless-ngx |
| `TANKERKOENIG_API_KEY` | Spritpreise (Tankerkönig) |
| `TILE_URL` / `TILE_CACHE_DIR` / `TILE_CACHE_MB` | Kartenkacheln für Tanken (werden vom Server zwischengespeichert) |
| `NOMINATIM_URL` | Adresssuche |
