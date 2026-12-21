# Sign-in

## Passkeys

The server has its own sign-in page (`/auth/login`, for the app `/auth/mobile`) – no passwords
and no open sign-up:

- A fresh server prints a **setup link** to its log (valid 24 hours, again after every restart
  while there is no account). It creates the first account and its passkey.
- Further people get an **invite link**: inviting an e-mail address into a plan returns one to
  pass on. It is valid for 7 days and creates that person's account.
- Under *Einstellungen* everyone can add, rename and delete their own passkeys (the last one
  stays).

Passkeys are bound to the server's domain and need HTTPS.

!!! tip "Lost all passkeys?"
    Print an invite link for the account's e-mail address in the container and create a new
    passkey with it:

    ```sh
    docker compose exec finanzbear node /app/dist/main.js invite you@example.com
    ```

## Identity provider (OIDC, optional)

With `OIDC_ISSUER` set, the sign-in and invite pages also offer "Mit <OIDC_NAME> anmelden".

1. Create an OpenID Connect client at your provider (confidential, or public with PKCE),
   redirect URI `<PUBLIC_URL>/auth/oidc/callback`, scopes `openid email profile`.
2. Set `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` and `OIDC_NAME`.

The first time, the provider account is tied to: the invited account (when started from an
invite link), an account with the same verified e-mail, an open invite for that e-mail – or,
with `OIDC_ALLOW_SIGNUP=true`, a new account. Otherwise the person sees "Kein Zugang". Signed-in
people can link a provider account at `/auth/oidc/start?link=1`; the last way to sign in can't
be removed.

Authentik doesn't send `email_verified` by default – set `OIDC_REQUIRE_VERIFIED_EMAIL=false`.

## Sessions

After signing in the server issues its own sessions: an HttpOnly cookie (90 days, extended on
use) for browser and PWA, a bearer token in the keychain for the app. State-changing API calls
need the `x-finanzbear` header (CSRF protection).
