// @finanzbear/core – the plan logic shared by web app, server and desktop.
// Every function is pure: same project + same `today` → same result on every device.
export * from "./types";
export * as i18n from "./i18n";
export { type Lang, normLang, langFromHeader, formatLocale } from "./i18n";
export { intervalLabel, debtKindLabel, accountKindLabel, monthName, dayMonth, dayMonthYear, money as moneyIn } from "./messages";
export * from "./date";
export { round, round2, sum, fixed, f2, cmpStr } from "./num";
export * from "./model";
export * from "./schedule";
export * from "./sync";
export { SchemaError, parseStruct, serializeStruct } from "./schema";
export * from "./debt";
export * from "./savings";
export { noticeDeadline, nextEnd, status as contractStatus, extraOverAllowance } from "./contract";
export { DEBIT_PREFIX, debitDate, withDebits, consumption, status as fuelStatus } from "./fuel";
export { weights as expenseWeights, ledger as expenseLedger, settle } from "./ledger";
export { NO_MATCH, matchId, expected, bookedAmount, monthStatus } from "./reconcile";
export { compute, fmtDe } from "./compute";
export {
  INTERNAL,
  accounts,
  displayName,
  planned,
  ownIds,
  isInternal,
  covered,
  matchedOf,
  nameOf as paymentName,
  splitId,
  ledger as accountLedger,
  forecast as balanceForecast,
} from "./accounts";
export { actuals, categoryOf } from "./actuals";
export { projection } from "./projection";
export { payeeKey, ruleFits, findMatches, findMatchesIn, applyFound, apply as applyRules, applyRuleTo, suggest as suggestRule, type RuleMatch } from "./rules";
export * from "./health";
export * from "./split";
export * from "./payoff";
export * from "./refinance";
export * from "./report";
export * from "./overview";
export * from "./liquidity";
export * from "./insights";
export * from "./reminders";
export * from "./history";
