# FinTS

Mit FinTS spricht finanzbear direkt mit deiner Bank – ohne Dienstleister dazwischen. Das
geht bei den meisten deutschen Banken (Sparkassen, Volksbanken, DKB, ING, Comdirect, Postbank …)
und kostet nichts. FinTS richtest du in der **iPhone- oder Mac-App** ein; die Web-App kann
kein FinTS.

## Einrichten

1. *Konten → Bank verbinden*, Bank nach Name oder Bankleitzahl suchen. Steht sie in der
   FinTS-Liste der Deutschen Kreditwirtschaft, sind Bankleitzahl und FinTS-Adresse schon
   ausgefüllt.
2. Anmeldename (Legitimations-ID) und PIN eingeben, optional die PIN im Schlüsselbund
   speichern.
3. TAN-Verfahren wählen und freigeben – bei pushTAN in der Banking-App.
4. Die Bankkonten den Konten in finanzbear zuordnen (bei passender IBAN schon erledigt) und
   speichern. Der erste Abruf läuft sofort.

Danach ruft die App ab, wenn sie offen ist, oder mit *Jetzt abrufen*.

## Vom Server abrufen lassen

Mit Sync-Server kann eine FinTS-Verbindung an den Server übergeben werden:
*Konten → Bankzugang (FinTS)* → **Auf Server-Abruf umstellen**.

- Der Server ruft dann **stündlich zwischen 6 und 23 Uhr** ab; das Gerät nicht mehr.
- Die Verbindung ist auf allen Geräten und in der Web-App (Einstellungen) sichtbar.
- Anmeldename und PIN liegen dafür **verschlüsselt auf eurem Server**. **Zurück auf dieses
  Gerät** löscht sie dort wieder.
- Will die Bank eine Freigabe: bei **pushTAN** bekommst du eine Push-Nachricht und der Server
  wartet einige Minuten. Eine TAN zum Eintippen kann der Server nicht geben – dann hält der
  Abruf an, und du richtest die Verbindung in der App neu ein.

## Von Enable Banking zu FinTS

Ist eine deutsche Bank noch über Enable Banking verbunden, bietet die App bei der Verbindung
**Auf FinTS umstellen** (wischen oder lange drücken). Das FinTS-Formular ist vorausgefüllt,
das Konto bleibt dasselbe. Die Enable-Banking-Verbindung wird erst getrennt, wenn der erste
FinTS-Abruf geklappt hat.

## „Banking-Programm nicht registriert“

FinTS-Programme müssen bei der Deutschen Kreditwirtschaft registriert sein. Neue
Registrierungen verteilt sie gesammelt an die Banken, und jede Bank übernimmt sie, wann sie
will – das dauert Tage bis Wochen. Bis dahin meldet die Bank „nicht registriert“; dann bleibt
es vorerst bei Enable Banking oder dem Kontoauszug-Import.

## Für Betreiber eines eigenen Servers

Der Server-Abruf braucht `BANK_KEY_SECRET` und eure **eigene** FinTS-Produktregistrierung als
`FINTS_PRODUCT_ID`. Die Registrierung ist kostenlos:
[fints.org → Produktregistrierung](https://www.fints.org/de/hersteller/produktregistrierung).
Die Nummer darf nicht veröffentlicht werden – setzt sie nur als Secret, nie in Code, Repository
oder ein öffentliches Image. Ohne `FINTS_PRODUCT_ID` funktioniert FinTS weiter in der App, nur
nicht auf dem Server.
