import { useState } from "react";
import type { Summary } from "../types";
import { fmtDate, months as monthNames, monthsLong, money, formatLocale } from "../util";
import { t as tr } from "../i18n";

const W = 640;
const H = 220;
const PAD = { top: 16, right: 16, bottom: 28, left: 56 };
const innerW = W - PAD.left - PAD.right;
const innerH = H - PAD.top - PAD.bottom;

/** "Nice" axis ticks covering [min, max]. */
function ticks(min: number, max: number, count = 4): number[] {
  const span = max - min || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  // Cover the whole range: the last tick is at or above `max`.
  for (let v = Math.floor(min / step) * step; out.length === 0 || out[out.length - 1] < max; v += step) out.push(Math.round(v * 100) / 100);
  return out;
}

const short = (v: number) =>
  Math.abs(v) >= 1000 ? tr("w.planning.forecast.thousands", { n: (v / 1000).toLocaleString(formatLocale(), { maximumFractionDigits: 1 }) }) : `${Math.round(v)} €`;

/** Monthly household balance (income − costs − instalments − savings) of the plan year. */
export function BalanceChart({ summary }: { summary: Summary }) {
  const [hover, setHover] = useState<number | null>(null);
  const months = Array.from({ length: 12 }, (_, m) => {
    let inc = 0;
    let out = 0;
    for (const r of summary.planRows) {
      if (r.kind === "income") inc += r.months[m];
      else out += r.months[m];
    }
    return { inc, out, bal: inc - out };
  });
  const vals = months.map((m) => m.bal);
  const t = ticks(Math.min(0, ...vals), Math.max(0, ...vals));
  const lo = t[0];
  const hi = t[t.length - 1];
  const y = (v: number) => PAD.top + innerH - ((v - lo) / (hi - lo || 1)) * innerH;
  const slot = innerW / 12;
  const bw = Math.min(28, slot - 6);
  const extreme = vals.indexOf(Math.min(...vals));

  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={tr("w.planning.analysis.monthBalance", { year: summary.planYear })} onMouseLeave={() => setHover(null)}>
        {t.map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} className={v === 0 ? "axis-zero" : "grid"} />
            <text x={PAD.left - 8} y={y(v) + 4} className="tick" textAnchor="end">
              {short(v)}
            </text>
          </g>
        ))}
        {months.map((m, i) => {
          const x = PAD.left + i * slot + (slot - bw) / 2;
          const top = y(Math.max(0, m.bal));
          const h = Math.max(1, Math.abs(y(m.bal) - y(0)));
          const r = Math.min(4, h / 2);
          // Rounded data end, square at the baseline.
          const d =
            m.bal >= 0
              ? `M${x},${top + h} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${top + h} Z`
              : `M${x},${top} V${top + h - r} Q${x},${top + h} ${x + r},${top + h} H${x + bw - r} Q${x + bw},${top + h} ${x + bw},${top + h - r} V${top} Z`;
          return (
            <g key={i} onMouseEnter={() => setHover(i)}>
              <rect x={PAD.left + i * slot} y={PAD.top} width={slot} height={innerH} fill="transparent" />
              {Math.abs(m.bal) >= 0.5 && <path d={d} className={`bar-mark ${m.bal < 0 ? "neg" : "pos"} ${hover === i ? "hl" : ""}`} />}
              <text x={x + bw / 2} y={H - 8} className="tick" textAnchor="middle">
                {monthNames()[i]}
              </text>
              {i === extreme && m.bal < 0 && (
                <text x={x + bw / 2} y={y(m.bal) + 14} className="value-label" textAnchor="middle">
                  {short(m.bal)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div className="chart-tip" style={{ left: `${((PAD.left + hover * slot + slot / 2) / W) * 100}%` }}>
          <strong>
            {monthsLong()[hover]} {summary.planYear}
          </strong>
          <span>{tr("w.planning.charts.income", { amount: money(months[hover].inc) })}</span>
          <span>{tr("w.planning.charts.spending", { amount: money(months[hover].out) })}</span>
          <span className={months[hover].bal < 0 ? "error" : ""}>{tr("w.planning.charts.balance", { amount: money(months[hover].bal) })}</span>
        </div>
      )}
    </div>
  );
}

/** Savings and outstanding debt over the next 24 months. */
export function OutlookChart({ summary }: { summary: Summary }) {
  const [hover, setHover] = useState<number | null>(null);
  const pts = summary.outlook;
  if (pts.length === 0) return null;
  const t = ticks(0, Math.max(1, ...pts.map((p) => Math.max(p.savings, p.debt))));
  const hi = t[t.length - 1];
  const x = (i: number) => PAD.left + (i / (pts.length - 1)) * innerW;
  const y = (v: number) => PAD.top + innerH - (v / (hi || 1)) * innerH;
  const path = (key: "savings" | "debt") => pts.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(p[key])}`).join(" ");
  const label = (m: string) => {
    const [yy, mm] = m.split("-").map(Number);
    return mm === 1 || m === pts[0].month ? `${monthNames()[mm - 1]} ${String(yy).slice(2)}` : monthNames()[mm - 1];
  };
  const last = pts[pts.length - 1];
  const showDebt = pts.some((p) => p.debt > 0);
  const showSavings = pts.some((p) => p.savings > 0);

  return (
    <div className="chart">
      <div className="chart-legend">
        {showSavings && (
          <span>
            <i className="key series-1" /> {tr("w.planning.savingsBalance")}
          </span>
        )}
        {showDebt && (
          <span>
            <i className="key series-2" /> {tr("w.planning.debtRemaining")}
          </span>
        )}
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={tr("w.planning.charts.outlookLabel")}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - box.left) / box.width) * W;
          setHover(Math.max(0, Math.min(pts.length - 1, Math.round(((px - PAD.left) / innerW) * (pts.length - 1)))));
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
        {pts.map((p, i) =>
          i % 3 === 0 ? (
            <text key={p.month} x={x(i)} y={H - 8} className="tick" textAnchor="middle">
              {label(p.month)}
            </text>
          ) : null,
        )}
        {showSavings && <path d={path("savings")} className="line-mark series-1" />}
        {showDebt && <path d={path("debt")} className="line-mark series-2" />}
        {hover !== null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + innerH} className="crosshair" />
            {showSavings && <circle cx={x(hover)} cy={y(pts[hover].savings)} r={4} className="dot series-1" />}
            {showDebt && <circle cx={x(hover)} cy={y(pts[hover].debt)} r={4} className="dot series-2" />}
          </g>
        )}
        {/* End labels in the series' own position; the higher value above, the lower one below. */}
        {showSavings && (
          <text
            x={x(pts.length - 1) - 4}
            y={last.savings >= last.debt || !showDebt ? y(last.savings) - 8 : y(last.savings) + 16}
            className="value-label"
            textAnchor="end"
          >
            {short(last.savings)}
          </text>
        )}
        {showDebt && last.debt > 0 && (
          <text
            x={x(pts.length - 1) - 4}
            y={last.debt > last.savings || !showSavings ? y(last.debt) - 8 : y(last.debt) + 16}
            className="value-label"
            textAnchor="end"
          >
            {short(last.debt)}
          </text>
        )}
      </svg>
      {hover !== null && (
        <div className="chart-tip" style={{ left: `${(x(hover) / W) * 100}%` }}>
          <strong>{tr("w.planning.charts.endOf", { month: `${monthsLong()[Number(pts[hover].month.slice(5)) - 1]} ${pts[hover].month.slice(0, 4)}` })}</strong>
          {showSavings && <span>{tr("w.planning.charts.savingsValue", { amount: money(pts[hover].savings) })}</span>}
          {showDebt && <span>{tr("w.planning.charts.debtValue", { amount: money(pts[hover].debt) })}</span>}
        </div>
      )}
      {summary.debtFreeOn && (
        <p className="chart-note">
          {tr("w.planning.charts.debtFreeOn")} <strong>{fmtDate(summary.debtFreeOn)}</strong>
        </p>
      )}
    </div>
  );
}
