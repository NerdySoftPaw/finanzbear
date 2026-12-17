import { importStatementFile, parseStatementFile, statementSummary } from "@finanzbear/client/import/statement";
import { useMemo, useState } from "react";
import {
  analyze,
  decode,
  transactions,
  type Mapping,
  type Parsed,
} from "../import/csv";
import {
  findRecurring,
  isDuplicate,
  type Suggestion,
} from "../import/recurring";
import {
  INTERVALS,
  JOINT,
  type Debt,
  type Entry,
  type Interval,
  type Project,
} from "../types";
import {
  fmtDate,
  money,
  newId,
  nextOccurrence,
  ownerOptions,
  accountOptions,
  todayIso,
} from "../util";
import { AmountInput, OwnerSelect } from "./Fields";
import { ReconcilePanel } from "./ReconcilePanel";
import { accountByIban } from "../import/bookings";

interface Row extends Suggestion {
  selected: boolean;
  duplicate: boolean;
  /** Debts only: remaining amount (not in the statement). */
  remaining: number | null;
}

const KIND_LABEL = {
  cost: "Kosten",
  income: "Einkommen",
  debt: "Rate",
} as const;

/** Bank statement → suggested recurring costs, incomes and instalments (all parsed locally). */
export function ImportDialog({
  project,
  onImport,
  onReconcile,
  onClose,
}: {
  project: Project;
  onImport: (add: { costs: Entry[]; incomes: Entry[]; debts: Debt[] }) => void;
  onReconcile: (project: Project, summary: string) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<"find" | "reconcile">(
    project.costs.length + project.debts.length > 0 ? "reconcile" : "find",
  );
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [owner, setOwner] = useState(project.persons[0]?.id ?? JOINT);
  const [rows, setRows] = useState<Row[]>([]);
  // Reconcile: keep the bookings on an account (booking list + balance).
  const [keep, setKeep] = useState(true);
  const [account, setAccount] = useState(project.persons[0]?.id ?? JOINT);

  const txs = useMemo(() => (parsed ? transactions(parsed) : []), [parsed]);

  const load = async (file: File) => {
    setError(null);
    const text = decode(await file.arrayBuffer());
    // CAMT and MT940 carry IBAN and balance: imported right away (bookings, balance, rules).
    const statements = parseStatementFile(text);
    if (statements.length > 0 && statements[0].format !== "csv") {
      const r = importStatementFile(project, text, todayIso());
      onReconcile(r.project, statementSummary(r.results));
      return;
    }
    const p = analyze(text);
    const byIban = accountByIban(project, text);
    if (byIban) setAccount(byIban);
    if (!p) {
      setError(
        "Das Format wurde nicht erkannt. Ist es ein CSV-Export der Umsätze?",
      );
      return;
    }
    setParsed(p);
    suggest(p);
  };

  const suggest = (p: Parsed) => {
    const found = findRecurring(transactions(p));
    setRows(
      found.map((s) => ({
        ...s,
        duplicate: isDuplicate(s, project),
        selected: !isDuplicate(s, project) && s.kind !== "debt",
        remaining: null,
      })),
    );
  };

  const setMapping = (patch: Partial<Mapping>) => {
    if (!parsed) return;
    const next = { ...parsed, mapping: { ...parsed.mapping, ...patch } };
    setParsed(next);
    suggest(next);
  };

  const update = (key: string, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const chosen = rows.filter(
    (r) => r.selected && (r.kind !== "debt" || (r.remaining ?? 0) > 0),
  );

  const apply = () => {
    const today = todayIso();
    const add = {
      costs: [] as Entry[],
      incomes: [] as Entry[],
      debts: [] as Debt[],
    };
    for (const r of chosen) {
      if (r.kind === "debt") {
        add.debts.push({
          id: newId(),
          name: r.name,
          owner,
          provider: r.provider || "Sonstiges",
          kind: "installments",
          purchaseDate: null,
          amount: 0,
          interestRate: 0,
          rate: r.amount,
          count: 0,
          interval: r.interval,
          firstDueDate: nextOccurrence(r.lastDate, r.interval, today),
          currentBalance: r.remaining,
          note: "aus Kontoauszug",
          overrides: {},
        });
      } else {
        const entry: Entry = {
          id: newId(),
          name: r.name,
          amount: r.amount,
          interval: r.interval,
          startDate: r.lastDate,
          endDate: null,
          owner,
          category: r.category,
          note: "aus Kontoauszug",
        };
        (r.kind === "income" ? add.incomes : add.costs).push(entry);
      }
    }
    onImport(add);
  };

  const dates = txs.map((t) => t.date).sort();
  const col = (label: string, value: number, key: keyof Mapping) => (
    <label className="field">
      <span>{label}</span>
      <select
        value={value}
        onChange={(e) =>
          setMapping({
            [key]:
              key === "payee"
                ? [Number(e.target.value)]
                : Number(e.target.value),
          } as Partial<Mapping>)
        }
      >
        <option value={-1}>–</option>
        {parsed!.header.map((h, i) => (
          <option key={i} value={i}>
            {h || `Spalte ${i + 1}`}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal sheet import-modal"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="sheet-handle" />
        <h2>Kontoauszug</h2>
        <div className="chips">
          <button
            className={`chip ${mode === "reconcile" ? "active" : ""}`}
            onClick={() => setMode("reconcile")}
          >
            Mit Plan abgleichen
          </button>
          <button
            className={`chip ${mode === "find" ? "active" : ""}`}
            onClick={() => setMode("find")}
          >
            Neue Einträge finden
          </button>
        </div>
        <p className="muted small">
          CSV-Export der Umsätze (Sparkasse, Volksbank, ING, DKB, Comdirect,
          N26, Revolut, C24, PayPal …). Die Datei wird auf diesem Gerät
          ausgewertet. Beim Abgleich mit „Buchungen speichern“ landen die
          Umsätze im gewählten Konto (Buchungsliste und Kontostand), sonst
          nur die Einträge, die du übernimmst. Tipp: mindestens 3 Monate
          exportieren.
        </p>
        <input
          type="file"
          accept=".csv,.txt,.xml,.sta,.mt940,text/csv,text/xml,application/xml"
          onChange={(e) => e.target.files?.[0] && load(e.target.files[0])}
        />
        {error && <p className="error">{error}</p>}

        {parsed && mode === "reconcile" && (
          <div className="form-row keep-row">
            <label className="inline-check">
              <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Buchungen speichern auf
            </label>
            <select value={account} disabled={!keep} onChange={(e) => setAccount(e.target.value)}>
              {accountOptions(project).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        )}
        {parsed && mode === "reconcile" && (
          <ReconcilePanel
            key={txs.length + parsed.source}
            project={project}
            txs={txs}
            storeOn={keep ? account : null}
            onApply={onReconcile}
            onClose={onClose}
          />
        )}

        {parsed && mode === "find" && (
          <>
            <p className="small">
              Erkannt: <strong>{parsed.source}</strong> · {txs.length} Umsätze
              {dates.length > 0 &&
                ` · ${fmtDate(dates[0])} – ${fmtDate(dates[dates.length - 1])}`}
            </p>
            <details className="small">
              <summary>Spaltenzuordnung prüfen</summary>
              <div className="form-row">
                {col("Datum", parsed.mapping.date, "date")}
                {col("Betrag", parsed.mapping.amount, "amount")}
              </div>
              <div className="form-row">
                {col("Empfänger", parsed.mapping.payee[0] ?? -1, "payee")}
                {col("Verwendungszweck", parsed.mapping.purpose, "purpose")}
              </div>
            </details>
            <label className="field">
              <span>Das Konto gehört</span>
              <OwnerSelect
                value={owner}
                options={ownerOptions(project)}
                onChange={setOwner}
              />
            </label>

            {rows.length === 0 ? (
              <p className="muted">
                Keine regelmäßigen Zahlungen gefunden – ein längerer Zeitraum
                hilft.
              </p>
            ) : (
              <div className="import-list">
                {rows.map((r) => (
                  <div
                    key={r.key}
                    className={`import-row ${r.selected ? "" : "off"}`}
                  >
                    <input
                      type="checkbox"
                      checked={r.selected}
                      onChange={(e) =>
                        update(r.key, { selected: e.target.checked })
                      }
                    />
                    <div className="import-main">
                      <input
                        value={r.name}
                        onChange={(e) =>
                          update(r.key, { name: e.target.value })
                        }
                      />
                      <span className="muted small">
                        <span className={`badge kind-${r.kind}`}>
                          {KIND_LABEL[r.kind]}
                        </span>{" "}
                        {r.count}× · zuletzt {fmtDate(r.lastDate)}
                        {r.duplicate && (
                          <span className="badge"> schon vorhanden?</span>
                        )}
                      </span>
                    </div>
                    <div className="import-fields">
                      <AmountInput
                        value={r.amount}
                        onChange={(v) => update(r.key, { amount: v ?? 0 })}
                      />
                      <select
                        value={r.interval}
                        onChange={(e) =>
                          update(r.key, {
                            interval: e.target.value as Interval,
                          })
                        }
                      >
                        {INTERVALS.filter((i) => i.value !== "once").map(
                          (i) => (
                            <option key={i.value} value={i.value}>
                              {i.label}
                            </option>
                          ),
                        )}
                      </select>
                      {r.kind === "debt" ? (
                        <AmountInput
                          allowEmpty
                          value={r.remaining}
                          placeholder="Restbetrag"
                          onChange={(v) =>
                            update(r.key, {
                              remaining: v,
                              selected: (v ?? 0) > 0,
                            })
                          }
                        />
                      ) : r.kind === "cost" ? (
                        <input
                          value={r.category}
                          placeholder="Kategorie"
                          onChange={(e) =>
                            update(r.key, { category: e.target.value })
                          }
                        />
                      ) : (
                        <span />
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {!(parsed && mode === "reconcile") && (
          <div className="actions sheet-actions">
            <button onClick={onClose}>Abbrechen</button>
            <button
              className="primary"
              disabled={chosen.length === 0}
              onClick={apply}
            >
              {chosen.length} übernehmen
              {chosen.length > 0 &&
                ` (${money(chosen.filter((r) => r.kind !== "income").reduce((a, r) => a + r.amount, 0))})`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
