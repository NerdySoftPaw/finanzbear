# Bankabruf – Überblick

finanzbear holt Kontostand und Buchungen auf zwei Wegen automatisch von der Bank. In der App
unter *Konten → Bank verbinden* suchst du nach Name oder Bankleitzahl – die App wählt den Weg
selbst.

| | [FinTS](fints.md) | [Enable Banking](enable-banking.md) |
|---|---|---|
| **Für** | Deutsche Banken: Sparkassen, Volksbanken, DKB, ING, Comdirect … | PayPal, Revolut, Volkswagen Bank, N26, Trade Republic, C24 … |
| **Kosten** | kostenlos | kostenlos (eigene Anwendung im eingeschränkten Modus) |
| **Voraussetzung** | nur Online-Banking-Zugang | eigene Enable-Banking-Anwendung ([Anleitung](enable-banking.md)) |
| **Wo** | iPhone-/Mac-App; optional vom Server abgerufen | Server oder App |
| **Abruf** | bei offener App, mit Server-Abruf stündlich 6–23 Uhr | mit Server mehrmals täglich, ohne Server beim Öffnen der App |
| **Freigabe** | TAN beim Einrichten, danach je nach Bank alle 90–180 Tage | Freigabe bei der Bank, gilt bis zu 180 Tage |
| **Web-App** | nur Anzeige (Server-Abruf) | ja |

Steht eine Bank in beiden Listen, nimmt die App FinTS. Banken ohne Schnittstelle – viele
Kreditkarten wie American Express Deutschland, Advanzia oder Hanseatic – gehen per
Kontoauszug-Import (CSV, CAMT, MT940), auch per „Teilen“ aus der Banking-App.

## Mehrere Geräte

Die abgerufenen Buchungen landen im Plan und kommen per Sync auf alle Geräte. Wo die
Verbindung selbst liegt, hängt vom Weg ab:

| | mit Sync-Server | ohne Server (lokaler Modus) |
|---|---|---|
| **Enable Banking** | auf dem Server, für alle Geräte und die Web-App | nur auf diesem Gerät |
| **FinTS** | auf dem Gerät, auf dem sie eingerichtet wurde – oder nach „Auf Server-Abruf umstellen“ auf dem Server | nur auf diesem Gerät |

Doppelte Buchungen entstehen nicht: finanzbear gleicht neue Buchungen nach Konto, Tag und
Betrag mit allem ab, was schon im Plan steht – egal ob aus FinTS, Enable Banking oder einem
Kontoauszug.

## Was liegt wo?

- **Bank-PIN (FinTS):** im Schlüsselbund des Geräts („nur dieses Gerät“). Nur nach „Auf
  Server-Abruf umstellen“ zusätzlich verschlüsselt auf eurem Server – „Zurück auf dieses Gerät“
  löscht sie dort.
- **Enable-Banking-Schlüssel:** verschlüsselt auf eurem Server bzw. ohne Server im
  Schlüsselbund. Angezeigt wird er nach dem Speichern nie wieder.
- **Bank-Zugangsdaten bei Enable Banking:** gibst du nur bei deiner Bank ein; finanzbear sieht
  sie nie.
