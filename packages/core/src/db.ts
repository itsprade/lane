import { Database } from "bun:sqlite";
import { drizzle, type BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { MIGRATIONS } from "./migrations.generated.ts";
import { APP_NAME, APP_SLUG } from "./name.ts";
import * as schema from "./schema.ts";

export type Db = BunSQLiteDatabase<typeof schema> & { $client: Database };

export function defaultDbPath(): string {
  if (process.env.LANE_DB) return process.env.LANE_DB;
  return join(homedir(), "Library", "Application Support", APP_NAME, `${APP_SLUG}.db`);
}

export function logDir(): string {
  return join(homedir(), "Library", "Logs", APP_NAME);
}

/** Opens (creating if needed) the database, applies pragmas and pending migrations. */
export function openDb(path: string = defaultDbPath()): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const client = new Database(path, { create: true, strict: true });
  client.exec("PRAGMA journal_mode = WAL");
  client.exec("PRAGMA busy_timeout = 5000");
  client.exec("PRAGMA foreign_keys = ON");
  client.exec("PRAGMA synchronous = NORMAL");
  migrate(client);
  return drizzle({ client, schema }) as Db;
}

export function migrate(client: Database): number {
  client.exec("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)");
  // BEGIN IMMEDIATE takes the write lock first, so the app and an agent's
  // lane-mcp starting at the same moment can't both apply a migration.
  client.exec("BEGIN IMMEDIATE");
  try {
    const row = client.query("SELECT COALESCE(MAX(version), 0) AS v FROM schema_version").get() as { v: number };
    const latest = MIGRATIONS.at(-1)?.version ?? 0;
    if (row.v > latest) {
      throw new Error(`Database schema v${row.v} is newer than this build (v${latest}). Update ${APP_NAME}.`);
    }
    let applied = 0;
    for (const m of MIGRATIONS) {
      if (m.version <= row.v) continue;
      for (const stmt of m.sql.split("--> statement-breakpoint")) {
        if (stmt.trim()) client.exec(stmt);
      }
      client.query("INSERT INTO schema_version (version, name, applied_at) VALUES (?, ?, ?)").run(m.version, m.name, new Date().toISOString());
      applied++;
    }
    client.exec("COMMIT");
    return applied;
  } catch (e) {
    client.exec("ROLLBACK");
    throw e;
  }
}

/**
 * Watches PRAGMA data_version on this connection: it changes whenever
 * *another* connection commits. Own writes are signalled by the caller.
 */
export function watchExternalChanges(db: Db, onChange: () => void, intervalMs = 500): () => void {
  const q = db.$client.query("PRAGMA data_version");
  let last = (q.get() as { data_version: number }).data_version;
  const timer = setInterval(() => {
    const v = (q.get() as { data_version: number }).data_version;
    if (v !== last) {
      last = v;
      onChange();
    }
  }, intervalMs);
  return () => clearInterval(timer);
}
