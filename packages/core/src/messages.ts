// Texts the core produces (reminders, warnings, labels) in German and English, plus
// language-aware formatting for them. German output stays exactly as before (golden tests
// against the Rust reference). Functions take the language as last parameter, defaulting
// to the device's current one (i18n.getLang) – the server passes the recipient's.
import { getLang, register, t, type Lang } from "./i18n";
import { eur, fixed } from "./num";

const de = {
  // labels
  "interval.once": "einmalig",
  "interval.weekly": "wöchentlich",
  "interval.biweekly": "2-wöchentlich",
  "interval.monthly": "monatlich",
  "interval.bimonthly": "2-monatlich",
  "interval.quarterly": "quartalsweise",
  "interval.halfyearly": "halbjährlich",
  "interval.yearly": "jährlich",
  "debtKind.loan": "Kredit",
  "debtKind.installments": "Ratenzahlung",
  "debtKind.later": "Später bezahlen",
  "debtKind.once": "Einmalzahlung",
  "accountKind.giro": "Girokonto",
  "accountKind.credit": "Kreditkarte",
  "accountKind.paypal": "PayPal",
  "accountKind.savings": "Tagesgeld",
  "accountKind.depot": "Depot",
  "accountKind.cash": "Bargeld",
  "joint": "Gemeinsam",
  "jointAccount": "Gemeinschaftskonto",
  // dates
  "when.today": "heute",
  "when.tomorrow": "morgen",
  "when.in": "am {date} (in {n} Tagen)",
  // reminders
  "rem.debt.loan": "Kreditrate",
  "rem.debt.installments": "Rate",
  "rem.debt.other": "Zahlung",
  "rem.debt.title": "{what} {when}: {name}",
  "rem.debt.body": "{amount} an {provider} · {owner}",
  "rem.cost.title": "Fällig {when}: {name}",
  "rem.cost.body": "{amount} ({interval}) · {owner}",
  "rem.transfer.title": "Überweisung aufs Gemeinschaftskonto",
  "rem.transfer.body": "{name}: bitte {amount} überweisen{carry}.",
  "rem.transfer.carry": " (inkl. Vortrag {amount})",
  "rem.goal.reached.title": "Sparziel erreicht: {name} 🎉",
  "rem.goal.reached.body": "{balance} von {target} angespart.",
  "rem.goal.risk.title": "Sparziel in Gefahr: {name}",
  "rem.goal.risk.body": "Mit der aktuellen Rate wird {target} nicht rechtzeitig erreicht.{need}",
  "rem.goal.risk.need": " Nötig wären {amount} pro Monat.",
  "rem.notice.title": "Kündigungsfrist {when}: {name}",
  "rem.notice.body": "Vertragsende {end}. Kündigen bis {by}{renew}.",
  "rem.notice.renew": { one: ", sonst verlängert er sich um {count} Monat", other: ", sonst verlängert er sich um {count} Monate" },
  "rem.fixedRate.title": "Zinsbindung endet {when}: {name}",
  "rem.fixedRate.body": "Zeit, Anschlussfinanzierung oder Sondertilgung zu planen.",
  "rem.summary.short": "{name} fehlten {amount}",
  "rem.summary.ok": "Plan ist aufgegangen",
  "rem.summary.transferOk": "{name} ✓",
  "rem.summary.transferOpen": "{name} {amount} offen",
  "rem.summary.transferMissing": "{name} nicht eingetragen",
  "rem.summary.transfers": "Überweisungen: {list}",
  "rem.summary.over": "{category} {amount} drüber",
  "rem.summary.title": "Dein {month} in finanzbear",
  "rem.close.open": { one: "{count} Buchung offen", other: "{count} Buchungen offen" },
  "rem.close.deviations": { one: "{count} Betrag weicht ab", other: "{count} Beträge weichen ab" },
  "rem.close.missing": { one: "{count} Zahlung fehlt", other: "{count} Zahlungen fehlen" },
  "rem.close.title": "{month} abschließen",
  "rem.milestone.title": "{name} bald abbezahlt",
  "rem.milestone.body":
    "Letzte Rate {when} – ab {month} sind {amount} im Monat frei. Tipp: unter Kredite & Raten als Schneeball-Planspiel in den nächsten Kredit stecken.",
  "rem.transferChange.title": "Dauerauftrag anpassen",
  "rem.transferChange.body": "{name}: ab {month} {amount} statt {before} aufs Gemeinschaftskonto ({diff}).",
  "rem.alert.return": "Rücklastschrift",
  "rem.alert.dunning": "Mahnung",
  "rem.alert.collection": "Inkasso",
  "rem.alert.title": "Achtung: {what}",
  "rem.alert.reverted": "Rücklastschrift: {names} {amount} zurückgebucht – Zahlung nachholen.",
  "rem.alert.body": "{amount} {who} am {date} auf {account} – bitte prüfen, bevor weitere Kosten entstehen.",
  "rem.forecast.title": "{name} läuft ins Minus",
  "rem.forecast.body": "Laut Plan ab {from} im Minus – tiefster Stand {min} am {date}.",
  // warnings (compute, debt, refinance)
  "warn.extraOverAllowance": "{name}: Sondertilgungen {year} ({amount}) liegen über dem kostenlosen Rahmen ({limit} pro Jahr).",
  "warn.goalOffTrack": "Sparziel „{name}“ wird bis {date} nicht erreicht – nötig wären {amount} pro Monat.",
  "warn.budgetOver": "Budget „{category}“ überschritten: {spent} von {budget}.",
  "warn.noIncome": "Kein Einkommen eingetragen – Gemeinschaftskosten werden gleichmäßig verteilt.",
  "warn.personShort": "{name} fehlen {amount} im Monat.",
  "warn.debt": "{name}: {warning}",
  "debt.rateMissingRunning": "Bei laufenden Ratenzahlungen bitte die Rate angeben.",
  "debt.rateMissing": "Bitte eine Rate angeben.",
  "debt.rateBelowInterest": "Rate ({rate} €) deckt nicht einmal die Zinsen ({interest} €) – der Kredit wird nie getilgt.",
  "debt.tooLong": "Laufzeit über {max} Raten – bitte Rate prüfen.",
  "refi.paidOff": "{name} ist bis zum Ablösedatum schon abbezahlt.",
  "refi.penaltyNote": "{name}: Vertrag nennt eine Vorfälligkeitsentschädigung („{note}“) – Betrag beim Anbieter erfragen.",
  "refi.fixedRate": "{name}: Zinsbindung bis {date} – vorher abzulösen kostet meist eine Vorfälligkeitsentschädigung.",
  "refi.newLoan": "Neuer Kredit: {warning}",
  // generated names
  "fuel.debitNote": "Sammelabbuchung · {count} Tankvorgang/-vorgänge",
  "transfer.name": "Überweisung {name} → Gemeinschaftskonto",
  // weekly digest
  "weekly.due": { one: "diese Woche fällig: {count} Zahlung über {amount}", other: "diese Woche fällig: {count} Zahlungen über {amount}" },
  "weekly.anomalies": { one: "{count} auffällige Buchung", other: "{count} auffällige Buchungen" },
  "weekly.budget": "{category}: {percent} % des Budgets verbraucht",
  "weekly.negative": "{name} läuft ab {date} ins Minus",
  "weekly.title": "Deine Woche in finanzbear",
};

