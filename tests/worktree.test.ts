import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { changedPaths, commitPaths, git } from "../src/gates/git.ts";
import { ensureWorktree, illegalChanges, isAllowedChange, revertIllegalPaths } from "../src/tools.ts";
import type { Unit } from "../src/types.ts";

function initRepo(dir: string): void {
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["config", "user.name", "Test"]);
  git(dir, ["config", "user.email", "test@example.invalid"]);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "base"]);
}

describe("unit worktrees share history with main (a PR must be mergeable)", () => {
  it("branches from main, commits only the test file, and has main as ancestor", () => {
    const base = mkdtempSync(path.join(os.tmpdir(), "np-wt-"));
    const target = path.join(base, "target");
    const runs = path.join(base, "runs");
    mkdirSync(path.join(target, "src"), { recursive: true });
    mkdirSync(path.join(target, "test"), { recursive: true });
    writeFileSync(path.join(target, "src", "shipping.ts"), "export function ship(x: number) {\n  return x > 0 ? 1 : 0;\n}\n");
    writeFileSync(path.join(target, "test", "shipping.test.ts"), "// existing test placeholder\n");
    writeFileSync(path.join(target, "package.json"), '{"name":"wt-fixture"}\n');
    initRepo(target);
    const mainSha = git(target, ["rev-parse", "main"]).stdout.trim();

    const savedTarget = process.env.PROOFWRIGHT_TARGET;
    const savedRuns = process.env.PROOFWRIGHT_RUNS;
    process.env.PROOFWRIGHT_TARGET = target;
    process.env.PROOFWRIGHT_RUNS = runs;
    try {
      const unit: Unit = {
        unitId: "np-src-shipping-L2-L2",
        file: "src/shipping.ts",
        symbol: "ship",
        startLine: 2,
        endLine: 2,
        uncoveredLines: [2],
        srcHash: "x"
      };
      const wt = ensureWorktree(unit);

      expect(git(wt, ["rev-parse", "--abbrev-ref", "HEAD"]).stdout.trim()).toBe("proofwright/np-src-shipping-L2-L2");
      // The branch shares history with main — without this GitHub cannot build a PR from main.
      expect(git(wt, ["merge-base", "main", "HEAD"]).stdout.trim()).toBe(mainSha);

      const testFile = "test/proofwright/np-src-shipping-L2-L2.pass1.test.ts";
      mkdirSync(path.join(wt, "test/proofwright"), { recursive: true });
      writeFileSync(path.join(wt, testFile), "import { expect, it } from 'vitest';\nit('ship', () => expect(true).toBe(true));\n");
      expect(commitPaths(wt, [testFile], "proofwright: add test").ok).toBe(true);

      const diff = git(wt, ["diff", "--name-only", "main...HEAD"]).stdout.trim().split("\n");
      expect(diff).toEqual([testFile]);
      // Only our own .proofwright/ working files may remain untracked outside test/.
      expect(changedPaths(wt).filter((p) => !p.startsWith(".proofwright/"))).toEqual([]);

      // Illegal changes (an edited source file + an untracked file) are reverted by the guard helper.
      writeFileSync(path.join(wt, "src/shipping.ts"), "export const hacked = true;\n");
      writeFileSync(path.join(wt, "src/evil.ts"), "export const evil = true;\n");
      const illegal = changedPaths(wt).filter((p) => !isAllowedChange(p));
      expect(illegal).toEqual(expect.arrayContaining(["src/shipping.ts", "src/evil.ts"]));
      expect(isAllowedChange("test/x.test.ts")).toBe(true);
      expect(isAllowedChange("src/evil.ts")).toBe(false);
      revertIllegalPaths(wt, illegal);
      expect(changedPaths(wt).filter((p) => !isAllowedChange(p))).toEqual([]);
      expect(readFileSync(path.join(wt, "src/shipping.ts"), "utf8")).toContain("x > 0 ? 1 : 0");
    } finally {
      if (savedTarget === undefined) delete process.env.PROOFWRIGHT_TARGET;
      else process.env.PROOFWRIGHT_TARGET = savedTarget;
      if (savedRuns === undefined) delete process.env.PROOFWRIGHT_RUNS;
      else process.env.PROOFWRIGHT_RUNS = savedRuns;
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("treats the worktree's node_modules symlink as infrastructure, not an illegal author change", () => {
    const base = mkdtempSync(path.join(os.tmpdir(), "np-wt-nm-"));
    const target = path.join(base, "target");
    const runs = path.join(base, "runs");
    mkdirSync(path.join(target, "src"), { recursive: true });
    mkdirSync(path.join(target, "node_modules", "pkg"), { recursive: true });
    writeFileSync(path.join(target, "node_modules", "pkg", "index.js"), "export {};\n");
    // A trailing-slash ignore pattern does not match a symlink, so git status lists node_modules even
    // though it is fleet-created infrastructure (copyTree symlinks the target's node_modules in).
    writeFileSync(path.join(target, ".gitignore"), "node_modules/\ncoverage/\n");
    writeFileSync(path.join(target, "src", "a.ts"), "export const a = 1;\n");
    initRepo(target);

    const savedTarget = process.env.PROOFWRIGHT_TARGET;
    const savedRuns = process.env.PROOFWRIGHT_RUNS;
    process.env.PROOFWRIGHT_TARGET = target;
    process.env.PROOFWRIGHT_RUNS = runs;
    try {
      const unit: Unit = { unitId: "np-src-a-L1-L1", file: "src/a.ts", symbol: "a", startLine: 1, endLine: 1, uncoveredLines: [1], srcHash: "x" };
      const wt = ensureWorktree(unit);
      expect(changedPaths(wt)).toContain("node_modules");
      expect(illegalChanges(wt)).toEqual([]);

      writeFileSync(path.join(wt, "src", "evil.ts"), "export const evil = 1;\n");
      expect(illegalChanges(wt)).toEqual(["src/evil.ts"]);
    } finally {
      if (savedTarget === undefined) delete process.env.PROOFWRIGHT_TARGET;
      else process.env.PROOFWRIGHT_TARGET = savedTarget;
      if (savedRuns === undefined) delete process.env.PROOFWRIGHT_RUNS;
      else process.env.PROOFWRIGHT_RUNS = savedRuns;
      rmSync(base, { recursive: true, force: true });
    }
  });
});
