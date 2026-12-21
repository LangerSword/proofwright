import { loadCoverage } from "../src/core/index.ts";

const coveragePath = process.argv[2] ?? "/opt/data/night-proof/target-testbed/coverage/coverage-final.json";
const units = loadCoverage(coveragePath, { repoRoot: "/opt/data/night-proof/target-testbed" });
console.log("units:", units.length);
for (const unit of units.slice(0, 6)) {
  console.log(unit.unitId, unit.file, `${unit.startLine}-${unit.endLine}`, "uncovered", unit.uncoveredLines.length);
}
for (const unit of units) {
  if (unit.file.includes("shipping") || unit.file.includes("discount")) {
    console.log("candidate:", JSON.stringify(unit));
  }
}