type Key = keyof typeof de;

const en: Record<Key, (typeof de)[Key]> = {
  "interval.once": "once",
  "interval.weekly": "weekly",
  "interval.biweekly": "every 2 weeks",
  "interval.monthly": "monthly",
  "interval.bimonthly": "every 2 months",
  "interval.quarterly": "quarterly",
  "interval.halfyearly": "half-yearly",
  "interval.yearly": "yearly",
  "debtKind.loan": "Loan",
  "debtKind.installments": "Instalments",
  "debtKind.later": "Pay later",
  "debtKind.once": "One-off payment",
  "accountKind.giro": "Current account",
  "accountKind.credit": "Credit card",
  "accountKind.paypal": "PayPal",
  "accountKind.savings": "Savings account",
  "accountKind.depot": "Investment account",
  "accountKind.cash": "Cash",
  "joint": "Joint",
  "jointAccount": "Joint account",
  "when.today": "today",
  "when.tomorrow": "tomorrow",
  "when.in": "on {date} (in {n} days)",
  "rem.debt.loan": "Loan payment",
  "rem.debt.installments": "Instalment",
  "rem.debt.other": "Payment",
  "rem.debt.title": "{what} {when}: {name}",
  "rem.debt.body": "{amount} to {provider} · {owner}",
  "rem.cost.title": "Due {when}: {name}",
  "rem.cost.body": "{amount} ({interval}) · {owner}",
  "rem.transfer.title": "Transfer to the joint account",
  "rem.transfer.body": "{name}: please transfer {amount}{carry}.",
  "rem.transfer.carry": " (incl. {amount} carried over)",
  "rem.goal.reached.title": "Savings goal reached: {name} 🎉",
  "rem.goal.reached.body": "{balance} of {target} saved.",
  "rem.goal.risk.title": "Savings goal at risk: {name}",
  "rem.goal.risk.body": "At the current rate {target} won't be reached in time.{need}",
  "rem.goal.risk.need": " It would take {amount} per month.",
  "rem.notice.title": "Notice deadline {when}: {name}",
  "rem.notice.body": "Contract ends {end}. Cancel by {by}{renew}.",
  "rem.notice.renew": { one: ", otherwise it renews for {count} month", other: ", otherwise it renews for {count} months" },
  "rem.fixedRate.title": "Fixed rate ends {when}: {name}",
  "rem.fixedRate.body": "Time to plan follow-up financing or an extra repayment.",
  "rem.summary.short": "{name} was short {amount}",
  "rem.summary.ok": "The plan worked out",
  "rem.summary.transferOk": "{name} ✓",
  "rem.summary.transferOpen": "{name} {amount} open",
  "rem.summary.transferMissing": "{name} not entered",
  "rem.summary.transfers": "Transfers: {list}",
  "rem.summary.over": "{category} {amount} over",
  "rem.summary.title": "Your {month} in finanzbear",
  "rem.close.open": { one: "{count} booking open", other: "{count} bookings open" },
  "rem.close.deviations": { one: "{count} amount differs", other: "{count} amounts differ" },
  "rem.close.missing": { one: "{count} payment missing", other: "{count} payments missing" },
  "rem.close.title": "Close {month}",
  "rem.milestone.title": "{name} almost paid off",
  "rem.milestone.body":
    "Last payment {when} – from {month} {amount} a month are free. Tip: under Loans & instalments, put it into the next loan as a snowball what-if plan.",
  "rem.transferChange.title": "Adjust your standing order",
  "rem.transferChange.body": "{name}: from {month} {amount} instead of {before} to the joint account ({diff}).",
  "rem.alert.return": "Returned direct debit",
  "rem.alert.dunning": "Payment reminder",
  "rem.alert.collection": "Debt collection",
  "rem.alert.title": "Attention: {what}",
  "rem.alert.reverted": "Returned direct debit: {names} {amount} reversed – make the payment again.",
  "rem.alert.body": "{amount} {who} on {date} on {account} – please check before more costs arise.",
  "rem.forecast.title": "{name} goes into the red",
  "rem.forecast.body": "According to the plan in the red from {from} – lowest balance {min} on {date}.",
  "warn.extraOverAllowance": "{name}: extra repayments {year} ({amount}) exceed the free allowance ({limit} per year).",
  "warn.goalOffTrack": "Savings goal “{name}” won't be reached by {date} – it would take {amount} per month.",
  "warn.budgetOver": "Budget “{category}” exceeded: {spent} of {budget}.",
  "warn.noIncome": "No income entered – shared costs are split equally.",
  "warn.personShort": "{name} is short {amount} a month.",
  "warn.debt": "{name}: {warning}",
  "debt.rateMissingRunning": "For running instalments please enter the rate.",
  "debt.rateMissing": "Please enter a rate.",
  "debt.rateBelowInterest": "The rate (€{rate}) doesn't even cover the interest (€{interest}) – the loan will never be repaid.",
  "debt.tooLong": "Term over {max} payments – please check the rate.",
  "refi.paidOff": "{name} is already paid off by the payout date.",
  "refi.penaltyNote": "{name}: the contract mentions an early repayment charge (“{note}”) – ask the lender for the amount.",
  "refi.fixedRate": "{name}: fixed rate until {date} – paying off earlier usually costs an early repayment charge.",
  "refi.newLoan": "New loan: {warning}",
  "fuel.debitNote": "Collective debit · {count} fill-up(s)",
  "transfer.name": "Transfer {name} → joint account",
  "weekly.due": { one: "due this week: {count} payment of {amount}", other: "due this week: {count} payments of {amount}" },
  "weekly.anomalies": { one: "{count} unusual booking", other: "{count} unusual bookings" },
  "weekly.budget": "{category}: {percent} % of the budget used",
  "weekly.negative": "{name} goes into the red from {date}",
  "weekly.title": "Your week in finanzbear",
};

