// The FinTS flow against a simulated bank (FinTSClient methods mocked, like lib-fints' own
// tests): TAN method choice, decoupled approval with polling, accounts, statements, errors.
import { FinTSClient, type BankingInformation } from "lib-fints";
import { afterEach, describe, expect, it, vi } from "vitest";
import { close, connect, fetchStatements, fintsVersion, selectTanMethod, sendTan } from "./fints";

const methods = [
  { id: 921, name: "pushTAN 2.0", version: 1, isDecoupled: true, activeTanMediaCount: 1, activeTanMedia: ["iPhone"], tanMediaRequirement: 0 },
  { id: 912, name: "chipTAN manuell", version: 1, isDecoupled: false, activeTanMediaCount: 0, activeTanMedia: [], tanMediaRequirement: 0 },
];
const bpd = {
  version: 1, url: "https://fints.bank.example/fints", countryCode: 280, bankId: "37040044", bankName: "Beispielbank",
  allowedTransactions: [{ transId: "HKKAZ", versions: [7], tanRequired: true }, { transId: "HKCAZ", versions: [1], tanRequired: true }],
  maxTransactionsPerMessage: 1, supportedLanguages: [1], supportedHbciVersions: [300], supportedTanMethods: methods, availableTanMethodIds: [921, 912],
};
const upd = {
  version: 1, usage: 0,
  bankAccounts: [{
    accountNumber: "532013000", bank: { bankId: "37040044", country: 280 }, iban: "DE89370400440532013000", customerId: "kunde",
    accountType: "CheckingAccount", currency: "EUR", holder1: "Anna Beispiel", product: "Girokonto",
    allowedTransactions: [{ transId: "HKKAZ", numSignatures: 1 }, { transId: "HKCAZ", numSignatures: 1 }],
  }],
};
const ok = { success: true, requiresTan: false, bankAnswers: [{ code: 20, text: "Auftrag ausgeführt" }] };
const LOGIN = { productId: "TESTPRODUCT", productVersion: "1.4", url: "https://fints.bank.example/fints", blz: "37040044", userId: "anna", pin: "1234" };

afterEach(() => {
  vi.restoreAllMocks();
  close("s1");
});

