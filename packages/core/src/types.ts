// The data model and computed results (JSON field names in camelCase).

export const JOINT = "joint";
export const JOINT_NAME = "Gemeinsam";

export type Interval =
  | "once"
  | "weekly"
  | "biweekly"
  | "monthly"
  | "bimonthly"
  | "quarterly"
  | "halfyearly"
  | "yearly";

export const INTERVALS: { value: Interval; label: string }[] = [
  { value: "once", label: "einmalig" },
  { value: "weekly", label: "wöchentlich" },
  { value: "biweekly", label: "2-wöchentlich" },
  { value: "monthly", label: "monatlich" },
  { value: "bimonthly", label: "2-monatlich" },
  { value: "quarterly", label: "quartalsweise" },
  { value: "halfyearly", label: "halbjährlich" },
  { value: "yearly", label: "jährlich" },
];

export interface Person {
  id: string;
  name: string;
}

export interface Entry {
  id: string;
  name: string;
  amount: number;
  interval: Interval;
  startDate: string;
  endDate?: string | null;
  owner: string;
  /** Account the payments are booked on (empty = the owner's main account). */
  account?: string | null;
  category: string;
  note: string;
  /** Linked Paperless documents: id → reference. */
  documents?: Record<string, DocRef>;
  contract?: Contract | null;
}

export type DebtKind = "loan" | "once" | "later" | "installments";

export const DEBT_KINDS: { value: DebtKind; label: string; hint: string }[] = [
  { value: "loan", label: "Kredit", hint: "Bankkredit mit Zinsen, Tilgungsplan wird berechnet" },
  { value: "installments", label: "Ratenzahlung", hint: "z. B. PayPal / Klarna in 3, Händlerfinanzierung" },
  { value: "later", label: "Später bezahlen", hint: "z. B. PayPal in 30 Tagen, Klarna Rechnung" },
  { value: "once", label: "Einmalzahlung", hint: "Ein Betrag an einem Datum" },
];

export const PROVIDERS = ["PayPal", "Klarna", "Bank", "Händler", "Sonstiges"];

export interface PaymentOverride {
  newDate?: string | null;
  paid?: boolean | null;
  note?: string;
}

export interface Debt {
  id: string;
  name: string;
  owner: string;
  /** Account the payments are booked on (empty = the owner's main account). */
  account?: string | null;
  provider: string;
  kind: DebtKind;
  purchaseDate?: string | null;
  amount: number;
  interestRate: number;
  rate: number;
  count: number;
  interval: Interval;
  firstDueDate: string;
  currentBalance?: number | null;
  note: string;
  overrides: Record<string, PaymentOverride>;
  /** Sondertilgungen: date → amount. */
  extraPayments?: Record<string, number>;
  /** Debts this loan pays off on its payout date (rescheduling; no cash flow). */
  refinances?: string[];
  documents?: Record<string, DocRef>;
  contract?: Contract | null;
}

export interface SavingsTx {
  date: string;
  /** Positive = deposit, negative = withdrawal. */
  amount: number;
  note: string;
}

export interface Savings {
  id: string;
  name: string;
  owner: string;
  /** Account the payments are booked on (empty = the owner's main account). */
  account?: string | null;
  balance: number;
  balanceDate: string;
  rate: number;
  interval: Interval;
  startDate: string;
  endDate?: string | null;
  /** % p.a., credited monthly. */
  interestRate?: number;
  goalAmount?: number | null;
  goalDate?: string | null;
  note: string;
  transactions: Record<string, SavingsTx>;
  documents?: Record<string, DocRef>;
  contract?: Contract | null;
}

export interface Transfer {
  /** `<YYYY-MM>:<person id>` */
  id: string;
  month: string;
  person: string;
  amount: number;
  date: string;
  note: string;
  /** Summed up from the bank bookings on the joint account. */
  auto?: boolean;
}

export interface Budget {
  id: string;
  category: string;
  amount: number;
}

export interface Project {
  version: number;
  year: number;
  referenceMonth: string;
  persons: Person[];
  costs: Entry[];
  incomes: Entry[];
  debts: Debt[];
  savings: Savings[];
  transfers: Transfer[];
  budgets: Budget[];
  expenses: Expense[];
  matches: BankMatch[];
  fuelCards: FuelCard[];
  vehicles: Vehicle[];
  fuelUps: FuelUp[];
  accounts: Account[];
  bookings: Booking[];
  /** Assignment rules (packages/core/src/rules.ts). */
  rules: Rule[];
}

