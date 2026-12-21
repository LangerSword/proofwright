// Small safety primitives shared by the tool steps: unit-id validation and path confinement.
import { resolve, sep } from "node:path";

const SAFE_UNIT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;

/** Unit ids end up in branch names and test file paths: allow only a conservative charset. */
export function isSafeUnitId(unitId: string): boolean {
  return SAFE_UNIT_ID.test(unitId) && !unitId.includes("..");
}

export function assertSafeUnitId(unitId: string): string {
  if (!isSafeUnitId(unitId)) throw new Error(`unsafe unit id: ${JSON.stringify(unitId).slice(0, 80)}`);
  return unitId;
}

/** Resolve `relativePath` under `root` and refuse anything that escapes it (absolute paths, `..`). */
export function safeJoin(root: string, relativePath: string): string {
  if (relativePath.startsWith("/") || relativePath.includes("\0")) {
    throw new Error(`unsafe path: ${relativePath}`);
  }
  const base = resolve(root);
  const target = resolve(base, relativePath);
  if (target !== base && !target.startsWith(base + sep)) {
    throw new Error(`path escapes ${base}: ${relativePath}`);
  }
  return target;
}
