# Anmeldung

## Passkeys

Der Server hat eine eigene Anmeldeseite (`/auth/login`, für die App `/auth/mobile`) – ohne
Passwörter und ohne offene Registrierung:

- Ein frischer Server schreibt einen **Einrichtungslink** ins Log (24 Stunden gültig, nach
  jedem Neustart wieder, solange es kein Konto gibt). Damit entstehen das erste Konto und sein
  Passkey.
- Weitere Personen bekommen einen **Einladungslink**: Wer eine E-Mail-Adresse in einen Plan
  einlädt, erhält ihn und gibt ihn weiter. Er gilt 7 Tage und legt das Konto dieser Person an.
- Unter *Einstellungen* kann jeder eigene Passkeys hinzufügen, umbenennen und löschen (der
  letzte bleibt).

Passkeys sind an die Domain des Servers gebunden und brauchen HTTPS.

!!! tip "Alle Passkeys verloren?"
    Im Container einen Einladungslink für die Adresse des Kontos ausgeben lassen und damit
    einen neuen Passkey anlegen:

    ```sh
    docker compose exec finanzbear node /app/dist/main.js invite du@example.com
    ```

## Identity Provider (OIDC, optional)

Mit `OIDC_ISSUER` bieten Anmelde- und Einladungsseite zusätzlich „Mit <OIDC_NAME> anmelden“.

1. Beim Provider einen OpenID-Connect-Client anlegen (vertraulich oder öffentlich mit PKCE),
   Redirect-URI `<PUBLIC_URL>/auth/oidc/callback`, Scopes `openid email profile`.
2. `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` und `OIDC_NAME` setzen.

Das Provider-Konto wird beim ersten Mal verknüpft mit: dem eingeladenen Konto (wenn über einen
Einladungslink gestartet), einem Konto mit derselben bestätigten E-Mail, einer offenen
Einladung für diese E-Mail – oder mit `OIDC_ALLOW_SIGNUP=true` einem neuen Konto. Sonst sieht
die Person „Kein Zugang“. Angemeldete können ein Provider-Konto unter
`/auth/oidc/start?link=1` verknüpfen; der letzte Anmeldeweg lässt sich nicht entfernen.

Authentik sendet standardmäßig kein `email_verified` – dann `OIDC_REQUIRE_VERIFIED_EMAIL=false`.

## Sitzungen

Nach der Anmeldung vergibt der Server eigene Sitzungen: ein HttpOnly-Cookie (90 Tage,
verlängert sich bei Nutzung) für Browser und PWA, ein Bearer-Token im Schlüsselbund für die
App. Ändernde API-Aufrufe brauchen den Header `x-finanzbear` (CSRF-Schutz).
