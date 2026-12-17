// Texts of the onboarding tours. Ids are stored per user on the server once seen.
import type { TourStep } from "./Tour";

export const WELCOME = "welcome";

/** Main tour after the welcome slides (overview and header). */
export const MAIN: TourStep[] = [
  {
    target: "plan",
    tab: "overview",
    title: "Dein Plan",
    body: <p>Hier wechselst du zwischen Plänen, legst neue an oder benennst sie um. Wer Mitglied eines Plans ist, sieht jede Änderung sofort – live.</p>,
  },
  {
    target: "tabs",
    title: "Die Bereiche",
    body: (
      <p>
        <strong>Start</strong>, <strong>Konten</strong>, <strong>Fixkosten</strong> (Kosten &amp; Einkommen) und <strong>Planen</strong> (Vorhersage, Kredite, Sparen,
        Auswertung). Alles Weitere – Auslagen, Tanken, Einstellungen – steht unter <strong>Mehr</strong>.
      </p>
    ),
  },
  {
    target: "hero",
    tab: "overview",
    title: "Frei verfügbar",
    body: (
      <p>
        Was dir diesen Monat nach Gemeinschaftskonto, eigenen Kosten, Raten und Sparen bleibt. Oben wechselst du zu den anderen Personen, „Gemeinsam“ oder dem ganzen
        Haushalt. Wer du bist, stellst du unter Einstellungen ein.
      </p>
    ),
  },
  {
    target: "todo",
    title: "Zu tun",
    body: <p>Offene Buchungen, die Überweisung aufs Gemeinschaftskonto, der Monatsabschluss, Auslagen – alles, was gerade ansteht, mit einem Tipp erledigt.</p>,
  },
  {
    target: "quick-add",
    title: "Schnell erfassen",
    body: (
      <p>
        Das <strong>+</strong> öffnet das Schnellmenü: Ausgabe, Auslage, Einnahme, Sparen, Überweisung erledigt, <strong>Beleg fotografieren</strong> und
        Kontoauszug. In Kosten, Einkommen, Sparen und Auslagen startet es direkt das Passende – lang drücken öffnet dort das Menü.
      </p>
    ),
  },
  {
    target: "actions",
    title: "Sync & Excel",
    body: (
      <p>
        Der Punkt zeigt, ob du live verbunden bist. Ohne Netz arbeitest du einfach weiter – alles wird nachgeholt. <strong>Excel</strong> exportiert den kompletten Plan
        mit Formeln.
      </p>
    ),
  },
  {
    title: "Fertig – viel Spaß wünscht Taler!",
    pose: "celebrate",
    body: (
      <p>
        Die Tour kannst du jederzeit über das Plan-Menü oben links neu starten. Erinnerungen aufs Handy oder den Desktop richtest du unter <strong>Einstellungen</strong> ein.
      </p>
    ),
  },
];

