// Bank access via FinTS 3.0 (PIN/TAN) with lib-fints – straight from the device to the bank,
// no aggregator in between. A session per connection keeps the FinTS client (a TAN challenge
// continues in the same dialog); the host stores `saved` (bank parameters, chosen TAN method –
// no PIN) and asks for the PIN or keeps it in the keychain.
//
//   connect → chooseTan? → chooseTan (device)? → tan? (decoupled: approve in the banking app, then poll) → ready
//   fetch   → tan?                                                                → statements
//
// The product id comes from the registration with the Deutsche Kreditwirtschaft; without it
// the host doesn't offer FinTS.
import { FinTSClient, FinTSConfig, type BankAccount, type BankingInformation } from "lib-fints";
import { fromLibStatement, type ParsedStatement } from "../import/statement";
import { m } from "../messages";

export interface FintsLogin {
  productId: string;
  productVersion: string;
  /** FinTS server address of the bank (https://…). */
  url: string;
  /** Bankleitzahl. */
  blz: string;
  userId: string;
  customerId?: string | null;
  pin: string;
  saved?: FintsSaved | null;
}

/** What the host keeps between sessions (no PIN). */
export interface FintsSaved {
  bankingInformation: unknown;
  tanMethodId: number | null;
  tanMediaName: string | null;
}

export interface FintsAccount {
  iban: string | null;
  accountNumber: string;
  subAccountId: string | null;
  name: string;
  /** CheckingAccount, SavingsAccount, CreditCardAccount, … */
  type: string;
  holder: string;
  canFetch: boolean;
}

export type FintsStep =
  /** `device`: the entries are the user's TAN devices, not methods; the answer goes the same way. */
  | { state: "chooseTan"; device?: boolean; methods: { id: number; name: string; decoupled: boolean }[] }
  | { state: "tan"; reference: string; challenge: string; decoupled: boolean; media: string | null; photo: string | null }
  | { state: "ready"; bankName: string; accounts: FintsAccount[]; saved: FintsSaved }
  | { state: "statements"; account: string; statements: ParsedStatement[]; saved: FintsSaved }
  | { state: "error"; message: string };

type Pending = { op: "sync" } | { op: "statements"; account: BankAccount };

interface Session {
  client: FinTSClient;
  pending: Pending | null;
  /** TAN devices offered to the user (index = id of the choice). */
  devices: string[] | null;
  /** The bank was asked for the devices in this session. */
  asked: boolean;
}

const sessions = new Map<string, Session>();

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function base64(b: Uint8Array): string {
  let out = "";
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < b.length ? B64[(n >> 6) & 63] : "=") + (i + 2 < b.length ? B64[n & 63] : "=");
  }
  return out;
}

function session(id: string): Session {
  const s = sessions.get(id);
  if (!s) throw new Error(m("bank.sessionExpired"));
  return s;
}

interface Answer {
  success: boolean;
  requiresTan: boolean;
  tanReference?: string;
  tanChallenge?: string;
  tanMediaName?: string;
  tanPhoto?: { image?: Uint8Array; mimeType?: string };
  bankAnswers: { code: number; text: string }[];
  error?: unknown;
}

const saved = (c: FinTSClient): FintsSaved => ({
  bankingInformation: JSON.parse(JSON.stringify(c.config.bankingInformation ?? null)),
  tanMethodId: c.config.selectedTanMethod?.id ?? c.config.tanMethodId ?? null,
  tanMediaName: c.config.tanMediaName ?? null,
});

function errorOf(r: Answer): FintsStep {
  // 9xxx: errors; otherwise the last answer the bank gave.
  const errors = r.bankAnswers.filter((a) => a.code >= 9000);
  const text = (errors.length ? errors : r.bankAnswers).map((a) => a.text).filter(Boolean).join(" – ");
  const own = r.error instanceof Error ? r.error.message : "";
  return { state: "error", message: text || own || m("bank.rejected") };
}

/** `tanMediaRequirement` of a method whose orders must name the device (lib-fints doesn't export its enum). */
const DEVICE_REQUIRED = 2;

/** The bank doesn't know the TAN device we named. */
const unknownDevice = (r: Answer) => !r.success && r.bankAnswers.some((a) => a.code >= 9000 && /Ger(ä|ae)tebezeichnung|TAN-Medi/i.test(a.text));

