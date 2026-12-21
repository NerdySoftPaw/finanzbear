// "Vorhersage": month-by-month rest, account balance and remaining debt. In planning
// mode the scenario (series-2) is drawn over the real plan (series-1).
import { useEffect, useMemo, useState } from "react";
import { coreReady, projection as computeProjection } from "../core";
import type { Project, Projection, ProjectionMonth } from "../types";
import { fmtDate, MONTHS, MONTHS_LONG, money, formatLocale } from "../util";
import { forecastStats } from "../planning";

const HORIZONS = [12, 24, 36, 60];
const HORIZON_KEY = "finanzbear.forecast.months";

const W = 640;
const H = 220;
const PAD = { top: 16, right: 16, bottom: 28, left: 60 };
const innerW = W - PAD.left - PAD.right;
const innerH = H - PAD.top - PAD.bottom;

function ticks(min: number, max: number, count = 4): number[] {
  const span = max - min || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.floor(min / step) * step; out.length === 0 || out[out.length - 1] < max; v += step) out.push(Math.round(v * 100) / 100);
  return out;
}

const short = (v: number) =>
  Math.abs(v) >= 1000 ? `${(v / 1000).toLocaleString(formatLocale(), { maximumFractionDigits: 1 })} T€` : `${Math.round(v)} €`;
const monthLabel = (m: string) => {
  const [y, mm] = m.split("-").map(Number);
  return `${MONTHS_LONG[mm - 1]} ${y}`;
};
const signed = (v: number) => `${v > 0 ? "+" : ""}${money(v)}`;

interface Series {
  label: string;
  cls: "series-1" | "series-2";
  values: (number | null)[];
}

/** Line chart over months with crosshair tooltip; one or two series, one axis. */
export function MonthChart({
  months,
  series,
  title,
  detail,
}: {
  months: string[];
  series: Series[];
  title: string;
  detail?: (i: number) => React.ReactNode;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const same = series.length > 1 && series[0].values.every((v, i) => Math.abs((v ?? 0) - (series[1].values[i] ?? 0)) < 0.5);
  if (all.length === 0) return null;
  const t = ticks(Math.min(0, ...all), Math.max(0, ...all));
  const lo = t[0];
  const hi = t[t.length - 1];
  const n = months.length;
  const x = (i: number) => PAD.left + (n === 1 ? innerW / 2 : (i / (n - 1)) * innerW);
  const y = (v: number) => PAD.top + innerH - ((v - lo) / (hi - lo || 1)) * innerH;
  const path = (vals: (number | null)[]) =>
    vals.map((v, i) => (v === null ? "" : `${i && vals[i - 1] !== null ? "L" : "M"}${x(i)},${y(v)}`)).join(" ");
  const every = n > 36 ? 6 : n > 12 ? 3 : 1;
  const last = n - 1;

  return (
    <div className="chart">
      {series.length > 1 && (
        <div className="chart-legend">
          {series.map((s) => (
            <span key={s.label}>
              <i className={`key ${s.cls}`} /> {s.label}
            </span>
          ))}
        </div>
      )}
      {same && <p className="muted small">Im Planspiel genauso wie in der echten Planung.</p>}
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={title}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - box.left) / box.width) * W;
          setHover(Math.max(0, Math.min(last, Math.round(((px - PAD.left) / innerW) * last))));
        }}
      >
        {t.map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} className={v === 0 ? "axis-zero" : "grid"} />
            <text x={PAD.left - 8} y={y(v) + 4} className="tick" textAnchor="end">
              {short(v)}
            </text>
          </g>
        ))}
        {months.map((m, i) =>
          i % every === 0 ? (
            <text key={m} x={x(i)} y={H - 8} className="tick" textAnchor="middle">
              {MONTHS[Number(m.slice(5)) - 1]}
              {Number(m.slice(5)) === 1 || i === 0 ? ` ${m.slice(2, 4)}` : ""}
            </text>
          ) : null,
        )}
        {series.map((s) => (
          <path key={s.label} d={path(s.values)} className={`line-mark ${s.cls}`} />
        ))}
        {/* End point of each line. */}
        {series.map((s) => {
          const v = s.values[last];
          return v === null ? null : <circle key={s.label} cx={x(last)} cy={y(v)} r={4} className={`dot ${s.cls}`} />;
        })}
        {hover !== null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + innerH} className="crosshair" />
            {series.map((s) => {
              const v = s.values[hover];
              return v === null ? null : <circle key={s.label} cx={x(hover)} cy={y(v)} r={4} className={`dot ${s.cls}`} />;
            })}
          </g>
        )}
      </svg>
      {hover !== null && (
        <div className="chart-tip" style={{ left: `${(x(hover) / W) * 100}%` }}>
          <strong>{monthLabel(months[hover])}</strong>
          {series.map((s) => (
            <span key={s.label}>
              {series.length > 1 && <i className={`key ${s.cls}`} />} {series.length > 1 ? `${s.label} ` : ""}
              {s.values[hover] === null ? "–" : money(s.values[hover]!)}
            </span>
          ))}
          {detail?.(hover)}
        </div>
      )}
    </div>
  );
}