/** Short tips on the first visit of a tab. */
export const TAB_TOURS: Record<string, TourStep[]> = {
  costs: [
    {
      target: "entry-add",
      pose: "think",
      title: "Kosten",
      body: <p>Laufende Kosten (Miete, Versicherungen, Abos) mit Intervall und Startdatum – oder einmalige Ausgaben. Jede Zeile gehört einer Person oder „Gemeinsam“.</p>,
    },
    {
      target: "import",
      title: "Kontoauszug",
      body: <p>Eine CSV deiner Bank findet regelmäßige Zahlungen automatisch oder gleicht sie mit dem Plan ab. Die Datei wird nur auf deinem Gerät ausgewertet.</p>,
    },
    {
      target: "entry-details",
      title: "Dokumente & Fristen",
      body: <p>Hier hängst du Verträge aus Paperless an. „Auslesen“ füllt Kündigungsfrist, Laufzeit & Co. automatisch aus – du bekommst rechtzeitig eine Erinnerung.</p>,
    },
  ],
  incomes: [
    {
      target: "entry-add",
      pose: "think",
      title: "Einkommen",
      body: <p>Gehälter, Nebenjobs, Kindergeld (→ Gemeinsam). Das Verhältnis der Einkommen bestimmt, wer welchen Anteil an den gemeinsamen Kosten trägt.</p>,
    },
  ],
  debts: [
    {
      target: "debt-add",
      pose: "think",
      title: "Kredite & Raten",
      body: <p>Bankkredite, Klarna/PayPal-Raten, „später bezahlen“. Laufende Ratenzahlungen trägst du einfach mit Restbetrag und Rate ein.</p>,
    },
    {
      target: "debt-card",
      title: "Zahlungsplan",
      body: (
        <p>
          Aufklappen zeigt jede Rate: verschieben, als bezahlt markieren – und <strong>Sondertilgung simulieren</strong>: wie viel Zinsen und Zeit sie spart.
        </p>
      ),
    },
    {
      target: "payoff",
      title: "Schneller schuldenfrei",
      body: <p>Der Abbauplan vergleicht Lawine (teuerster Zins zuerst) und Schneeball (kleinste Schuld zuerst) mit einem Zusatzbetrag pro Monat.</p>,
    },
  ],
  savings: [
    {
      target: "saving-add",
      pose: "think",
      title: "Sparen",
      body: <p>Sparkonten pro Person oder gemeinsam – mit Sparrate, Zinsen und Ziel. finanzbear rechnet aus, wann das Ziel erreicht ist.</p>,
    },
    {
      target: "saving-card",
      title: "Ein- und Auszahlungen",
      body: <p>Bonus eingezahlt, Reparatur bezahlt? Hier buchen – oder den Stand laut Bank aktualisieren.</p>,
    },
  ],
  expenses: [
    {
      target: "expense-add",
      pose: "think",
      title: "Auslagen",
      body: <p>Wer hat was für wen bezahlt? Aufteilen nach Einkommen, zu gleichen Teilen oder individuell.</p>,
    },
    {
      target: "ledger",
      title: "Wer schuldet wem",
      body: <p>Der Saldo zeigt die wenigsten Überweisungen, die alles ausgleichen. Danach „Ausgeglichen ✓“ – erledigt.</p>,
    },
  ],
  fuel: [
    {
      target: "fuel-add",
      pose: "think",
      title: "Tanken",
      body: <p>Hier legst du Tankkarten (z. B. Hoyer Card) mit Limit und Abbuchungstag an – und eure Fahrzeuge mit ihrem Kraftstoff.</p>,
    },
    {
      target: "fuel-cards",
      title: "Deine Tankkarte",
      body: (
        <p>
          Die Kachel zeigt, was diesen Monat schon auf der Karte ist und wie viel vom Limit frei bleibt. Alles eines Monats wird gesammelt im Folgemonat
          abgebucht. Antippen zeigt die einzelnen Tankvorgänge.
        </p>
      ),
    },
    {
      target: "fuel-map",
      title: "Wo getankt",
      body: <p>Jeder Punkt ist eine Tankstelle, die Farbe zeigt das Fahrzeug, die Größe wie oft. Darunter: welche Tankstelle im Schnitt am günstigsten war.</p>,
    },
    {
      target: "quick-add",
      title: "Getankt?",
      body: <p>Über das + in Sekunden eingetragen: Tankstelle in der Nähe mit aktuellem Preis – oder einfach den Lieferschein auslesen lassen.</p>,
    },
  ],
  accounts: [
    {
      target: "accounts",
      pose: "coins",
      title: "Konten",
      body: (
        <p>
          Ein Girokonto pro Person und das Gemeinschaftskonto. Trag einmal den Kontostand aus der Banking-App ein – ab da rechnet finanzbear jede fällige Zahlung
          mit und zeigt den Stand von heute und zum Monatsende.
        </p>
      ),
    },
    {
      target: "bookings",
      title: "Buchungen",
      body: (
        <p>
          Alles, was abgegangen oder eingegangen ist: laut Plan, aus dem Kontoauszug oder von dir eingetragen. Ein Kontoauszug ersetzt in seinem Zeitraum den Plan –
          so stimmt der Kontostand auf den Cent.
        </p>
      ),
    },
  ],
  settings: [
    {
      target: "persons",
      pose: "think",
      title: "Personen",
      body: <p>Die Personen des Haushalts. Unter „Ich bin“ ordnest du dich einer Person zu – das bestimmt deine Startansicht und deine Erinnerungen.</p>,
    },
    {
      target: "notifications",
      title: "Erinnerungen",
      body: <p>Push aufs Handy oder den Desktop: fällige Raten, seltene Kosten, die monatliche Überweisung und Sparziele.</p>,
    },
    {
      target: "members",
      title: "Mitglieder",
      body: <p>Lade weitere Personen per E-Mail in den Plan ein – sie sehen und bearbeiten alles live mit.</p>,
    },
  ],
};

/**
 * "Neu in finanzbear": shown once to users who already know the app. New users get
 * them marked as seen with the welcome tour. Newest last.
 */