/** Some banks (e.g. Volksbanken) want the name of the TAN device with every order; without one
 *  lib-fints sends "default", which they refuse. Asks for the names: one is taken, several are
 *  offered. null: nothing to ask, go on. */
async function chooseDevice(s: Session, force = false): Promise<FintsStep | null> {
  const c = s.client;
  const method = c.config.selectedTanMethod;
  if (!method || s.asked || !c.canGetTanMedia()) return null;
  if (!force && (c.config.tanMediaName || method.tanMediaRequirement !== DEVICE_REQUIRED)) return null;
  s.asked = true;
  c.config.tanMediaName = undefined;
  const r = (await c.getTanMedia()) as Answer & { tanMediaList?: string[] };
  if (!r.success) return errorOf(r);
  const names = [...new Set(r.tanMediaList ?? [])];
  if (names.length > 1) {
    s.devices = names;
    return { state: "chooseTan", device: true, methods: names.map((name, id) => ({ id, name, decoupled: method.isDecoupled })) };
  }
  if (names.length === 1) c.selectTanMedia(names[0]);
  return null;
}

/** Synchronises with the TAN device named; asks again when the bank doesn't know it (anymore). */
async function sync(id: string, s: Session): Promise<FintsStep> {
  const step = await chooseDevice(s);
  if (step) return step;
  const r = (await s.client.synchronize()) as Answer;
  if (unknownDevice(r) && !s.asked) {
    const again = await chooseDevice(s, true);
    if (again) return again;
    if (s.client.config.tanMediaName) return afterSync(id, s, (await s.client.synchronize()) as Answer);
  }
  return afterSync(id, s, r);
}

function tanStep(s: Session, r: Answer, pending: Pending): FintsStep {
  s.pending = pending;
  const method = s.client.config.selectedTanMethod;
  const img = r.tanPhoto?.image;
  return {
    state: "tan",
    reference: r.tanReference ?? "",
    challenge: r.tanChallenge ?? (method?.isDecoupled ? m("bank.approveInApp") : m("bank.enterTan")),
    decoupled: !!method?.isDecoupled,
    media: r.tanMediaName ?? null,
    photo: img ? `data:${r.tanPhoto?.mimeType ?? "image/png"};base64,${base64(img)}` : null,
  };
}

function accounts(c: FinTSClient): FintsAccount[] {
  return (c.config.bankingInformation?.upd?.bankAccounts ?? []).map((a) => ({
    iban: a.iban ?? null,
    accountNumber: a.accountNumber,
    subAccountId: a.subAccountId ?? null,
    name: a.product || a.accountType,
    type: a.accountType,
    holder: a.holder1,
    canFetch: c.canGetAccountStatements(a),
  }));
}

/** After a synchronisation: choose a TAN method, sync again for the accounts, or done. */
async function afterSync(id: string, s: Session, r: Answer): Promise<FintsStep> {
  if (r.requiresTan) return tanStep(s, r, { op: "sync" });
  if (!r.success) return errorOf(r);
  s.pending = null;
  const c = s.client;
  const info = c.config.bankingInformation as BankingInformation | undefined;
  if (!c.config.selectedTanMethod) {
    const methods = c.config.availableTanMethods;
    if (methods.length === 0) return { state: "error", message: m("bank.noTanMethod") };
    if (methods.length > 1) return { state: "chooseTan", methods: methods.map((m) => ({ id: m.id, name: m.name, decoupled: m.isDecoupled })) };
    c.selectTanMethod(methods[0].id);
    return sync(id, s);
  }
  // Most banks send the accounts (UPD) only once a TAN method is chosen.
  if (!info?.upd?.bankAccounts?.length) return afterSync(id, s, (await c.synchronize()) as Answer);
  return { state: "ready", bankName: info.bpd?.bankName ?? "Bank", accounts: accounts(c), saved: saved(c) };
}

/** FinTS takes at most 5 characters as product version ("1.10.0" is refused): major.minor. */
export function fintsVersion(v: string): string {
  return v.split(".").slice(0, 2).join(".").slice(0, 5) || "1";
}