/** "Bookings like this always belong to `target`" (cost:/income:/debt:<id>). */
export interface Rule {
  id: string;
  target: string;
  /** Only this account; empty = any. */
  account: string;
  /** Payee text (compared normalised); empty = any. */
  payee: string;
  /** Counter IBAN; identifies the payee on its own. */
  iban: string;
  /** Text the purpose must contain; empty = any. */
  purpose: string;
  /** Allowed deviation from the planned amount (0.3 = ±30 %). */
  tolerance: number;
  createdBy: string;
}

export type AccountKind = "giro" | "credit" | "paypal" | "savings" | "depot" | "cash";

/** A bank account. Main accounts: id = person id or "joint"; further accounts have their own id and an owner. */
export interface Account {
  id: string;
  /** Person id or "joint"; empty for main accounts. */
  owner?: string;
  kind?: AccountKind;
  /** Further ids (masked card number, PayPal id, other IBANs). */
  identifiers?: string[];
  /** Texts by which bookings on other own accounts are transfers to this one. */
  internalPatterns?: string[];
  /** Credit card / PayPal: account it is debited from. */
  fundedBy?: string | null;
  /** Credit card: day of the month of the settlement. */
  settlementDay?: number | null;
  /** How far the account may go below zero: credit card limit, or the Dispo of a Girokonto. */
  creditLimit?: number | null;
  archived?: boolean;
  order?: number;
  /** Empty = "Girokonto <Name>" / "Gemeinschaftskonto". */
  name: string;
  bank: string;
  iban: string;
  /** Known balance at the end of `balanceDate`. */
  balance: number | null;
  balanceDate: string | null;
  /** Periods covered by imported statements: first day → last day. */
  statements: Record<string, string>;
  note: string;
  /** Person accounts: learned senders of transfers to the joint account (IBAN or name). */
  aliases?: string[];
  /** Person accounts: transfers from this day of the month on count for the next month. */
  nextMonthFrom?: number | null;
  /** Dismissed recurring-payment suggestions (keys). */
  ignoredRecurring?: string[];
}

export type BookingSource = "manual" | "csv" | "bank";

/** A real booking on an account (negative = outgoing). */
export interface Booking {
  id: string;
  account: string;
  date: string;
  amount: number;
  payee: string;
  purpose: string;
  source: BookingSource;
  /** Planned payment this booking stands for (`<kind>:<entity>:<due>`). */
  matched: string | null;
  /** Further planned payments this booking covers (collective debit). */
  also?: string[];
  note: string;
  /** IBAN of the other side (bank sync). */
  counterIban?: string;
  /** Spending category (empty = from the matched plan entry). */
  category?: string;
  /** Tax category; "" = checked, not relevant; null/undefined = unchecked. */
  tax?: string | null;
  /** Linked Paperless documents (receipts). */
  documents?: Record<string, DocRef>;
}

export interface ForecastPoint {
  date: string;
  balance: number;
}

export interface Forecast {
  account: string;
  name: string;
  points: ForecastPoint[];
  min: number;
  minDate: string;
  negativeFrom: string | null;
  /** Usual deviation from the plan per month from the bank (positive = more goes out, negative = more comes in). */
  variablePerMonth: number;
}

/** Month-by-month forecast (packages/core/src/projection.ts). */
export interface ProjectionMonth {
  month: string;
  income: number;
  costs: number;
  debtPayments: number;
  savings: number;
  rest: number;
  persons: { id: string; name: string; rest: number }[];
  accountBalance: number | null;
  /** Tagesgeld/Depot accounts (not money to spend). */
  reserveBalance: number | null;
  debtRemaining: number;
  debts: { id: string; remaining: number }[];
  savingsBalance: number;
}

export interface DebtOutlook {
  id: string;
  name: string;
  owner: string;
  endDate: string | null;
  remaining: number;
  remainingInterest: number;
  monthlyRate: number;
}

export interface Projection {
  months: ProjectionMonth[];
  debts: DebtOutlook[];
  debtFreeOn: string | null;
  remainingInterest: number;
}

export interface BudgetPace {
  category: string;
  budget: number;
  spent: number;
  used: number;
  elapsed: number;
  projected: number;
}

export interface Anomaly {
  kind: "duplicate" | "unusual";
  booking: string;
  account: string;
  date: string;
  amount: number;
  payee: string;
  other: string | null;
  typical: number | null;
}

export interface SavingsPace {
  id: string;
  name: string;
  perMonth: number;
  planned: number;
  goal: number;
  reachedOnPlan: string | null;
  reachedOnPace: string | null;
}

export interface Insights {
  pace: BudgetPace[];
  anomalies: Anomaly[];
  savings: SavingsPace[];
}

