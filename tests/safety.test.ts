import { describe, expect, it } from "vitest";
import { assertSafeUnitId, isSafeUnitId, safeJoin } from "../src/safety.ts";

describe("unit id and path safety", () => {
  it("accepts the ids the coverage reader produces", () => {
    expect(isSafeUnitId("np-src-pricing-shipping-L6-L11")).toBe(true);
    expect(isSafeUnitId("np-src-collections-groupBy-L19-L28")).toBe(true);
    expect(() => assertSafeUnitId("np-src-pricing-shipping-L6-L11")).not.toThrow();
  });

  it("rejects ids that could escape a branch name or a test path", () => {
    for (const bad of ["../evil", "a/b", "a b", ".hidden", "x..y", "", "x".repeat(130), "unit;rm -rf"]) {
      expect(isSafeUnitId(bad)).toBe(false);
      expect(() => assertSafeUnitId(bad)).toThrow(/unsafe unit id/);
    }
  });

  it("keeps relative paths inside the root", () => {
    expect(safeJoin("/tmp/root", "src/a.ts")).toBe("/tmp/root/src/a.ts");
    expect(() => safeJoin("/tmp/root", "../a.ts")).toThrow(/escapes/);
    expect(() => safeJoin("/tmp/root", "/etc/passwd")).toThrow(/unsafe path/);
    expect(() => safeJoin("/tmp/root", "src/../../a.ts")).toThrow(/escapes/);
  });
});