export const WHATS_NEW: { id: string; steps: TourStep[] }[] = [
  {
    id: "new:0.2.8",
    steps: [
      {
        title: "Neu: Verträge, Dokumente & Kontoabgleich",
        pose: "celebrate",
        body: (
          <ul>
            <li>Verträge aus Paperless an Kosten, Kredite und Sparkonten hängen</li>
            <li>„Auslesen“ übernimmt Fristen, Sondertilgung & Co. aus dem Vertrag</li>
            <li>Kontoauszug abgleichen: wurde alles bezahlt?</li>
          </ul>
        ),
      },
      { target: "reconcile", tab: "overview", title: "Kontoabgleich", body: <p>Hier startest du den Abgleich und siehst, was im Stichmonat fehlt.</p> },
    ],
  },
  {
    id: "new:0.2.17",
    steps: [
      {
        target: "tab-fuel",
        pose: "celebrate",
        title: "Neu: Karte beim Tanken",
        body: <p>Im Bereich „Tanken“ siehst du jetzt auf einer Karte, welches Auto wo getankt hat – und wo es im Schnitt am günstigsten war.</p>,
      },
    ],
  },
  {
    id: "new:0.2.14",
    steps: [
      {
        target: "tab-fuel",
        pose: "celebrate",
        title: "Neu: Tanken",
        body: <p>Tankkarten wie die Hoyer Card mit Limit, Fahrzeuge und jeder Tankvorgang – gesammelt als eine Abbuchung im Folgemonat.</p>,
      },
    ],
  },
  {
    id: "new:0.2.13",
    steps: [
      {
        target: "quick-add",
        pose: "celebrate",
        title: "Neu: Das + kann jetzt mehr",
        body: (
          <p>
            Ausgabe, Auslage, Einnahme, Sparen, Überweisung erledigt – und <strong>Beleg fotografieren</strong>: Taler liest Betrag, Datum und Händler aus und legt den
            Beleg in Paperless ab. Lang drücken = zuletzt genutzte Aktion.
          </p>
        ),
      },
    ],
  },
  {
    id: "new:0.2.28",
    steps: [
      {
        target: "tab-accounts",
        pose: "celebrate",
        title: "Neu: Konten & Buchungen",
        body: <p>Kontostand pro Konto in Echtzeit und eine Liste aller durchgeführten Buchungen – aus dem Plan, dem Kontoauszug oder von Hand.</p>,
      },
    ],
  },
  {
    id: "new:0.2.29",
    steps: [
      {
        target: "accounts",
        tab: "accounts",
        pose: "celebrate",
        title: "Neu: Konto mit der Bank verbinden",
        body: <p>Über ✎ am Konto → „Mit Bank verbinden“ holt finanzbear Kontostand und Buchungen mehrmals täglich direkt von der Bank – und hakt geplante Zahlungen automatisch ab.</p>,
      },
    ],
  },
  {
    id: "new:0.2.30",
    steps: [
      {
        target: "bookings",
        tab: "accounts",
        pose: "think",
        title: "Neu: Taler ordnet zu",
        body: <p>Buchungen, die finanzbear nicht sicher zuordnen kann? „Taler ordnet zu“ schlägt passende geplante Zahlungen vor – du bestätigst, was stimmt.</p>,
      },
    ],
  },
  {
    id: "new:0.2.40",
    steps: [
      {
        target: "accounts",
        tab: "accounts",
        pose: "celebrate",
        title: "Neu: Ist vs. Plan & mehr",
        body: (
          <ul>
            <li>„Ist vs. Plan“: was laut Bank wirklich pro Kategorie rausging – Taler sortiert ein</li>
            <li>„Neu erkannt“: neue Abos und regelmäßige Zahlungen aus den Bankdaten</li>
            <li>Eingang aufs Gemeinschaftskonto antippen → „Überweisung von …“</li>
            <li>Monatsrückblick und Erinnerung an die Bankfreigabe per Push</li>
          </ul>
        ),
      },
    ],
  },
  {
    id: "new:0.2.41",
    steps: [
      {
        target: "accounts",
        tab: "accounts",
        pose: "celebrate",
        title: "Neu: Prognose, Belege & Steuer",
        body: (
          <ul>
            <li>Kontostand-Prognose für 60 Tage – mit Warnung, wenn ein Konto ins Minus läuft</li>
            <li>Taler meldet Preiserhöhungen und schlägt Auslagen vor</li>
            <li>Belege aus Paperless direkt an der Buchung</li>
            <li>Jahr: steuerlich interessante Buchungen und CSV-Export</li>
          </ul>
        ),
      },
    ],
  },
  {
    id: "new:0.2.42",
    steps: [
      {
        target: "new-recurring",
        tab: "accounts",
        pose: "think",
        title: "Taler passt jetzt mit auf",
        body: (
          <ul>
            <li>Budget läuft zu schnell, doppelte oder ungewöhnliche Abbuchungen</li>
            <li>Abo nicht mehr abgebucht, Gehalt anders als im Plan, Tankkarte stimmt nicht, Rückerstattungen</li>
            <li>Prognose rechnet die üblichen Ausgaben ohne Plan mit ein</li>
            <li>Übersicht: Rücklage für seltene Zahlungen und Sparziele im echten Tempo · sonntags ein Wochenrückblick per Push</li>
          </ul>
        ),
      },
    ],
  },
  {
    id: "new:0.3.0",
    steps: [
      {
        target: "tabs",
        pose: "celebrate",
        title: "Neu: übersichtlicheres Layout",
        body: (
          <ul>
            <li>Start: frei verfügbar für dich, Zu tun, Demnächst und alle Konten</li>
            <li>Fixkosten: Kosten und Einkommen zusammen, nach Kategorie gruppiert</li>
            <li>Planen: Vorhersage, Kredite, Sparen, Auswertung und Planspiel</li>
            <li>Mehr: Auslagen, Tanken und Einstellungen (dort auch „Ich bin“)</li>
          </ul>
        ),
      },
    ],
  },
];
