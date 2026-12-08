import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { APIRequestContext } from "@playwright/test";
import { E2E_DB } from "../playwright.config";

export async function engine<T = unknown>(request: APIRequestContext, method: string, ...params: unknown[]): Promise<T> {
  const r = await request.post("/__engine", { data: { method, params } });
  const body = (await r.json()) as { result?: T; error?: { message: string } };
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result as T;
}

/** Proposes one new task as an agent would, in a project name that may not exist yet. */
export function seedNewTask(project: string | null, title: string) {
  const here = dirname(fileURLToPath(import.meta.url));
  const r = spawnSync("bun", [join(here, "seed-extras.ts"), "new-task", project ?? "", title], { env: { ...process.env, MELLOW_DB: E2E_DB }, encoding: "utf8" });
  if (r.status !== 0 || !r.stdout.includes("ok")) throw new Error(r.stderr || r.stdout);
}

/** Writes proposals straight through MellowService (the app engine can't create them). */
export function seedProposals(projectKey: string) {
  const here = dirname(fileURLToPath(import.meta.url));
  const r = spawnSync("bun", [join(here, "seed-extras.ts"), "proposals-only", projectKey], { env: { ...process.env, MELLOW_DB: E2E_DB }, encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
  return r.stdout;
}
