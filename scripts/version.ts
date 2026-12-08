// Set one version everywhere the app reads it.
//   bun run version 0.1.0-beta.2
// Then commit, tag v<version> and push the tag to start a release.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const v = process.argv[2]?.replace(/^v/, "");
if (!v || !/^\d+\.\d+\.\d+(-(alpha|beta|rc)\.\d+)?$/.test(v)) {
  console.error("Usage: bun run version <x.y.z | x.y.z-beta.n>");
  process.exit(1);
}

const root = join(import.meta.dir, "..");
const edit = (rel: string, fn: (s: string) => string) => {
  const p = join(root, rel);
  const before = readFileSync(p, "utf8");
  const after = fn(before);
  if (after === before) throw new Error(`No version found in ${rel}`);
  writeFileSync(p, after);
  console.log(`  ${rel}`);
};
const json = (s: string) => s.replace(/("version":\s*")[^"]+(")/, `$1${v}$2`);

console.log(`Setting version ${v}`);
edit("apps/desktop/src-tauri/tauri.conf.json", json);
edit("apps/desktop/package.json", json);
for (const p of ["core", "mcp", "prompts", "sync"]) edit(`packages/${p}/package.json`, json);
edit("apps/desktop/src-tauri/Cargo.toml", (s) => s.replace(/^version = "[^"]+"/m, `version = "${v}"`));
edit("apps/desktop/src-tauri/Cargo.lock", (s) =>
  s.replace(/(name = "lane-desktop"\nversion = ")[^"]+(")/, `$1${v}$2`),
);
console.log(`\nNext:\n  git commit -am "Release v${v}" && git tag v${v} && git push origin main v${v}`);
