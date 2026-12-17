import { describe, expect, it } from "vitest";
import { nextOccurrence, parseAmount } from "./util";

describe("nextOccurrence", () => {
  it("continues the rhythm of the start date", () => {
    expect(nextOccurrence("2026-01-01", "monthly", "2026-10-17")).toBe("2026-11-01");
    expect(nextOccurrence("2026-01-31", "monthly", "2026-02-15")).toBe("2026-02-28");
    expect(nextOccurrence("2026-02-15", "quarterly", "2026-10-17")).toBe("2026-11-15");
    expect(nextOccurrence("2026-10-01", "biweekly", "2026-10-17")).toBe("2026-10-29");
    expect(nextOccurrence("2026-12-01", "monthly", "2026-10-17")).toBe("2026-12-01");
  });
});

describe("parseAmount", () => {
  it("understands German formats", () => {
    expect(parseAmount("3.000")).toBe(3000);
    expect(parseAmount("1.234,56")).toBe(1234.56);
    expect(parseAmount("12.5")).toBe(12.5);
    expect(parseAmount("")).toBeNull();
  });
});