export interface CategoryActual {
  category: string;
  plan: number;
  actual: number;
  budget: number | null;
}

export interface Actuals {
  month: string;
  rows: CategoryActual[];
  uncategorized: number;
  uncategorizedCount: number;
  internal: number;
  accountsWithData: string[];
}

export type RowStatus = "planned" | "confirmed" | "bank" | "manual" | "upcoming" | "missing";

export interface LedgerRow {
  id: string;
  account: string;
  date: string;
  amount: number;
  name: string;
  detail: string;
  kind: "cost" | "income" | "debt" | "saving" | "transfer" | "expense" | "booking";
  status: RowStatus;
  entity: string | null;
  booking: string | null;
  balance: number | null;
}

export interface AccountStatus {
  id: string;
  name: string;
  ownerName: string;
  bank: string;
  iban: string;
  balance: number | null;
  monthEnd: number | null;
  balanceDate: string | null;
  coveredUntil: string | null;
  incoming: number;
  outgoing: number;
}

/** Start page: what is really on the accounts (see liquidity.ts). */
export interface LiquidAccount {
  id: string;
  name: string;
  ownerName: string;
  kind: AccountKind;
  /** Balance today from real bookings; null = no known balance. */
  balance: number | null;
  /** Date of the known balance the value is anchored to. */
  balanceDate: string | null;
  /** Credit card limit or Dispo, and what can still be spent (limit + balance). */
  limit: number | null;
  free: number | null;
}

export interface RecentBooking {
  id: string;
  account: string;
  accountName: string;
  date: string;
  amount: number;
  /** Planned payment it was matched to, else payee (or purpose). */
  name: string;
  detail: string;
}

export interface Liquidity {
  /** What can be spent without the Dispo: the Girokonten's balances, each capped at 0. */
  available: number;
  /** False if a Girokonto has no known balance (the sum is then incomplete). */
  complete: boolean;
  /** What can be spent including the Dispo (sum of balance + Dispo); null if no Girokonto has a Dispo. */
  withOverdraft: number | null;
  giro: LiquidAccount[];
  /** PayPal, credit cards, cash. */
  other: LiquidAccount[];
  recent: RecentBooking[];
}

export interface AccountLedger {
  accounts: AccountStatus[];
  rows: LedgerRow[];
}

export type FuelType = "e5" | "e10" | "diesel" | "other";

/** Fuel card: a calendar month is debited once, on `debitDay` of the following month. */
export interface FuelCard {
  id: string;
  name: string;
  /** Name on the bank statement. */
  provider: string;
  owner: string;
  /** Account the payments are booked on (empty = the owner's main account). */
  account?: string | null;
  /** Monthly limit (0 = none). */
  limit: number;
  debitDay: number;
  defaultVehicle?: string | null;
  note: string;
}

export interface Vehicle {
  id: string;
  name: string;
  plate: string;
  fuel: FuelType;
  note: string;
  /** Push when a usual station costs at most this (EUR per liter, own fuel). */
  priceAlert?: number | null;
}

export interface Station {
  id: string;
  name: string;
  address: string;
  lat?: number | null;
  lng?: number | null;
  /** 2 = position checked against the postcode. */
  geo?: number;
}

export interface FuelUp {
  id: string;
  card: string;
  vehicle?: string | null;
  date: string;
  time: string;
  amount?: number | null;
  liters?: number | null;
  /** Fuel actually filled (defaults to the vehicle's). */
  fuel?: FuelType | null;
  station: Station;
  note: string;
  documents?: Record<string, DocRef>;
  /** Odometer in km (optional, for consumption). */
  odometer?: number | null;
}

export interface CardMonth {
  month: string;
  spent: number;
  count: number;
  missing: number;
  debitDate: string;
}

export interface CardStatus {
  id: string;
  name: string;
  owner: string;
  limit: number;
  current: CardMonth;
  remaining: number | null;
  ratio: number | null;
  previous: CardMonth;
}

export interface VehicleStatus {
  id: string;
  name: string;
  spent: number;
  liters: number;
  avgPrice: number | null;
  /** l/100 km over the last three odometer intervals. */
  consumption: number | null;
  costPer100km: number | null;
  lastOdometer: number | null;
  months: { month: string; spent: number; liters: number }[];
}

/** A bank booking confirming an expected payment. Id: `<kind>:<entity id>:<due date>`. */
export interface BankMatch {
  id: string;
  txDate: string;
  amount: number;
  payee: string;
  purpose: string;
  auto: boolean;
}

