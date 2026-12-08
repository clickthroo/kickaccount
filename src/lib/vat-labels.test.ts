import { describe, expect, it } from "vitest";
import { parseQuarter, recentQuarters } from "./vat-labels";

const now = new Date("2026-12-08T12:00:00Z");

describe("parseQuarter", () => {
  it("defaults to the current quarter", () => {
    expect(parseQuarter({}, now).key).toBe("2026-12");
  });
  it("reads a quarter end and rejects other months", () => {
    expect(parseQuarter({ q: "2026-09" }, now).from).toBe("2026-07-01");
    expect(parseQuarter({ q: "2026-08" }, now).key).toBe("2026-12");
  });
});

describe("recentQuarters", () => {
  it("lists eight quarters back from now", () => {
    const qs = recentQuarters(now).map((q) => q.key);
    expect(qs).toEqual(["2026-12", "2026-09", "2026-06", "2026-03", "2025-12", "2025-09", "2025-06", "2025-03"]);
  });
});