describe("FinTS flow", () => {
  it("needs the product registration", async () => {
    expect(await connect("s1", { ...LOGIN, productId: "" })).toMatchObject({ state: "error" });
  });

  it("sends a product version of at most 5 characters", async () => {
    expect(["1.9.0", "1.10.0", "12.34.56", "2", "", "2027.12.1"].map(fintsVersion)).toEqual(["1.9", "1.10", "12.34", "2", "1", "2027."]);
    const seen: string[] = [];
    vi.spyOn(FinTSClient.prototype, "synchronize").mockImplementation(async function (this: FinTSClient) {
      seen.push(this.config.productVersion);
      return { ...ok };
    } as never);
    const saved = { bankingInformation: { systemId: "SYS1", bpd, upd, bankMessages: [] }, tanMethodId: 921, tanMediaName: null };
    await connect("s1", { ...LOGIN, productVersion: "1.10.0" }).catch(() => null);
    await connect("s1", { ...LOGIN, productVersion: "1.10.0", saved } as never);
    expect(seen).toEqual(["1.10", "1.10"]);
  });

  it("first contact: choose TAN method, approve in the banking app, get the accounts", async () => {
    let call = 0;
    vi.spyOn(FinTSClient.prototype, "synchronize").mockImplementation(async function (this: FinTSClient) {
      call++;
      // 1st: only the BPD (TAN methods); after choosing pushTAN the bank wants an approval.
      if (call === 1) {
        this.config.bankingInformation = { systemId: "SYS1", bpd, bankMessages: [] } as unknown as BankingInformation;
        return { ...ok, bankingInformation: this.config.bankingInformation };
      }
      return { success: false, requiresTan: true, tanReference: "REF1", tanChallenge: "Bitte in der S-pushTAN-App freigeben", bankAnswers: [{ code: 3955, text: "Freigabe erforderlich" }] };
    } as never);
    let polls = 0;
    vi.spyOn(FinTSClient.prototype, "synchronizeWithTan").mockImplementation(async function (this: FinTSClient, ref: string, tan?: string) {
      expect([ref, tan]).toEqual(["REF1", undefined]);
      polls++;
      if (polls === 1) return { success: false, requiresTan: true, tanReference: "REF1", bankAnswers: [{ code: 3956, text: "Noch nicht freigegeben" }] };
      this.config.bankingInformation = { systemId: "SYS1", bpd, upd, bankMessages: [] } as unknown as BankingInformation;
      return { ...ok, bankingInformation: this.config.bankingInformation };
    } as never);

    const first = await connect("s1", LOGIN);
    expect(first).toEqual({ state: "chooseTan", methods: [{ id: 921, name: "pushTAN 2.0", decoupled: true }, { id: 912, name: "chipTAN manuell", decoupled: false }] });

    const tan = await selectTanMethod("s1", 921);
    expect(tan).toMatchObject({ state: "tan", reference: "REF1", decoupled: true, challenge: "Bitte in der S-pushTAN-App freigeben" });

    // Not yet approved: still waiting; then approved.
    expect(await sendTan("s1", "REF1", null)).toMatchObject({ state: "tan", decoupled: true });
    const ready = await sendTan("s1", "REF1", null);
    expect(ready).toMatchObject({ state: "ready", bankName: "Beispielbank" });
    if (ready.state !== "ready") throw new Error("not ready");
    expect(ready.accounts).toEqual([{ iban: "DE89370400440532013000", accountNumber: "532013000", subAccountId: null, name: "Girokonto", type: "CheckingAccount", holder: "Anna Beispiel", canFetch: true }]);
    expect(ready.saved.tanMethodId).toBe(921);
    // The saved state is plain JSON (no PIN) and opens the next session without the first steps.
    expect(JSON.stringify(ready.saved)).not.toContain("1234");
  });

  it("fetches statements with the saved connection and converts them", async () => {
    const saved = { bankingInformation: { systemId: "SYS1", bpd, upd, bankMessages: [] }, tanMethodId: 921, tanMediaName: null };
    vi.spyOn(FinTSClient.prototype, "synchronize").mockResolvedValue({ ...ok } as never);
    vi.spyOn(FinTSClient.prototype, "getAccountStatements").mockResolvedValue({
      success: false, requiresTan: true, tanReference: "REF2", bankAnswers: [],
    } as never);
    vi.spyOn(FinTSClient.prototype, "getAccountStatementsWithTan").mockResolvedValue({
      ...ok,
      statements: [{
        account: "37040044/532013000",
        openingBalance: { date: new Date(2026, 11, 1), currency: "EUR", value: 1000 },
        closingBalance: { date: new Date(2026, 11, 3), currency: "EUR", value: 945.1 },
        transactions: [{ entryDate: new Date(2026, 11, 2), valueDate: new Date(2026, 11, 2), amount: -54.9, remoteName: "REWE", purpose: "Einkauf", fundsCode: "", transactionType: "", customerReference: "", bankReference: "" }],
      }],
    } as never);

    expect(await connect("s1", { ...LOGIN, saved })).toMatchObject({ state: "ready" });
    expect(await fetchStatements("s1", "DE89370400440532013000", "2026-11-01")).toMatchObject({ state: "tan", reference: "REF2" });
    const done = await sendTan("s1", "REF2", null);
    expect(done).toMatchObject({
      state: "statements",
      account: "DE89370400440532013000",
      statements: [{ format: "mt940", iban: "DE89370400440532013000", txs: [{ date: "2026-12-02", amount: -54.9, payee: "REWE", purpose: "Einkauf" }], balance: { amount: 945.1, date: "2026-12-03" } }],
    });
  });

  describe("bank that wants the TAN device named", () => {
    const volksbank = {
      ...bpd,
      allowedTransactions: [...bpd.allowedTransactions, { transId: "HKTAB", versions: [5], tanRequired: false }],
      supportedTanMethods: [{ ...methods[0], id: 946, name: "SecureGo plus", activeTanMedia: [], tanMediaRequirement: 2 }],
      availableTanMethodIds: [946],
    };
    const info = () => structuredClone({ systemId: "SYS1", bpd: volksbank, upd, bankMessages: [] }) as unknown as BankingInformation;
    const refused = { success: false, requiresTan: false, bankAnswers: [{ code: 9050, text: "Die Nachricht enthält Fehler." }, { code: 9210, text: "Die Gerätebezeichnung ist unbekannt." }] };
    /** Accepts only the given device; forgets the names like lib-fints does with a new BPD. */
    const bank = (valid: string, names: string[]) => {
      const sent: (string | undefined)[] = [];
      vi.spyOn(FinTSClient.prototype, "synchronize").mockImplementation(async function (this: FinTSClient) {
        const chosen = this.config.selectedTanMethod;
        if (chosen) {
          sent.push(this.config.tanMediaName);
          if (this.config.tanMediaName !== valid) return refused;
        }
        this.config.bankingInformation = info();
        return { ...ok };
      } as never);
      const ask = vi.spyOn(FinTSClient.prototype, "getTanMedia").mockImplementation(async function (this: FinTSClient) {
        this.config.selectedTanMethod!.activeTanMedia = names;
        return { ...ok, tanMediaList: names };
      } as never);
      return { sent, ask };
    };

    it("takes the only device and never sends a made-up name", async () => {
      const b = bank("iPhone Anna", ["iPhone Anna"]);
      const step = await connect("s1", LOGIN);
      expect(step).toMatchObject({ state: "ready", saved: { tanMethodId: 946, tanMediaName: "iPhone Anna" } });
      expect(b.sent).toEqual(["iPhone Anna"]);
    });

    it("lets the user choose between several devices", async () => {
      const b = bank("iPad", ["iPhone Anna", "iPad"]);
      expect(await connect("s1", LOGIN)).toEqual({
        state: "chooseTan", device: true, methods: [{ id: 0, name: "iPhone Anna", decoupled: true }, { id: 1, name: "iPad", decoupled: true }],
      });
      expect(await selectTanMethod("s1", 1)).toMatchObject({ state: "ready", saved: { tanMediaName: "iPad" } });
      expect(b.sent).toEqual(["iPad"]);
    });

    it("heals a connection saved without a device, and uses a saved one without asking", async () => {
      const b = bank("iPhone Anna", ["iPhone Anna"]);
      const step = await connect("s1", { ...LOGIN, saved: { bankingInformation: info(), tanMethodId: 946, tanMediaName: null } });
      if (step.state !== "ready") throw new Error("not ready");
      expect(b.ask).toHaveBeenCalledTimes(1);
      expect(await connect("s1", { ...LOGIN, saved: step.saved })).toMatchObject({ state: "ready" });
      expect(b.ask).toHaveBeenCalledTimes(1);
    });

    it("asks again when the saved device is gone, but only once", async () => {
      const saved = { bankingInformation: info(), tanMethodId: 946, tanMediaName: "Altes iPhone" };
      const b = bank("iPhone Neu", ["iPhone Neu"]);
      expect(await connect("s1", { ...LOGIN, saved: structuredClone(saved) })).toMatchObject({ state: "ready", saved: { tanMediaName: "iPhone Neu" } });
      expect(b.sent).toEqual(["Altes iPhone", "iPhone Neu"]);
      vi.restoreAllMocks();
      const c = bank("nie", ["iPhone Neu"]);
      expect(await connect("s1", { ...LOGIN, saved: structuredClone(saved) })).toMatchObject({ state: "error" });
      expect(c.sent).toHaveLength(2);
      expect(c.ask).toHaveBeenCalledTimes(1);
    });

    it("a wrong PIN is not tried a second time", async () => {
      const b = bank("x", ["x"]);
      const sync = vi.spyOn(FinTSClient.prototype, "synchronize").mockResolvedValue({ success: false, requiresTan: false, bankAnswers: [{ code: 9910, text: "PIN falsch" }] } as never);
      expect(await connect("s1", { ...LOGIN, saved: { bankingInformation: info(), tanMethodId: 946, tanMediaName: "x" } })).toEqual({ state: "error", message: "PIN falsch" });
      expect(sync).toHaveBeenCalledTimes(1);
      expect(b.ask).not.toHaveBeenCalled();
    });
  });

  it("passes on the bank's error messages and unknown accounts", async () => {
    vi.spyOn(FinTSClient.prototype, "synchronize").mockResolvedValue({
      success: false, requiresTan: false, bankAnswers: [{ code: 9910, text: "PIN falsch" }, { code: 3920, text: "Zugelassene TAN-Verfahren" }],
    } as never);
    expect(await connect("s1", LOGIN)).toEqual({ state: "error", message: "PIN falsch" });
    await expect(fetchStatements("nope", "x", null)).rejects.toThrow(/abgelaufen/);
  });
});
