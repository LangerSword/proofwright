import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { testProcessEnv } from "../src/core/runner.ts";
import { createAskpass } from "../src/gates/git.ts";

describe("secrets hygiene", () => {
  it("scrubs tokens and fleet config from the environment given to target tests", () => {
    const keys = ["SONAR_TOKEN", "GITHUB_TOKEN", "PROOFWRIGHT_LLM_KEY", "PROOFWRIGHT_AUTH_JSON"] as const;
    const saved = keys.map((key) => process.env[key]);
    for (const key of keys) process.env[key] = "test-secret-value";
    try {
      const env = testProcessEnv();
      for (const key of keys) expect(env[key]).toBeUndefined();
      expect(env.CI).toBe("1");
      expect(env.PATH).toBe(process.env.PATH);
    } finally {
      keys.forEach((key, index) => {
        const value = saved[index];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      });
    }
  });

  it("askpass helper answers username and password prompts from env, never argv", () => {
    const askpass = createAskpass("tok-not-a-real-token");
    try {
      const baseEnv = { PATH: process.env.PATH ?? "/usr/bin:/bin", ...askpass.env };
      const user = spawnSync(askpass.path, ["Username for 'https://github.com': "], { env: baseEnv, encoding: "utf8" });
      expect(user.stdout.trim()).toBe("x-access-token");
      const pass = spawnSync(askpass.path, ["Password for 'https://x-access-token@github.com': "], { env: baseEnv, encoding: "utf8" });
      expect(pass.stdout.trim()).toBe("tok-not-a-real-token");
    } finally {
      askpass.cleanup();
    }
    expect(existsSync(askpass.path)).toBe(false);
  });
});
