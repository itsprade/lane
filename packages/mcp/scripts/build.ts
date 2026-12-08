// Compiles lane-mcp into a single executable and places it where Tauri
// expects its sidecar: apps/desktop/src-tauri/binaries/lane-mcp-<target-triple>.
import { $ } from "bun";
import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..", "..", "..");
const triples: Record<string, { triple: string; bunTarget: string }> = {
  "darwin-arm64": { triple: "aarch64-apple-darwin", bunTarget: "bun-darwin-arm64" },
  "darwin-x64": { triple: "x86_64-apple-darwin", bunTarget: "bun-darwin-x64" },
};
const want = process.argv[2] ?? `${process.platform}-${process.arch}`;
const t = triples[want];
if (!t) throw new Error(`Unsupported target ${want}. Known: ${Object.keys(triples).join(", ")}`);

const outDir = join(root, "apps", "desktop", "src-tauri", "binaries");
mkdirSync(outDir, { recursive: true });
const outfile = join(outDir, `lane-mcp-${t.triple}`);

// Agents launch lane-mcp inside the user's repos: never auto-load a repo's .env / bunfig.
await $`bun build ${join(root, "packages/mcp/src/main.ts")} --compile --minify --sourcemap=none --target=${t.bunTarget} --no-compile-autoload-dotenv --no-compile-autoload-bunfig --outfile ${outfile}`;
chmodSync(outfile, 0o755);
console.log(`built ${outfile}`);