/** Opens a session (first time: with BLZ and URL; later: with the saved bank parameters). */
export async function connect(id: string, login: FintsLogin): Promise<FintsStep> {
  if (!login.productId) return { state: "error", message: m("bank.noProductId") };
  const prev = login.saved;
  const version = fintsVersion(login.productVersion);
  if (prev?.tanMediaName) {
    // lib-fints forgets the device names with every new BPD and then refuses the saved one.
    const all = (prev.bankingInformation as BankingInformation | null)?.bpd?.supportedTanMethods ?? [];
    const method = all.find((t) => t.id === prev.tanMethodId);
    if (method && !method.activeTanMedia?.includes(prev.tanMediaName)) method.activeTanMedia = [...(method.activeTanMedia ?? []), prev.tanMediaName];
  }
  const config = prev?.bankingInformation
    ? FinTSConfig.fromBankingInformation(
        login.productId,
        version,
        prev.bankingInformation as BankingInformation,
        login.userId,
        login.pin,
        prev.tanMethodId ?? undefined,
        prev.tanMediaName ?? undefined,
        login.customerId ?? undefined,
      )
    : FinTSConfig.forFirstTimeUse(login.productId, version, login.url, login.blz, login.userId, login.pin, login.customerId ?? undefined);
  const s: Session = { client: new FinTSClient(config), pending: null, devices: null, asked: false };
  sessions.set(id, s);
  try {
    return await sync(id, s);
  } catch (e) {
    return { state: "error", message: e instanceof Error ? e.message : String(e) };
  }
}

/** Answers `chooseTan`: a TAN method, or (with `device`) one of the TAN devices. */
export async function selectTanMethod(id: string, methodId: number): Promise<FintsStep> {
  const s = session(id);
  try {
    if (s.devices) {
      s.client.selectTanMedia(s.devices[methodId]);
      s.devices = null;
    } else s.client.selectTanMethod(methodId);
    return await sync(id, s);
  } catch (e) {
    return { state: "error", message: e instanceof Error ? e.message : String(e) };
  }
}

function statementsStep(s: Session, account: BankAccount, r: Answer & { statements?: unknown[] }): FintsStep {
  if (r.requiresTan) return tanStep(s, r, { op: "statements", account });
  if (!r.success) return errorOf(r);
  s.pending = null;
  const list = (r.statements ?? []) as Parameters<typeof fromLibStatement>[0][];
  return {
    state: "statements",
    account: account.iban ?? account.accountNumber,
    statements: list.map((st) => fromLibStatement(st, "mt940", account.iban ?? null)),
    saved: saved(s.client),
  };
}

/** Bookings (and the closing balance) of one account, by IBAN or account number. */
export async function fetchStatements(id: string, account: string, from: string | null): Promise<FintsStep> {
  const s = session(id);
  const acc = (s.client.config.bankingInformation?.upd?.bankAccounts ?? []).find((a) => a.iban === account || a.accountNumber === account);
  if (!acc) return { state: "error", message: m("bank.accountNotReleased", { account }) };
  if (!s.client.canGetAccountStatements(acc)) return { state: "error", message: m("bank.noStatements") };
  try {
    const since = from ? new Date(`${from}T00:00:00`) : undefined;
    return statementsStep(s, acc, (await s.client.getAccountStatements(acc, since, undefined, true)) as Answer & { statements?: unknown[] });
  } catch (e) {
    return { state: "error", message: e instanceof Error ? e.message : String(e) };
  }
}

/** Continues after a TAN: entered by the user, or (decoupled) without one – then it is a
 *  status request and answers "tan" again until the approval is given in the banking app. */
export async function sendTan(id: string, reference: string, tan: string | null): Promise<FintsStep> {
  const s = session(id);
  const p = s.pending;
  if (!p) return { state: "error", message: m("bank.noApprovalOpen") };
  try {
    if (p.op === "sync") return await afterSync(id, s, (await s.client.synchronizeWithTan(reference, tan ?? undefined)) as Answer);
    return statementsStep(s, p.account, (await s.client.getAccountStatementsWithTan(reference, tan ?? undefined)) as Answer & { statements?: unknown[] });
  } catch (e) {
    return { state: "error", message: e instanceof Error ? e.message : String(e) };
  }
}

export function close(id: string): boolean {
  return sessions.delete(id);
}
