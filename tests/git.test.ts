import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { branchName, changedPaths, commitPaths, git, pushBranch, redactGitText } from "../src/gates/git.ts";

function tempDir(prefix: string): string {
  return mkdtempSync(path.join(os.tmpdir(), prefix));
}

function initRepo(dir: string): void {
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["config", "user.name", "Test"]);
  git(dir, ["config", "user.email", "test@example.invalid"]);
  writeFileSync(path.join(dir, "a.txt"), "one\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "base"]);
}

describe("git helpers", () => {
  it("redacts token-bearing URLs", () => {
    expect(redactGitText("fatal: https://x-access-token:secret123@github.com/o/r.git failed")).toBe(
      "fatal: https://<redacted>@github.com/o/r.git failed"
    );
  });

  it("validates unit ids before they become branch names", () => {
    expect(branchName("np-src-pricing-shipping-L6-L11")).toBe("proofwright/np-src-pricing-shipping-L6-L11");
    expect(() => branchName("../evil")).toThrow(/unsafe unit id/);
  });

  it("parses deleted paths without eating the first character", () => {
    const dir = tempDir("np-git-");
    try {
      initRepo(dir);
      rmSync(path.join(dir, "a.txt"));
      expect(changedPaths(dir)).toEqual(["a.txt"]);
      expect(commitPaths(dir, ["a.txt"], "remove a").ok).toBe(true);
      expect(changedPaths(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("pushes a fresh branch and updates it under an explicit lease", () => {
    const bare = tempDir("np-bare-");
    const dir = tempDir("np-work-");
    try {
      git(bare, ["init", "--bare", "-q"]);
      initRepo(dir);
      git(dir, ["checkout", "-q", "-B", "proofwright/unit-1"]);
      const url = `file://${bare}`;

      const first = pushBranch(dir, "proofwright/unit-1", undefined, undefined, url);
      expect(first.ok).toBe(true);
      const remote1 = git(bare, ["rev-parse", "refs/heads/proofwright/unit-1"]).stdout;

      writeFileSync(path.join(dir, "b.txt"), "two\n");
      commitPaths(dir, ["b.txt"], "second commit");
      const second = pushBranch(dir, "proofwright/unit-1", undefined, undefined, url);
      expect(second.ok).toBe(true);
      const remote2 = git(bare, ["rev-parse", "refs/heads/proofwright/unit-1"]).stdout;
      expect(remote2).not.toBe(remote1);
    } finally {
      rmSync(bare, { recursive: true, force: true });
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
