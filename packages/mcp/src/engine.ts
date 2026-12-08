// The app's data engine: JSON lines over stdio.
//   → {"id":1,"method":"listTasks","params":[{"lane":"in_progress"}]}
//   ← {"id":1,"result":[...]}            or {"id":1,"error":{"message":"…","code":"invalid"}}
//   ← {"event":"db-changed"}              (own writes and other processes' writes)
import { MellowError, MellowService, openDb, watchExternalChanges } from "@mellow/core";
import { createExtras } from "./extras.ts";

/** Service methods the UI may call. Anything else is rejected. */
const SERVICE_METHODS = [
  "getSettings",
  "setSetting",
  "listProjects",
  "createProject",
  "updateProject",
  "deleteProject",
  "listTasks",
  "getTask",
  "search",
  "createTask",
  "updateTask",
  "moveTask",
  "deleteTask",
  "reorder",
  "addSubtask",
  "updateSubtask",
  "deleteSubtask",
  "subtaskToTask",
  "addLink",
  "removeLink",
  "addContext",
  "updateContext",
  "deleteContext",
  "setNextAction",
  "clearNextAction",
  "getProposal",
  "listProposals",
  "editProposal",
  "applyProposal",
  "applyProposals",
  "skipProposals",
  "restoreProposals",
  "listSessions",
  "planTasks",
  "getPlan",
  "plannedIds",
  "getSession",
  "reopenQuestion",
  "questionForDecision",
  "answerQuestion",
  "undo",
  "getInbox",
  "closeSession",
  "getWeek",
  "counts",
  "recentCalls",
  "recentClients",
  "rollWeek",
] as const;

export async function runEngine(dbPath?: string) {
  const write = (obj: unknown) => process.stdout.write(`${JSON.stringify(obj)}\n`);
  let pending: ReturnType<typeof setTimeout> | null = null;
  const changed = () => {
    if (pending) return;
    pending = setTimeout(() => {
      pending = null;
      write({ event: "db-changed" });
    }, 30);
  };
  const db = openDb(dbPath);
  const lane = new MellowService(db, { onWrite: changed });
  lane.rollWeek();
  setInterval(() => lane.rollWeek(), 60 * 60_000);
  watchExternalChanges(db, changed);
  const extras = createExtras(lane, (event, data) => write({ event, data }));
  const allowed = new Set<string>(SERVICE_METHODS);
  /** `claude mcp list` checks every server's health and can take tens of seconds. */
  const BACKGROUND_METHODS = new Set(["agentConnectors"]);

  write({ event: "ready", data: { db: db.$client.filename } });

  for await (const line of console) {
    if (!line.trim()) continue;
    let msg: { id: number; method: string; params?: unknown[] };
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    const { id, method, params = [] } = msg;
    const handle = async () => {
      try {
        let result: unknown;
        if (allowed.has(method)) {
          result = (lane as unknown as Record<string, (...a: unknown[]) => unknown>)[method]!(...params);
        } else if (method in extras) {
          result = await (extras as unknown as Record<string, (...a: unknown[]) => unknown>)[method]!(...params);
        } else {
          throw new MellowError(`Unknown method ${method}`);
        }
        write({ id, result: result ?? null });
      } catch (e) {
        const err = e as Error & { code?: string };
        write({ id, error: { message: err.message, code: err instanceof MellowError ? err.code : "internal" } });
      }
    };
    // Slow, read-only checks answer when they're done, without holding up every other call.
    if (BACKGROUND_METHODS.has(method)) void handle();
    else await handle();
  }
  // stdin closed: the app is gone.
  extras.cancelSync();
  db.$client.close();
  process.exit(0);
}
