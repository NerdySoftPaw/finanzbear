import { describe, expect, it } from "vitest";
import { assembleWithErrors, explode, parseProject, projectToJson, validate } from "../src/sync";
import { diff, fixtures, json, liveEntities, oracle } from "./harness";

const o = oracle!;

describe.skipIf(!oracle)("sync = Rust", () => {
  for (const { name, project } of fixtures()) {
    it(`explode ${name}`, () => {
      const p = parseProject(json(project));
      const rust = JSON.parse(o.explode(JSON.stringify(project)) as string);
      expect(diff(json(explode(p)), rust)).toBeNull();
    });
    it(`parse/serialise ${name}`, () => {
      const rust = JSON.parse(o.assemble(JSON.stringify(json(explode(parseProject(json(project)))).map((e: object, i: number) => ({ ...e, createdSeq: i }))), project.year, project.referenceMonth) as string);
      expect(diff(json(projectToJson(parseProject(json(project)))), rust)).toBeNull();
    });
  }

  it("assemble live entities", () => {
    const ents = liveEntities();
    if (!ents) return;
    for (const month of ["2026-10", "2026-11"]) {
      const [p, errors] = assembleWithErrors(ents, 2026, month);
      const rust = JSON.parse(o.assemble(JSON.stringify(ents), 2026, month) as string);
      expect(errors).toEqual([]);
      expect(diff(json(projectToJson(p)), rust)).toBeNull();
    }
  });

  it("rejects invalid entities like serde", () => {
    expect(() => validate("debt", "x", { name: "a", owner: "joint", provider: "", kind: "loan", amount: "viel", firstDueDate: "2026-01-01" })).toThrow();
    expect(() => validate("cost", "x", { name: "a", amount: 1, interval: "monthly", startDate: "2026-01-01", owner: "joint", "doc.1": null })).not.toThrow();
    expect(() => validate("rule", "r", { target: "cost:a:b" })).toThrow();
    expect(() => validate("scenario", "s", { "e|cost|x": { del: true } })).toThrow();
    expect(() => validate("scenario", "s", { name: "a", "e|cost|x": { set: { amount: 1 } } })).not.toThrow();
  });
});
