import { FileSubagentSessionStore, SubagentSupervisor } from "@future-agi/omega-core";

const storePath = process.argv[2] ?? "runs-live-4/subagent-sessions.json";
const wantId = process.argv[3];
const sup = new SubagentSupervisor({ store: new FileSubagentSessionStore(storePath), supervisorId: "proofwright-author" });
const sessions = await sup.list();
for (const s of sessions) {
  if (wantId !== undefined && s.id !== wantId) continue;
  console.log(JSON.stringify({
    id: s.id,
    status: s.status,
    createdAt: s.createdAt,
    error: s.error,
    exitCode: s.result?.exitCode,
    stderrTail: (s.result?.stderr ?? "").slice(-3000),
    stdoutTail: (s.result?.stdout ?? "").slice(-600)
  }, null, 2));
}
sup.dispose();
