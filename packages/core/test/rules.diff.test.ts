import { describe, expect, it } from "vitest";
import { apply, applyRuleTo, payeeKey, ruleFits, suggest } from "../src/rules";
import { parseProject, projectToJson } from "../src/sync";
import type { Project, Rule } from "../src/types";
import { diff, fixtures, json, oracle } from "./harness";

const o = oracle!;

/** Rules learned from the existing assignments; the assignments themselves removed. */
function withRules(project: Project): Project {
  const p = parseProject(json(project));
  const rules: Rule[] = [];
  for (const b of p.bookings) {
    const m = b.matched;
    if (!m || m === "none" || m.startsWith("transfer:")) continue;
    const [kind, rest] = [m.slice(0, m.indexOf(":")), m.slice(m.indexOf(":") + 1)];
    const entity = rest.slice(0, rest.lastIndexOf(":"));
    if (!["cost", "income", "debt"].includes(kind) || entity.includes(":")) continue;
    const r = suggest(b, `${kind}:${entity}`, `r${rules.length}`, "test");
    if (r && !rules.some((x) => x.target === r.target && x.payee === r.payee && x.iban === r.iban)) rules.push(r);
  }
  rules.push({ id: "nothing", target: "none", account: "", payee: "paypal", iban: "", purpose: "", tolerance: 0.3, createdBy: "" });
  return { ...p, rules, bookings: p.bookings.map((b) => ({ ...b, matched: b.matched?.startsWith("transfer:") ? b.matched : null })), matches: [] };
}

describe.skipIf(!oracle)("rules = Rust", () => {
  for (const { name, project } of fixtures()) {
    it(`payeeKey/ruleFits/suggest ${name}`, () => {
      const p = withRules(project);
      for (const b of p.bookings) {
        expect(payeeKey(b.payee, b.purpose)).toBe(o.payeeKey(b.payee, b.purpose));
        expect(json(suggest(b, "cost:x", "id", "me"))).toEqual(JSON.parse(o.suggestRule(JSON.stringify(b), "cost:x", "id", "me") as string));
        for (const r of p.rules.slice(0, 8)) expect(ruleFits(r, b)).toBe(o.ruleFits(JSON.stringify(r), JSON.stringify(b)));
      }
    });
    for (const today of ["2026-11-22", "2026-10-20"])
      it(`apply ${name} @ ${today}`, () => {
        const p = withRules(project);
        const rust = JSON.parse(o.applyRules(JSON.stringify(p), today) as string);
        const ts = apply(p, today);
        expect(diff(ts ? json(projectToJson(ts)) : null, rust)).toBeNull();
      });
    it(`applyRuleTo ${name}`, () => {
      const p = withRules(project);
      const ids = p.bookings.map((b) => b.id);
      for (const r of p.rules.slice(0, 5)) {
        const rust = JSON.parse(o.applyRuleTo(JSON.stringify(p), JSON.stringify(r), JSON.stringify(ids)) as string);
        const [tp, n] = applyRuleTo(p, r, new Set(ids));
        expect(diff(json({ project: projectToJson(tp), assigned: n }), rust)).toBeNull();
      }
    });
  }
});
