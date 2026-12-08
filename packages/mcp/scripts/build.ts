// Compiles mellow-mcp into a single executable and places it where Tauri
// expects its sidecar: apps/desktop/src-tauri/binaries/mellow-mcp-<target-triple>.
//   bun scripts/build.ts                  this Mac's architecture
//   bun scripts/build.ts darwin-universal Apple silicon + Intel in one file (for release builds)
import { $ } from "bun";
import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..", "..", "..");
const triples: Record<string, { triple: string; bunTarget: string }> = {
  "darwin-arm64": { triple: "aarch64-apple-darwin", bunTarget: "bun-darwin-arm64" },
  "darwin-x64": { triple: "x86_64-apple-darwin", bunTarget: "bun-darwin-x64" },
};
const outDir = join(root, "apps", "desktop", "src-tauri", "binaries");
mkdirSync(outDir, { recursive: true });

// Agents launch mellow-mcp inside the user's repos: never auto-load a repo's .env / bunfig.
async function compile(target: string): Promise<string> {
  const t = triples[target]!;
  const outfile = join(outDir, `mellow-mcp-${t.triple}`);
  await $`bun build ${join(root, "packages/mcp/src/main.ts")} --compile --minify --sourcemap=none --target=${t.bunTarget} --no-compile-autoload-dotenv --no-compile-autoload-bunfig --outfile ${outfile}`;
  chmodSync(outfile, 0o755);
  return outfile;
}

const want = process.argv[2] ?? `${process.platform}-${process.arch}`;
if (want === "darwin-universal") {
  // Tauri's universal-apple-darwin build looks for mellow-mcp-universal-apple-darwin.
  const parts = [await compile("darwin-arm64"), await compile("darwin-x64")];
  const outfile = join(outDir, "mellow-mcp-universal-apple-darwin");
  await $`lipo -create ${parts} -output ${outfile}`;
  chmodSync(outfile, 0o755);
  console.log(`built ${outfile}`);
  console.log((await $`lipo -archs ${outfile}`.text()).trim());
} else if (triples[want]) {
  console.log(`built ${await compile(want)}`);
} else {
  throw new Error(`Unsupported target ${want}. Known: ${[...Object.keys(triples), "darwin-universal"].join(", ")}`);
}
