// Git side-effects for the Author/Gatekeeper steps. All calls are synchronous, bounded, and never
// prompt for credentials. Tokens are used only in the push URL and are redacted from any text we
// return or log.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

export function branchName(unitId: string): string {
  return `nightproof/${unitId}`;
}

export interface GitResult {
  ok: boolean;
  status: number | null;
  stdout: string;
  stderr: string;
}

export function redactGitText(text: string): string {
  return text.replace(/(https:\/\/)[^@\s/]+@/g, "$1<redacted>@");
}

export function git(cwd: string, args: string[], env?: NodeJS.ProcessEnv): GitResult {
  const run = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    timeout: 120_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", ...(env ?? {}) }
  });
  return {
    ok: run.status === 0,
    status: run.status,
    // Keep the leading status column of `git status --porcelain` intact (trim leading spaces only via trimEnd).
    stdout: redactGitText((run.stdout ?? "").trimEnd()),
    stderr: redactGitText((run.stderr ?? "").trim())
  };
}

/** Create (or switch to) the unit branch in a worktree, making an initial commit if needed. */
export function ensureGitWorktree(worktree: string, branch: string): GitResult {
  if (!existsSync(join(worktree, ".git"))) {
    const init = git(worktree, ["init", "-q"]);
    if (!init.ok) return init;
    git(worktree, ["config", "user.name", "Night Proof"]);
    git(worktree, ["config", "user.email", "nightproof@example.invalid"]);
    git(worktree, ["add", "-A"]);
    git(worktree, ["commit", "-qm", "nightproof: worktree base"]);
  }
  git(worktree, ["config", "user.name", "Night Proof"]);
  git(worktree, ["config", "user.email", "nightproof@example.invalid"]);
  return git(worktree, ["checkout", "-q", "-B", branch]);
}

/** Paths changed relative to the worktree's base commit (tracked modifications + untracked files). */
export function changedPaths(worktree: string): string[] {
  const res = git(worktree, ["status", "--porcelain"]);
  if (!res.ok) return [];
  return res.stdout
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .map((line) => {
      const path = line.slice(3).trim();
      const arrow = path.indexOf(" -> ");
      return arrow >= 0 ? path.slice(arrow + 4) : path;
    });
}

export function commitPaths(worktree: string, paths: string[], message: string): GitResult {
  if (paths.length === 0) return { ok: true, status: 0, stdout: "", stderr: "" };
  const add = git(worktree, ["add", "-A", "--", ...paths]);
  if (!add.ok) return add;
  return git(worktree, ["commit", "-qm", message]);
}

/**
 * Push HEAD to a branch on GitHub using an x-access-token URL. No-op (ok) when no repo/token is
 * configured (local mode).
 */
export function pushBranch(worktree: string, branch: string, repoSlug?: string, token?: string): GitResult {
  if (repoSlug === undefined || token === undefined) {
    return { ok: true, status: 0, stdout: "", stderr: "" };
  }
  const url = `https://x-access-token:${token}@github.com/${repoSlug}.git`;
  return git(worktree, ["push", "--force-with-lease", url, `HEAD:refs/heads/${branch}`]);
}
