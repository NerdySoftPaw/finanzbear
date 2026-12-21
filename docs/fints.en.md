# FinTS

With FinTS, finanzbear talks to your bank directly – no service provider in between. It works
with most German banks (Sparkassen, Volksbanken, DKB, ING, Comdirect, Postbank …) and costs
nothing. You set FinTS up in the **iPhone or Mac app**; the web app can't do FinTS.

## Setting up

1. *Konten → Bank verbinden*, search the bank by name or bank code (BLZ). If it is in the
   FinTS list of the Deutsche Kreditwirtschaft, bank code and FinTS address are filled in.
2. Enter your login name (Legitimations-ID) and PIN; optionally keep the PIN in the keychain.
3. Choose the TAN method and approve – with pushTAN in your banking app.
4. Map the bank accounts to accounts in finanzbear (already done when the IBAN matches) and
   save. The first fetch runs right away.

After that the app fetches while it is open, or with *Jetzt abrufen*.

## Letting the server fetch

With a sync server a FinTS connection can be handed to the server:
*Konten → Bankzugang (FinTS)* → **Auf Server-Abruf umstellen**.

- The server then fetches **hourly between 6 and 23 h**; the device no longer does.
- The connection is visible on all devices and in the web app (settings).
- For this, login name and PIN are stored **encrypted on your server**. **Zurück auf dieses
  Gerät** deletes them there again.
- If the bank wants an approval: with **pushTAN** you get a push notification and the server
  waits a few minutes. The server can't enter a TAN you type – then fetching stops and you set
  the connection up again in the app.

## From Enable Banking to FinTS

If a German bank is still connected through Enable Banking, the app offers **Auf FinTS
umstellen** on that connection (swipe or long-press). The FinTS form is prefilled and the
account stays the same. The Enable Banking connection ends only after the first FinTS fetch
worked.

## "Banking-Programm nicht registriert"

FinTS programs must be registered with the Deutsche Kreditwirtschaft. New registrations are
passed on to the banks in batches, and each bank adopts them when it wants – that takes days
to weeks. Until then the bank answers "not registered"; meanwhile Enable Banking or statement
import keep working.

## For operators of their own server

Server fetching needs `BANK_KEY_SECRET` and your **own** FinTS product registration as
`FINTS_PRODUCT_ID`. Registration is free:
[fints.org → Produktregistrierung](https://www.fints.org/de/hersteller/produktregistrierung).
The number must not be published – set it only as a secret, never in code, a repository or a
public image. Without `FINTS_PRODUCT_ID`, FinTS keeps working in the app, just not on the
server.
