import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Create a throwaway repo in the OS temp dir for tests. */
export function makeTempRepo(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proofwright-test-repo-'));
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(dir, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, 'utf8');
  }
  return dir;
}

export function removeTempRepo(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true });
}

export const MINI_TSCONFIG = JSON.stringify({
  compilerOptions: {
    target: 'ES2022',
    module: 'ESNext',
    moduleResolution: 'Bundler',
    strict: true,
    noEmit: true,
    skipLibCheck: true,
  },
  include: ['src'],
});
