# Bankabruf mit eigener Enable-Banking-Anwendung

Mit dieser Anleitung holt finanzbear Kontostand und Buchungen automatisch von Banken, die nur
über die PSD2-Schnittstelle erreichbar sind. Dazu gehören zum Beispiel PayPal, Revolut,
Volkswagen Bank, N26, Trade Republic und C24.

Klassische deutsche Banken wie Sparkassen, Volksbanken, DKB, ING oder Comdirect brauchen das
nicht. Die verbindet die iOS-/macOS-App direkt per **FinTS**. Unter *Konten → Bank verbinden*
suchst du einfach nach Name oder Bankleitzahl, und die App wählt den Weg selbst: FinTS, wenn
die Bank in der FinTS-Liste steht, sonst Enable Banking.

## Warum eine eigene Anwendung?

finanzbear ist kein zugelassener Kontoinformationsdienst. Enable Banking erlaubt aber jedem,
eine eigene Anwendung kostenlos im **eingeschränkten Modus** zu betreiben. Die Anwendung darf
dann nur die Konten abrufen, die du selbst in ihr verknüpft hast, und nur für den privaten
Gebrauch. Genau dafür hinterlegst du in finanzbear deine eigene Anwendung („bring your own
key“).

Die Anwendung kostet dich nichts. finanzbear und der Server bekommen nie deine
Bank-Zugangsdaten zu sehen. Die Anmeldung läuft immer direkt bei deiner Bank.

## 1. Konto bei Enable Banking anlegen

1. Auf <https://enablebanking.com> registrieren und im **Control Panel** anmelden.
2. Unter *Profile* die Zwei-Faktor-Anmeldung (MFA) einrichten. Danach wird die Anwendung
   meist ohne manuelle Prüfung freigeschaltet.

## 2. Anwendung registrieren

1. Im Control Panel *API applications* → *Register new application* öffnen.
2. **Environment: Production** wählen.
3. Name eintragen, zum Beispiel „finanzbear privat“, dazu Beschreibung, E-Mail sowie Links zur
   Datenschutzerklärung und zu den Nutzungsbedingungen. Für den privaten Gebrauch genügen deine
   eigenen Angaben bzw. die Seiten deiner finanzbear-Instanz.
4. **Redirect URLs**: Hier gehört die Adresse hinein, die finanzbear unter *Mehr → Einstellungen
   → Bankzugang* anzeigt, zum Beispiel `https://app.finanzbear.de/api/bank/callback`. Nutzt du
   die App ohne Server (lokaler Modus), trägst du zusätzlich
   `https://finanzbear.de/bank/return` ein.
5. Beim privaten Schlüssel die Voreinstellung lassen: Er wird im Browser erzeugt und
   heruntergeladen. Die Datei heißt `<App-ID>.pem`. **Bewahre sie gut auf, zum Beispiel in
   deinem Passwortmanager.** Enable Banking speichert sie nicht.
6. Absenden. Die Anwendung bekommt eine **App-ID** (UUID) und steht zunächst auf *Inactive*.

## 3. Eigene Konten verknüpfen (aktiviert die Anwendung)

1. Bei der Anwendung **Link accounts** bzw. *Activate by linking accounts* wählen.
2. Bank auswählen, dort anmelden und den Zugriff freigeben.
3. Für jede Bank wiederholen, die finanzbear abrufen soll.

Danach steht die Anwendung auf **Active (Restricted)**. Das ist so gewollt: Sie darf nur diese
verknüpften Konten abrufen. Ein Konto, das hier nicht verknüpft ist, gibt Enable Banking auch
später in finanzbear nicht heraus.

## 4. In finanzbear hinterlegen

1. *Mehr → Einstellungen → Bankzugang (Enable Banking)* öffnen.
2. **App-ID** eintragen.
3. Die `.pem`-Datei auswählen oder ihren Inhalt einfügen.
4. **Prüfen & speichern**: finanzbear macht einen Testabruf bei Enable Banking. Erst wenn der
   klappt, wird der Schlüssel verschlüsselt gespeichert. Angezeigt wird er danach nie wieder.