/** A payment the plan expects (from the core). */
export interface Expected {
  kind: "cost" | "income" | "debt";
  entity: string;
  name: string;
  owner: string;
  /** Account the payment is booked on. */
  account: string;
  due: string;
  date: string;
  amount: number;
  recurring: boolean;
  names: string[];
  mandateRef: string;
  creditorId: string;
  iban: string;
}

export interface ReconcileStatus {
  expected: number;
  confirmed: number;
  missing: Expected[];
  deviations: [Expected, number][];
  coveredUntil: string;
}

export type Split = "income" | "equal" | "custom";

export interface Expense {
  id: string;
  date: string;
  amount: number;
  /** Person id. */
  paidBy: string;
  description: string;
  split: Split;
  /** Custom split: weight (percent) per person id. */
  shares: Record<string, number>;
  settledOn?: string | null;
  /** Linked Paperless documents (receipts). */
  documents?: Record<string, DocRef>;
}

export interface LedgerSummary {
  openCount: number;
  openTotal: number;
  balances: { person: string; name: string; paid: number; share: number; net: number }[];
  transfers: { from: string; fromName: string; to: string; toName: string; amount: number }[];
  shares: Record<string, Record<string, number>>;
}

export interface Payment {
  index: number;
  originalDate: string;
  date: string;
  amount: number;
  interest: number;
  principal: number;
  balanceAfter: number;
  paid: boolean;
  paidManual: boolean;
  shifted: boolean;
  note: string;
  /** Sondertilgung (not shiftable). */
  extra: boolean;
}

export interface DebtPlan {
  payments: Payment[];
  totalPayable: number;
  totalInterest: number;
  paidAmount: number;
  remaining: number;
  remainingPayable: number;
  openCount: number;
  nextDue: string | null;
  endDate: string | null;
  warning: string | null;
}

export interface PersonSummary {
  id: string;
  name: string;
  income: number;
  ownCosts: number;
  ownDebt: number;
  ownSavings: number;
  share: number;
  transfer: number;
  carryOver: number;
  transferDue: number;
  transferDone: { amount: number; date: string; note: string; difference: number; auto: boolean } | null;
  rest: number;
  debtRemaining: number;
  savingsBalance: number;
}

export interface GoalInfo {
  target: number;
  progress: number;
  reached: boolean;
  reachedOn: string | null;
  goalDate: string | null;
  neededPerMonth: number | null;
  onTrack: boolean | null;
}

export interface SavingsSummary {
  id: string;
  name: string;
  owner: string;
  ownerName: string;
  balanceNow: number;
  balanceYearEnd: number;
  refMonthSaving: number;
  monthlyRate: number;
  goal: GoalInfo | null;
}

export interface BudgetStatus {
  id: string;
  category: string;
  budget: number;
  spent: number;
  remaining: number;
  ratio: number;
}

export interface DebtSummary {
  id: string;
  name: string;
  owner: string;
  ownerName: string;
  provider: string;
  kindLabel: string;
  refMonthPayment: number;
  plan: DebtPlan;
}

export interface PlanRow {
  label: string;
  kind: "income" | "cost" | "debt" | "saving";
  owner: string;
  ownerName: string;
  months: number[];
  total: number;
}

export interface Amount {
  label: string;
  amount: number;
}

export interface Summary {
  refYear: number;
  refMonth: number;
  planYear: number;
  persons: PersonSummary[];
  joint: { costs: number; income: number; debt: number; savings: number; net: number; debtRemaining: number; savingsBalance: number };
  totalIncome: number;
  totalCosts: number;
  totalDebt: number;
  totalSavings: number;
  balance: number;
  categories: Amount[];
  debts: DebtSummary[];
  debtByOwner: Amount[];
  debtByProvider: Amount[];
  savings: SavingsSummary[];
  budgets: BudgetStatus[];
  ledger: LedgerSummary;
  contracts: Record<string, ContractStatus>;
  reconcile: ReconcileStatus | null;
  fuelCards: CardStatus[];
  vehicles: VehicleStatus[];
  outlook: { month: string; savings: number; debt: number }[];
  debtFreeOn: string | null;
  savingsByOwner: Amount[];
  planRows: PlanRow[];
  entryMonthly: Record<string, number>;
  warnings: string[];
}

export interface ExtraEffect {
  interestBefore: number;
  interestAfter: number;
  interestSaved: number;
  endBefore: string | null;
  endAfter: string | null;
  paymentsSaved: number;
}

export type PayoffStrategy = "plan" | "avalanche" | "snowball";

export interface ScheduledExtra {
  debt: string;
  date: string;
  amount: number;
}

/** Regular entry booked differently from the plan for months (packages/core/src/health.ts). */
export interface Drift {
  kind: "cost" | "income";
  entity: string;
  name: string;
  owner: string;
  planned: number;
  average: number;
  bookings: number;
  perYear: number;
}

