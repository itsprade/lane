# Mellow

A local-first Mac app for tracking tasks and the PRs attached to them, operated mainly by AI agents (Claude Code, Codex) through MCP. No login, no cloud: one SQLite file on your Mac, GitHub through your own `gh` CLI.

> "Mellow" is a working name. It lives in one constant: `packages/core/src/name.ts`.

- **Inbox, not chaos.** Agents *propose* lane, priority, project and title changes; you approve them in bulk (undo for 30 s).
- **Get updates (⌘R).** A fast pass reads GitHub and local git right away; then your own agent CLI runs headless with the `morning_sync` prompt and files proposals through MCP.
- **Hand off with one click.** Copy a short prompt (`Work on APP-22 from Mellow…`) or open Claude Code / Codex in the right repo. The task shows "agent working" live until the agent calls `end_session`.

## Install

Download `Mellow_<version>_universal.dmg` from [Releases](https://github.com/itsprade/mellow/releases) (Apple silicon and Intel, macOS 13+), or:

```bash
brew install --cask OWNER/tap/lane
```

Then connect your agent (Settings → MCP shows the exact path):

```bash
claude mcp add mellow --scope user -- "/Applications/Mellow.app/Contents/MacOS/mellow-mcp"
```

For Codex, add to `~/.codex/config.toml`:

```toml
[mcp_servers.mellow]
command = "/Applications/Mellow.app/Contents/MacOS/mellow-mcp"
```

Agents can read and write through `mellow-mcp` even while the app is closed; changes show up when it opens.

## How it fits together

```
Mellow.app (Tauri 2)
  React UI ──invoke("engine_call")──► Rust shell ──stdio JSON lines──► mellow-mcp engine ─┐
  (TanStack Query, live via "db-changed")    tray, hotkeys, notifications               │
                                                                                         ▼
Claude Code / Codex ──stdio MCP──► mellow-mcp ─────────────────────────────────► mellow.db (SQLite, WAL)
```

- `mellow-mcp` is one Bun-compiled binary with two modes: the MCP server agents launch (default) and the data engine the app runs as its sidecar (`mellow-mcp engine`). Both use `packages/core`, so proposal apply/undo and every rule live in one place, inside real SQLite transactions.
- The engine polls `PRAGMA data_version`, so writes from any agent appear in the UI within ~0.5 s.
- Database: `~/Library/Application Support/Mellow/mellow.db` (override with `MELLOW_DB`). Logs: `~/Library/Logs/Mellow/`.

| Path | What |
|---|---|
| `apps/desktop` | Tauri 2 app: React UI (`src/`), Rust shell (`src-tauri/`) |
| `packages/core` | Drizzle schema, migrations, domain logic (ids, buckets, proposals, undo, trust) |
| `packages/mcp` | MCP server (tools, prompts, resources, `get_guide`) and the app engine |
| `packages/prompts` | Prompt library as Markdown (MCP prompts, hand-off, Get updates) |
| `packages/sync` | `gh` / `git` readers that turn GitHub and local branches into proposals |
| `docs/BRIEF.md` | Product + design brief · `docs/MCP.md` tool reference (generated) |

## Develop

Needs Bun, Rust (rustup) and Xcode command line tools.

```bash
bun install
```

```bash
bun run dev
```

`bun run dev` opens the Tauri app with hot reload; it runs the engine from source with `bun`. `bun run dev:web` runs the UI in a browser against a dev database in `.dev/`.

```bash
bun test packages
```

```bash
bun run inspect
```

`inspect` opens the MCP Inspector against the server from source. Other scripts: `bun run typecheck`, `bun run docs` (regenerates `docs/MCP.md`), `bun run db:generate` (new migration after a schema change), `bun run build:mcp`, `bun run build`.

## Principles

1. Local-first, no login. No tokens stored by Mellow.
2. Agents propose, the human approves.
3. The task ID is the pointer.
4. Every write has a source and a reason. Never invent URLs or PR numbers.
5. Search before create.
6. The MCP server documents itself (`get_guide`).
7. No AI keys in Mellow: Get updates runs your own installed agent on your own plan.

## Release

`main` is protected: changes land through a pull request once CI (`test`, `rust`, `e2e`) passes. A release is a version bump PR, then a tag on the merged commit.

```bash
git switch -c release/v0.1.0-beta.2 && bun run version 0.1.0-beta.2
```

```bash
git commit -am "Release v0.1.0-beta.2" && git push -u origin HEAD && gh pr create --fill
```

After the PR merges:

```bash
git switch main && git pull && git tag v0.1.0-beta.2 && git push origin v0.1.0-beta.2
```

The tag starts `.github/workflows/release.yml`. It builds one universal app (Apple silicon and Intel in one bundle), signs and notarises it, and drafts a GitHub release with `Mellow_<version>_universal.dmg`. To build that locally: `bun packages/mcp/scripts/build.ts darwin-universal && bun run --cwd apps/desktop tauri build --target universal-apple-darwin` (needs `rustup target add x86_64-apple-darwin`). Tags with a suffix (`-beta.n`, `-rc.n`) are marked pre-release. Review the draft on GitHub and publish it.

`src-tauri/Entitlements.plist` grants JIT and writable executable memory because the `mellow-mcp` sidecar is a `bun build --compile` binary, and JavaScriptCore crashes without them under the hardened runtime. Keep that file free of XML comments: `codesign` rejects them.

Without Apple secrets the app is ad-hoc signed and testers must right-click > Open the first time. Add the secrets listed at the top of the workflow to sign with a Developer ID and notarise. For stable releases, update `packaging/homebrew/lane.rb` with the new version and checksums.

## License

MIT
