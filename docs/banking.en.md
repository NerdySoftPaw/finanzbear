# Bank access – overview

finanzbear fetches balances and bookings from the bank in two ways. In the app, under
*Konten → Bank verbinden*, search by name or bank code (BLZ) – the app picks the way itself.

| | [FinTS](fints.md) | [Enable Banking](enable-banking.md) |
|---|---|---|
| **For** | German banks: Sparkassen, Volksbanken, DKB, ING, Comdirect … | PayPal, Revolut, Volkswagen Bank, N26, Trade Republic, C24 … |
| **Cost** | free | free (own application in restricted mode) |
| **Needs** | just online banking access | your own Enable Banking application ([guide](enable-banking.md)) |
| **Where** | iPhone/Mac app; optionally fetched by the server | server or app |
| **Fetching** | while the app is open; with server fetching hourly 6–23 h | with a server several times a day, without one when the app opens |
| **Approval** | TAN when setting up, then every 90–180 days depending on the bank | approval at the bank, valid up to 180 days |
| **Web app** | display only (server fetching) | yes |

If a bank is in both lists, the app takes FinTS. Banks without an interface – many credit
cards such as American Express Germany, Advanzia or Hanseatic – work through statement import
(CSV, CAMT, MT940), also by sharing from the banking app.

## Several devices

Fetched bookings land in the plan and reach every device through sync. Where the connection
itself lives depends on the way:

| | with a sync server | without a server (local mode) |
|---|---|---|
| **Enable Banking** | on the server, for all devices and the web app | on this device only |
| **FinTS** | on the device where it was set up – or, after "Auf Server-Abruf umstellen", on the server | on this device only |

There are no duplicate bookings: finanzbear compares new bookings by account, day and amount
with everything already in the plan – from FinTS, Enable Banking or a statement file.

## What is stored where?

- **Bank PIN (FinTS):** in the device's keychain ("this device only"). Only after "Auf
  Server-Abruf umstellen" also encrypted on your server – "Zurück auf dieses Gerät" deletes it
  there.
- **Enable Banking key:** encrypted on your server, or in the keychain without a server. It is
  never shown again after saving.
- **Bank login with Enable Banking:** you only enter it at your bank; finanzbear never sees it.
