# Bank access with your own Enable Banking application

With this guide finanzbear fetches balances and bookings automatically from banks that are
only reachable through the PSD2 interface – for example PayPal, Revolut, Volkswagen Bank, N26,
Trade Republic and C24.

Classic German banks such as Sparkassen, Volksbanken, DKB, ING or Comdirect don't need this:
the iOS/macOS app connects them directly via **FinTS**. Under *Konten → Bank verbinden* you
just search by name or bank code, and the app picks the way – FinTS if the bank is in the
FinTS list, Enable Banking otherwise.

## Why your own application?

finanzbear is not a licensed account information service. Enable Banking, however, lets anyone
run their own application for free in **restricted mode**. It may then only fetch the accounts
you linked to it yourself, and only for personal use. That's why you store your own
application in finanzbear ("bring your own key").

The application costs nothing. Neither finanzbear nor the server ever sees your bank login –
you always sign in at your bank directly.

## 1. Create an Enable Banking account

1. Sign up at <https://enablebanking.com> and log in to the **Control Panel**.
2. Set up two-factor authentication (MFA) under *Profile*. Applications are then usually
   activated without a manual review.

## 2. Register an application

1. In the Control Panel open *API applications* → *Register new application*.
2. Choose **Environment: Production**.
3. Enter a name, e.g. "finanzbear private", plus description, e-mail and links to a privacy
   policy and terms. For personal use your own details or the pages of your finanzbear instance
   are enough.
4. **Redirect URLs**: enter the address finanzbear shows under *Mehr → Einstellungen →
   Bankzugang*, e.g. `https://app.finanzbear.de/api/bank/callback`. If you use the app without
   a server (local mode), also add `https://finanzbear.de/bank/return`.
5. Keep the default for the private key: it is generated in the browser and downloaded as
   `<App-ID>.pem`. **Keep it safe, e.g. in your password manager.** Enable Banking doesn't
   store it.
6. Submit. The application gets an **app ID** (UUID) and starts as *Inactive*.

## 3. Link your accounts (activates the application)

1. On the application choose **Link accounts** or *Activate by linking accounts*.
2. Pick your bank, sign in there and approve access.
3. Repeat for every bank finanzbear should fetch.

The application is now **Active (Restricted)**. That is intended: it may only fetch these
linked accounts. An account not linked here is not handed out to finanzbear later either.

## 4. Store it in finanzbear

1. Open *Mehr → Einstellungen → Bankzugang (Enable Banking)*.
2. Enter the **app ID**.
3. Choose the `.pem` file or paste its content.
4. **Prüfen & speichern**: finanzbear makes a test call to Enable Banking. Only if it works is
   the key stored, encrypted. It is never shown again.

**Without a server (local mode of the iOS/macOS app):** store the application under
*Konten → Bankverbindungen (Enable Banking)*. The key stays in the device's keychain and the
app talks to Enable Banking directly. The application needs the redirect URL
`https://finanzbear.de/bank/return`. Fetching happens when the app opens, at most every
6 hours, or right away with "Jetzt abrufen".

## 5. Connect an account

In finanzbear open the account → *Bankverbindung* → *Mit Bank verbinden* → choose country and
bank → sign in at the bank. finanzbear then fetches balance and bookings several times a day.

## Good to know

- **Several devices, FinTS, what is stored where:** see [Bank access – overview](banking.md)
  and [FinTS](fints.md).
- **How long the approval lasts:** banks usually allow 90 to 180 days. Afterwards finanzbear
  shows "Freigabe der Bank abgelaufen" and you connect once more.
- **Shared plans:** a connection always fetches with the key of the person who created it. If
  you remove your key, your connections pause until you store one again.
- **Credit cards:** whether a bank includes the credit card is up to the bank. Providers
  without an interface (e.g. American Express Germany, Advanzia, Hanseatic) only work through
  statement import (CSV, CAMT, MT940).
- **Lost the key:** create a new application or key at Enable Banking, link the accounts again
  and choose *Ersetzen* in finanzbear.

## For operators of their own instance

The server needs `BANK_KEY_SECRET` (32 random bytes, base64: `openssl rand -base64 32`). It
encrypts the users' keys with it (AES-256-GCM). Without it bank access is off. If it changes,
everyone enters their key again.