register("de", de);
register("en", en);

type Params = Record<string, string | number | null | undefined>;
/** A core message (typed key). */
export const msg = (lang: Lang, key: Key, params?: Params) => t(lang, key, params);

const MONTHS_DE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHORT_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Month name (1–12). */
export const monthName = (m: number, lang: Lang = getLang()) => (lang === "en" ? MONTHS_EN : MONTHS_DE)[m - 1];

/** Amount in euro: German "1.234,56 €" (as the Rust reference), English "€1,234.56". */
export function money(v: number, lang: Lang = getLang()): string {
  if (lang === "de") return eur(v);
  const [int, frac = "00"] = fixed(Math.abs(v), 2).split(".");
  return `${v < 0 ? "−" : ""}€${int.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${frac}`;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** Day and month: "05.03." / "5 Mar". */
export function dayMonth(d: string, lang: Lang = getLang()): string {
  const m = Number(d.slice(5, 7));
  const dd = Number(d.slice(8, 10));
  return lang === "en" ? `${dd} ${SHORT_EN[m - 1]}` : `${pad(dd)}.${pad(m)}.`;
}
/** Full date: "05.03.2026" / "5 Mar 2026". */
export const dayMonthYear = (d: string, lang: Lang = getLang()) => (lang === "en" ? `${dayMonth(d, lang)} ${d.slice(0, 4)}` : `${dayMonth(d, lang)}${d.slice(0, 4)}`);

export const intervalLabel = (i: string, lang: Lang = getLang()) => t(lang, `interval.${i}`);
export const debtKindLabel = (k: string, lang: Lang = getLang()) => t(lang, `debtKind.${k}`);
export const accountKindLabel = (k: string, lang: Lang = getLang()) => t(lang, `accountKind.${k}`);
