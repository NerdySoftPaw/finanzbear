import type { ForecastPoint } from "../types";
import { fmtDate, money } from "../util";
import { t } from "../i18n";

const DAY = 86_400_000;

/** Expected balance over the next days as a step line, with the zero line when it's crossed. */
export function Sparkline({ points, days }: { points: ForecastPoint[]; days: number }) {
  if (points.length < 2) return null;
  const w = 200;
  const h = 36;
  const t0 = Date.parse(points[0].date);
  const values = points.map((p) => p.balance);
  const lo = Math.min(0, ...values);
  const hi = Math.max(...values, lo + 1);
  const x = (d: string) => ((Date.parse(d) - t0) / DAY / days) * w;
  const y = (v: number) => h - 2 - ((v - lo) / (hi - lo)) * (h - 4);
  let d = `M0,${y(points[0].balance)}`;
  for (const p of points.slice(1)) d += ` H${x(p.date).toFixed(1)} V${y(p.balance).toFixed(1)}`;
  d += ` H${w}`;
  const negative = values.some((v) => v < 0);
  const low = points.reduce((a, b) => (b.balance < a.balance ? b : a));
  return (
    <svg className={`sparkline ${negative ? "neg" : ""}`} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img">
      <title>{t("w.planning.spark.lowest", { amount: money(low.balance), date: fmtDate(low.date) })}</title>
      {lo < 0 && <line x1="0" x2={w} y1={y(0)} y2={y(0)} className="zero" />}
      <path d={d} />
    </svg>
  );
}