**Ohne Server (lokaler Modus der iOS-/macOS-App):** Hier hinterlegst du die Anwendung unter
*Konten → Bankverbindungen (Enable Banking)*. Der Schlüssel bleibt im Schlüsselbund des
Geräts, und die App spricht direkt mit Enable Banking. Als Redirect-URL braucht die Anwendung
dafür `https://finanzbear.de/bank/return`. Abgerufen wird beim Öffnen der App, höchstens alle
6 Stunden, oder sofort mit „Jetzt abrufen“.

## 5. Konto verbinden

In finanzbear das Konto öffnen → *Bankverbindung* → *Mit Bank verbinden* → Land und Bank
wählen → bei der Bank anmelden. Danach holt finanzbear Kontostand und Buchungen mehrmals
täglich ab.

## Gut zu wissen

- **Mehrere Geräte:** Die abgerufenen Buchungen landen im Plan und kommen per Sync auf alle
  Geräte. Wo die Verbindung selbst liegt, hängt vom Weg ab:

  | | mit Sync-Server | ohne Server (lokaler Modus) |
  |---|---|---|
  | **Enable Banking** | auf dem Server, für alle Geräte und die Web-App; der Server ruft mehrmals täglich ab | nur auf diesem Gerät, Abruf beim Öffnen der App |
  | **FinTS** | auf diesem Gerät, Abruf bei offener App – oder per **„Auf Server-Abruf umstellen“** auf dem Server: für alle Geräte und die Web-App sichtbar, Abruf stündlich 6–23 Uhr | nur auf diesem Gerät, Abruf bei offener App |

  Ohne Server-Abruf richtest du FinTS auf iPhone und Mac jeweils selbst ein; Zugangsdaten und
  PIN bleiben dann auf dem Gerät (PIN im Schlüsselbund, „nur dieses Gerät“). Mit Server-Abruf
  liegen Anmeldename und PIN verschlüsselt auf deinem Server – „Zurück auf dieses Gerät“
  löscht sie dort wieder. Verlangt die Bank eine Freigabe (pushTAN), bekommst du eine
  Push-Nachricht; eine TAN zum Eintippen kann der Server nicht geben, dann richtest du die
  Verbindung in der App neu ein.
- **Von Enable Banking zu FinTS:** Bei einer Enable-Banking-Verbindung einer deutschen Bank
  bietet die App „Auf FinTS umstellen“ (wischen oder lange drücken). Die Enable-Banking-
  Verbindung wird erst getrennt, wenn der erste FinTS-Abruf geklappt hat; schon vorhandene
  Buchungen werden nicht doppelt angelegt. Rufen zwei Geräte dieselbe Bank ab,
  entstehen keine doppelten Buchungen: finanzbear gleicht nach Datum und Betrag ab. Die
  Web-App kann kein FinTS.

- **Wie lange die Freigabe gilt:** Die Banken erlauben meist 90 bis 180 Tage. Danach zeigt
  finanzbear „Freigabe der Bank abgelaufen“, und du verbindest einmal neu.
- **Gemeinsame Pläne:** Eine Verbindung ruft immer mit dem Schlüssel der Person ab, die sie
  angelegt hat. Entfernst du deinen Schlüssel, bleiben deine Verbindungen stehen, bis du ihn
  wieder hinterlegst.
- **Kreditkarten:** Ob eine Bank die Kreditkarte mitliefert, entscheidet die Bank. Anbieter
  ohne Schnittstelle (z. B. American Express Deutschland, Advanzia, Hanseatic) gehen nur per
  Kontoauszug-Import (CSV, CAMT, MT940).
- **Schlüssel verloren:** In Enable Banking eine neue Anwendung anlegen bzw. einen neuen
  Schlüssel erzeugen, die Konten neu verknüpfen und in finanzbear *Ersetzen* wählen.

## Für Betreiber einer eigenen Instanz

Der Server braucht `BANK_KEY_SECRET` (32 zufällige Bytes, base64: `openssl rand -base64 32`).
Damit verschlüsselt er die Schlüssel der Nutzer (AES-256-GCM). Ohne die Variable ist der
Bankabruf aus. Ändert sich der Wert, müssen alle Nutzer ihren Schlüssel neu eintragen.
