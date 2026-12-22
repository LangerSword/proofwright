// Git side-effects for the Author/Gatekeeper steps. All calls are synchronous, bounded, and never
// prompt for credentials. A token is handed to git through a throwaway GIT_ASKPASS helper (never on
// the command line, never in a URL), and any text we return or log passes through redactGitText.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertSafeUnitId } from "../safety.ts";

export function branchName(unitId: string): string {
  assertSafeUnitId(unitId);
  return `proofwright/${unitId}`;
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
    // trimEnd keeps the porcelain status column (a leading space) intact.
    stdout: redactGitText((run.stdout ?? "").trimEnd()),
    stderr: redactGitText((run.stderr ?? "").trim())
  };
}

export interface Askpass {
  path: string;
  env: NodeJS.ProcessEnv;
  cleanup: () => void;
}

/**
 * Throwaway GIT_ASKPASS helper: answers the username prompt with `x-access-token` and the password
 * prompt with the token read from an env var. The token never appears in git's argv or in a URL.
 */
export function createAskpass(token: string): Askpass {
  const dir = mkdtempSync(join(tmpdir(), "proofwright-askpass-"));
  const script = join(dir, "askpass.sh");
  writeFileSync(
    script,
    [
      "#!/bin/sh",
      'case "$1" in',
      '  *Username*|*username*) printf "%s\\n" "x-access-token" ;;',
      '  *) printf "%s\\n" "$PROOFWRIGHT_GIT_TOKEN" ;;',
      "esac",
      ""
    ].join("\n")
  );
  chmodSync(script, 0o700);
  return {
    path: script,
    env: { GIT_ASKPASS: script, PROOFWRIGHT_GIT_TOKEN: token, GIT_TERMINAL_PROMPT: "0" },
    cleanup: () => rmSync(dir, { recursive: true, force: true })
  };
}

/**
 * Create (or switch to) the unit branch in a worktree. When the worktree carries the target's git
 * history (the normal case) the branch starts at `baseBranch`, so the PR shares history with main;
 * a worktree without `.git` is initialised as a standalone repo (fixture/local use only).
 */
export function ensureGitWorktree(worktree: string, branch: string, baseBranch = "main"): GitResult {
  if (!existsSync(join(worktree, ".git"))) {
    const init = git(worktree, ["init", "-q"]);
    if (!init.ok) return init;
    git(worktree, ["config", "user.name", "Proofwright"]);
    git(worktree, ["config", "user.email", "proofwright@example.invalid"]);
    git(worktree, ["add", "-A"]);
    git(worktree, ["commit", "-qm", "proofwright: worktree base"]);
  }
  git(worktree, ["config", "user.name", "Proofwright"]);
  git(worktree, ["config", "user.email", "proofwright@example.invalid"]);
  // A branch that already exists (e.g. resumed worktree) is checked out as-is — never reset, or we
  // would wipe the Author's commits. A new branch starts at baseBranch so the PR shares history.
  const hasBranch = git(worktree, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).ok;
  if (hasBranch) return git(worktree, ["checkout", "-q", branch]);
  const hasBase = git(worktree, ["rev-parse", "--verify", "--quiet", `refs/heads/${baseBranch}`]).ok;
  if (hasBase) return git(worktree, ["checkout", "-q", "-b", branch, baseBranch]);
  return git(worktree, ["checkout", "-q", "-b", branch]);
}

/** Paths changed relative to the worktree's base commit (tracked modifications + untracked files). */
export function changedPaths(worktree: string): string[] {
  const res = git(worktree, ["status", "--porcelain=v1", "-z"]);
  if (!res.ok) return [];
  const tokens = res.stdout.split("\0").filter((token) => token !== "");
  const paths: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i]!;
    const status = entry.slice(0, 2);
    const path = entry.slice(3);
    if (path !== "") paths.push(path);
    if (status.includes("R") || status.includes("C")) i += 1; // skip the original-path token of a rename/copy
  }
  return paths;
}

export function isTracked(worktree: string, path: string): boolean {
  return git(worktree, ["ls-files", "--error-unmatch", "--", path]).ok;
}

export function commitPaths(worktree: string, paths: string[], message: string): GitResult {
  if (paths.length === 0) return { ok: true, status: 0, stdout: "", stderr: "" };
  const add = git(worktree, ["add", "-A", "--", ...paths]);
  if (!add.ok) return add;
  return git(worktree, ["commit", "-qm", message]);
}

/**
 * Push HEAD to a unit branch. No-op (ok) when no URL can be resolved (local mode).
 *
 * Auth: with a repo slug + token the remote URL is plain https and the token is supplied through a
 * throwaway GIT_ASKPASS helper (never argv). `remoteUrl` is for tests (e.g. a local bare repo).
 *
 * The push is lease-protected: we read the branch's current remote sha first and pass it as
 * `--force-with-lease=<ref>:<sha>`, so a re-run after a bounce or crash can update our own branch
 * without clobbering a commit someone else pushed in the meantime.
 */
export function pushBranch(worktree: string, branch: string, repoSlug?: string, token?: string, remoteUrl?: string): GitResult {
  let url = remoteUrl;
  let askpass: Askpass | undefined;
  if (url === undefined && repoSlug !== undefined && token !== undefined) {
    url = `https://github.com/${repoSlug}.git`;
    askpass = createAskpass(token);
  }
  if (url === undefined) {
    return { ok: true, status: 0, stdout: "", stderr: "" };
  }
  const env = askpass?.env;
  try {
    const ref = `refs/heads/${branch}`;
    const refspec = `HEAD:${ref}`;
    const ls = git(worktree, ["ls-remote", "--heads", url, ref], env);
    const remoteSha = ls.ok ? (ls.stdout.split(/\s+/)[0] ?? "") : "";
    if (remoteSha === "") return git(worktree, ["push", url, refspec], env);
    return git(worktree, ["push", `--force-with-lease=${ref}:${remoteSha}`, url, refspec], env);
  } finally {
    askpass?.cleanup();
  }
}
