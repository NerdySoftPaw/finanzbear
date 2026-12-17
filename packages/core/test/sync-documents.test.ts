import { expect, it } from "vitest";
import { assemble, explode, parseProject } from "../src/sync";

it("explode/assemble keeps expense documents", () => {
  const p = parseProject({
    year: 2026,
    referenceMonth: "2026-11",
    persons: [{ id: "p1", name: "Kevin" }],
    expenses: [
      { id: "e1", date: "2026-11-02", amount: 42.5, paidBy: "p1", description: "Baumarkt", documents: { "17": { title: "Quittung", added: "2026-11-02" } } },
      { id: "e2", date: "2026-11-03", amount: 10, paidBy: "p1" },
    ],
  });
  const ents = explode(p);
  const e1 = ents.find((e) => e.kind === "expense" && e.id === "e1")!;
  expect(e1.data["doc.17"]).toEqual({ title: "Quittung", added: "2026-11-02" });
  expect(e1.data.documents).toBeUndefined();
  const back = assemble(ents.map((e, i) => ({ ...e, createdSeq: i })), 2026, "2026-11");
  expect(back.expenses.find((e) => e.id === "e1")?.documents).toEqual({ "17": { title: "Quittung", added: "2026-11-02" } });
  expect(back.expenses.find((e) => e.id === "e2")?.documents ?? {}).toEqual({});
});