function Tile({ label, value, delta, good }: { label: string; value: string; delta?: string | null; good?: boolean | null }) {
  return (
    <div className="card stat-tile">
      <div className="muted small">{label}</div>
      <strong className="stat-value">{value}</strong>
      {delta && <div className={`small stat-delta ${good === true ? "pos" : good === false ? "neg" : ""}`}>{delta}</div>}
    </div>
  );
}

export function Forecast({
  project,
  real,
  scenarioName,
  others = [],
}: {
  project: Project;
  real: Project | null;
  scenarioName?: string;
  /** Other scenarios to compare the active one with (instead of the real plan). */
  others?: { id: string; name: string; project: Project }[];
}) {
  const [compareWith, setCompareWith] = useState("real");
  const other = others.find((o) => o.id === compareWith);
  const reference = real ? (other?.project ?? real) : null;
  const baseName = other ? `Planspiel „${other.name}“` : "Echte Planung";
  const baseShort = other ? `„${other.name}“` : "echt";
  const [months, setMonths] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem(HORIZON_KEY));
      return HORIZONS.includes(v) ? v : 24;
    } catch {
      return 24;
    }
  });
  const [table, setTable] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void coreReady.then(() => setReady(true));
  }, []);
  const choose = (m: number) => {
    setMonths(m);
    try {
      localStorage.setItem(HORIZON_KEY, String(m));
    } catch {
      /* ignore */
    }
  };

  const plan: Projection | null = useMemo(() => (ready ? computeProjection(project, months) : null), [ready, project, months]);
  const base: Projection | null = useMemo(() => (ready && reference ? computeProjection(reference, months) : null), [ready, reference, months]);
  if (!plan) return <div className="empty">Berechne Vorhersage …</div>;

  const labels = plan.months.map((m) => m.month);
  const compare = !!base;
  const two = (f: (m: ProjectionMonth) => number | null): Series[] =>
    compare
      ? [
          { label: baseName, cls: "series-1", values: base!.months.map(f) },
          { label: `Planspiel${scenarioName ? ` „${scenarioName}“` : ""}`, cls: "series-2", values: plan.months.map(f) },
        ]
      : [{ label: "Planung", cls: "series-1", values: plan.months.map(f) }];

  const stats = forecastStats(plan, base);
  const { restAvg, restDelta, freeDelta, interestDelta, balanceDelta, firstNegative, hasBalance, hasDebt, hasSavings } = stats;
  const lastPlan = plan.months[plan.months.length - 1];
  // The month from which the scenario differs, for the headline ("+180 €/Monat ab März 2027").
  const firstDiff = stats.firstDiff ?? -1;

  const persons = (i: number) =>
    plan.months[i].persons.map((p) => (
      <span key={p.id} className="muted">
        {p.name}: {money(p.rest)}
        {base ? ` (${baseShort} ${money(base.months[i].persons.find((q) => q.id === p.id)?.rest ?? 0)})` : ""}
      </span>
    ));

  return (
    <div className="overview forecast">
      <div className="toolbar-row">
        {compare && <h2 className="forecast-title">Planspiel gegen {other ? baseShort : "echte Planung"}</h2>}
        {real && others.length > 0 && (
          <label className="inline-check small">
            Vergleichen mit{" "}
            <select value={compareWith} onChange={(e) => setCompareWith(e.target.value)}>
              <option value="real">echter Planung</option>
              {others.map((o) => (
                <option key={o.id} value={o.id}>
                  Planspiel „{o.name}“
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="segmented horizon">
          {HORIZONS.map((h) => (
            <button key={h} className={months === h ? "active" : ""} onClick={() => choose(h)}>
              {h} Monate
            </button>
          ))}
        </div>
        <button className="link" onClick={() => setTable((t) => !t)}>
          {table ? "Diagramme" : "Als Tabelle"}
        </button>
      </div>

      {!compare && (
        <p className="muted small">
          Tipp: Über „Planspiel“ oben kannst du Raten, Sondertilgungen oder neue Kosten ausprobieren und hier mit der echten Planung vergleichen.
        </p>
      )}
      {compare && firstDiff >= 0 && base && (
        <p className="chart-note">
          Ab {monthLabel(plan.months[firstDiff].month)} bleiben im Planspiel{" "}
          <strong>{signed(plan.months[firstDiff].rest - base.months[firstDiff].rest)}</strong> pro Monat
          {plan.months[firstDiff].rest - base.months[firstDiff].rest >= 0 ? " mehr" : ""} übrig als {other ? `im Planspiel ${baseShort}` : "in der echten Planung"}.
        </p>
      )}

      <div className="cards stat-row">
        <Tile
          label={`Ø Rest pro Monat (${months} Monate)`}
          value={money(restAvg)}
          delta={restDelta !== null && Math.abs(restDelta) >= 0.5 ? `${signed(restDelta)} gegenüber ${baseShort}` : null}
          good={restDelta === null ? null : restDelta > 0}
        />
        <Tile
          label="Schuldenfrei am"
          value={plan.debtFreeOn ? fmtDate(plan.debtFreeOn) : hasDebt ? "nach dem Zeitraum" : "keine Schulden"}
          delta={freeDelta ? `${Math.abs(freeDelta)} Monate ${freeDelta > 0 ? "früher" : "später"}` : null}
          good={freeDelta ? freeDelta > 0 : null}
        />
        <Tile
          label="Noch zu zahlende Zinsen"
          value={money(plan.remainingInterest)}
          delta={interestDelta !== null && Math.abs(interestDelta) >= 0.5 ? `${money(Math.abs(interestDelta))} ${interestDelta > 0 ? "gespart" : "mehr"}` : null}
          good={interestDelta === null ? null : interestDelta > 0}
        />
        {hasBalance && lastPlan.accountBalance !== null && (
          <Tile
            label={`Kontostand ${monthLabel(lastPlan.month)}`}
            value={money(lastPlan.accountBalance)}
            delta={balanceDelta !== null && Math.abs(balanceDelta) >= 0.5 ? `${signed(balanceDelta)} gegenüber ${baseShort}` : null}
            good={balanceDelta === null ? null : balanceDelta > 0}
          />
        )}
        {lastPlan.reserveBalance !== null && (
          <Tile label={`Tagesgeld & Depot ${monthLabel(lastPlan.month)}`} value={money(lastPlan.reserveBalance)} delta="nicht im Kontostand enthalten" />
        )}
      </div>

      {firstNegative && (
        <div className="warnings">
          Im {monthLabel(firstNegative.month)} fehlen {money(-firstNegative.rest)}
          {compare ? " im Planspiel" : ""}.
        </div>
      )}

      {table ? (
        <div className="card table-wrap">
          <table className="forecast-table">
            <thead>
              <tr>
                <th>Monat</th>
                <th className="num">Rest</th>
                {compare && <th className="num">Rest {baseShort}</th>}
                {hasBalance && <th className="num">Kontostand</th>}
                {hasDebt && <th className="num">Restschuld</th>}
                {hasSavings && <th className="num">Erspartes</th>}
              </tr>
            </thead>
            <tbody>
              {plan.months.map((m, i) => (
                <tr key={m.month}>
                  <td>{monthLabel(m.month)}</td>
                  <td className={`num ${m.rest < 0 ? "error" : ""}`}>{money(m.rest)}</td>
                  {compare && <td className="num muted">{money(base!.months[i].rest)}</td>}
                  {hasBalance && <td className="num">{m.accountBalance === null ? "–" : money(m.accountBalance)}</td>}
                  {hasDebt && <td className="num">{money(m.debtRemaining)}</td>}
                  {hasSavings && <td className="num">{money(m.savingsBalance)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="cards forecast-charts">
          <div className="card">
            <h3>Rest pro Monat</h3>
            <p className="muted small">Einnahmen minus Kosten, Raten und Sparen im ganzen Haushalt</p>
            <MonthChart months={labels} series={two((m) => m.rest)} title="Rest pro Monat" detail={persons} />
          </div>
          {hasBalance && (
            <div className="card">
              <h3>Kontostand</h3>
              <p className="muted small">Erwarteter Stand aller Konten mit bekanntem Kontostand am Monatsende, laut Plan und üblicher Abweichung vom Plan</p>
              <MonthChart months={labels} series={two((m) => m.accountBalance)} title="Kontostand-Verlauf" />
            </div>
          )}
          {hasDebt && (
            <div className="card">
              <h3>Restschuld</h3>
              <p className="muted small">Offene Tilgung aller Kredite und Ratenzahlungen am Monatsende</p>
              <MonthChart months={labels} series={two((m) => m.debtRemaining)} title="Restschuld" />
            </div>
          )}
          {hasSavings && (
          <div className="card">
            <h3>Erspartes</h3>
            <p className="muted small">Guthaben aller Sparkonten am Monatsende</p>
            <MonthChart months={labels} series={two((m) => m.savingsBalance)} title="Sparguthaben" />
          </div>
          )}
        </div>
      )}

      {plan.debts.length > 0 && (
        <div className="card table-wrap">
          <h3>Kredite & Raten</h3>
          <table className="forecast-table">
            <thead>
              <tr>
                <th>Kredit</th>
                <th className="num">Rate</th>
                <th className="num">Restschuld</th>
                <th className="num">Zinsen offen</th>
                <th>Letzte Rate</th>
                {compare && <th>{other ? baseShort : "Echt"}</th>}
              </tr>
            </thead>
            <tbody>
              {plan.debts
                .slice()
                .sort((a, b) => (a.endDate ?? "9999").localeCompare(b.endDate ?? "9999"))
                .map((d) => {
                  const b = base?.debts.find((x) => x.id === d.id);
                  const moved = b && b.endDate !== d.endDate;
                  return (
                    <tr key={d.id}>
                      <td>{d.name}</td>
                      <td className="num">{money(d.monthlyRate)}</td>
                      <td className="num">{money(d.remaining)}</td>
                      <td className="num">{money(d.remainingInterest)}</td>
                      <td>{d.remaining > 0.005 && d.endDate ? fmtDate(d.endDate) : "erledigt"}</td>
                      {compare && <td className={moved ? "" : "muted"}>{b ? (b.endDate ? fmtDate(b.endDate) : "–") : "neu im Planspiel"}</td>}
                    </tr>
                  );
                })}
              {base?.debts
                .filter((b) => !plan.debts.some((d) => d.id === b.id))
                .map((b) => (
                  <tr key={b.id} className="muted">
                    <td>{b.name}</td>
                    <td colSpan={4}>im Planspiel entfernt</td>
                    <td>{b.endDate ? fmtDate(b.endDate) : "–"}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