/** packages/core/src/overview.ts */
export interface EmergencyFund {
  monthlyNeed: number;
  plannedMonthly: number;
  actualMonthly: number | null;
  months: number;
  target: number;
  fund: string | null;
  fundName: string;
  current: number;
  monthlyRate: number;
  reachedOn: string | null;
}

export interface Subscription {
  id: string;
  name: string;
  owner: string;
  amount: number;
  interval: Interval;
  yearly: number;
  lastBooking: string | null;
  silent: boolean;
  noticeBy: string | null;
  bookedAverage: number | null;
}

export interface NetWorthPoint {
  month: string;
  accounts: number | null;
  savings: number;
  debt: number;
  net: number;
  future: boolean;
}

export interface OpenBooking {
  id: string;
  account: string;
  date: string;
  amount: number;
  payee: string;
  purpose: string;
}

/** packages/core/src/report.ts */
export interface MonthReport {
  month: string;
  planRest: number;
  persons: [string, number][];
  actualSpent: number;
  plannedSpent: number;
  hasBankData: boolean;
  debtPaid: number;
  debtEnd: number;
  interestPaid: number;
  finished: string[];
  savingsStart: number;
  savingsEnd: number;
  healthRatio: number;
  openItems: number;
  deviations: { category: string; plan: number; actual: number }[];
}

/** packages/core/src/health.ts */
export interface MonthHealth {
  month: string;
  bookings: number;
  assigned: number;
  ratio: number;
  open: { id: string; account: string; date: string; amount: number; payee: string; purpose: string }[];
  missing: Expected[];
  deviations: { expected: Expected; booked: number; booking: string | null }[];
  hasData: boolean;
  done: boolean;
}

/** packages/core/src/refinance.ts */
export interface RefinanceInput {
  debts: string[];
  payoutDate: string;
  interestRate: number;
  rate?: number | null;
  months?: number | null;
  fee: number;
  feeFinanced: boolean;
  penalties: Record<string, number>;
  firstDueDate?: string | null;
  name?: string | null;
  owner?: string | null;
}

export interface RefinanceResult {
  old: {
    id: string;
    name: string;
    balance: number;
    penalty: number;
    futurePayments: number;
    futureInterest: number;
    endDate: string | null;
    penaltyNote: string;
    fixedRateUntil: string | null;
  }[];
  newDebt: Debt;
  newPlanEnd: string | null;
  newInterest: number;
  newPayments: number;
  cashFee: number;
  oldTotal: number;
  newTotal: number;
  saving: number;
  monthlyOld: number;
  monthlyNew: number;
  breakEven: string | null;
  months: { month: string; old: number; new: number }[];
  warnings: string[];
}

export interface PayoffResult {
  strategy: PayoffStrategy;
  /** "YYYY-MM"; null = not within 50 years. */
  debtFree: string | null;
  totalInterest: number;
  order: { id: string; name: string; month: string }[];
}

/** A Paperless document linked to an entry. */
export interface DocRef {
  title: string;
  added?: string | null;
}

export type NoticeUnit = "days" | "weeks" | "months";

/** Contract terms (e.g. read from the contract document). */
export interface Contract {
  number?: string;
  startDate?: string | null;
  endDate?: string | null;
  minTermMonths?: number | null;
  noticeValue?: number | null;
  noticeUnit?: NoticeUnit;
  renewalMonths?: number | null;
  fixedRateUntil?: string | null;
  effectiveRate?: number | null;
  extraFreePercent?: number | null;
  extraFreeAmount?: number | null;
  extraConditions?: string;
  prepaymentPenalty?: string;
  fees?: string;
  creditorId?: string;
  mandateRef?: string;
  iban?: string;
  payee?: string;
  summary?: string;
  sourceDoc?: string | null;
}

export interface ContractStatus {
  nextEnd: string | null;
  noticeBy: string | null;
  fixedRateUntil: string | null;
  extraAllowance: number | null;
}

/** A push / desktop notification (packages/core/src/reminders.ts). */
export interface Reminder {
  key: string;
  kind: string;
  owner: string;
  title: string;
  body: string;
  date: string;
  amount: number | null;
}

/** Monthly snapshot of a plan's key figures (packages/core/src/history.ts). */
export interface Snapshot {
  month: string;
  income: number;
  costs: number;
  debt: number;
  savings: number;
  balance: number;
  savingsBalance: number;
  debtRemaining: number;
  categories: Amount[];
  persons: { name: string; income: number; transfer: number; rest: number }[];
}
