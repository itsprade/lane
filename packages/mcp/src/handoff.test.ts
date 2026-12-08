import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MellowService, openDb } from "@mellow/core";
import { missingRepoNote, pickHandoffFolder } from "./extras.ts";

function setup() {
  const root = mkdtempSync(join(tmpdir(), "lane-handoff-"));
  const lane = new MellowService(openDb(":memory:"));
  const home = join(root, "Mellow");
  lane.setSetting("agent_home", home);
  return { root, lane, home };
}

test("hand-off starts in the project's folder when it exists on this Mac", () => {
  const { root, lane } = setup();
  const repo = join(root, "app");
  mkdirSync(repo);
  lane.createProject({ key: "APP", name: "App", repo_path: repo });
  expect(pickHandoffFolder(lane, "APP")).toEqual({ path: repo, from: "project" });
});

test("otherwise it starts in the agent home, which maps every project for the agent", () => {
  const { root, lane, home } = setup();
  const repo = join(root, "app");
  mkdirSync(repo);
  lane.createProject({ key: "APP", name: "App", repo_path: repo, github: "acme/app" });
  lane.createProject({ key: "WEB", name: "Web", github: "acme/web" });
  lane.createProject({ key: "OLD", name: "Old", repo_path: join(root, "gone") });
  expect(pickHandoffFolder(lane, null)).toEqual({ path: home, from: "home" });
  expect(pickHandoffFolder(lane, "WEB")).toEqual({ path: home, from: "home" });
  const guide = readFileSync(join(home, "CLAUDE.md"), "utf8");
  expect(readFileSync(join(home, "AGENTS.md"), "utf8")).toBe(guide);
  expect(guide).toContain(`**App** (\`APP\`) · github \`acme/app\` · \`${repo}\``);
  expect(guide).toContain("**Web** (`WEB`) · github `acme/web` · not on this Mac yet");
  expect(guide).toContain("**Old** (`OLD`) · not on this Mac yet");
  // Only one project folder exists, so new clones go to the agent home.
  expect(guide).toContain(`clone it into \`${home}/<repo>\``);
});

test("the map is refreshed when projects change", () => {
  const { lane, home } = setup();
  pickHandoffFolder(lane, null);
  expect(readFileSync(join(home, "CLAUDE.md"), "utf8")).toContain("(none yet)");
  lane.createProject({ key: "NEW", name: "New", github: "acme/new" });
  pickHandoffFolder(lane, null);
  expect(readFileSync(join(home, "CLAUDE.md"), "utf8")).toContain("**New**");
});

test("prompts tell the agent to clone a repo that isn't on this Mac", () => {
  const { root, lane } = setup();
  mkdirSync(join(root, "app"));
  lane.createProject({ key: "APP", name: "App", repo_path: join(root, "app"), github: "acme/app" });
  lane.createProject({ key: "WEB", name: "Web", github: "acme/web" });
  expect(missingRepoNote(lane, "APP")).toBe("");
  expect(missingRepoNote(lane, null)).toBe("");
  expect(missingRepoNote(lane, "WEB")).toContain("gh repo clone acme/web");
  expect(existsSync(join(root, "Mellow"))).toBe(false); // notes don't create folders
});

test("new clones go next to the user's other projects when they share a folder", () => {
  const { root, lane, home } = setup();
  for (const n of ["a", "b"]) mkdirSync(join(root, "apps", n), { recursive: true });
  lane.createProject({ key: "AA", name: "A", repo_path: join(root, "apps", "a") });
  lane.createProject({ key: "BB", name: "B", repo_path: join(root, "apps", "b") });
  lane.createProject({ key: "WEB", name: "Web", github: "acme/web" });
  pickHandoffFolder(lane, null);
  expect(readFileSync(join(home, "CLAUDE.md"), "utf8")).toContain(`clone it into \`${join(root, "apps")}/<repo>\``);
  expect(missingRepoNote(lane, "WEB")).toContain(`gh repo clone acme/web ${join(root, "apps", "web")}`);
});

test("connecting Codex drops the old [mcp_servers.lane] table and its sub-tables, keeps the rest", async () => {
  const { dropCodexServer } = await import("./extras.ts");
  const toml = 'model = "o3"\n\n[mcp_servers.lane]\ncommand = "/Applications/Lane.app/Contents/MacOS/lane-mcp"\n\n[mcp_servers.lane.env]\nLANE_DB = "/x"\n\n[mcp_servers.github]\ncommand = "gh-mcp"\n';
  expect(dropCodexServer(toml, "lane")).toBe('model = "o3"\n\n[mcp_servers.github]\ncommand = "gh-mcp"\n');
});

test("sign-in status: claude auth status JSON, codex login status exit code, null without the CLI", async () => {
  const { agentSignedIn } = await import("./extras.ts");
  const out = (stdout: string, code = 0) => async () => ({ code, stdout, stderr: "" });
  expect(await agentSignedIn("claude-code", "/bin/claude", out('{"loggedIn": true}'))).toBe(true);
  expect(await agentSignedIn("claude-code", "/bin/claude", out('{"loggedIn": false}', 1))).toBe(false);
  expect(await agentSignedIn("claude-code", "/bin/claude", out("Not logged in", 1))).toBe(false);
  expect(await agentSignedIn("codex", "/bin/codex", out("Logged in using ChatGPT"))).toBe(true);
  expect(await agentSignedIn("codex", "/bin/codex", out("Not logged in", 1))).toBe(false);
  expect(await agentSignedIn("claude-code", null, out(""))).toBeNull();
});

test("sign-in script runs the CLI login in a login shell, quoted", async () => {
  const { signInScript } = await import("./extras.ts");
  const s = signInScript("Claude Code", ["/Users/me/my bin/claude", "auth", "login"]);
  expect(s.startsWith("#!/bin/zsh -l\n")).toBe(true);
  expect(s).toContain("'/Users/me/my bin/claude' 'auth' 'login'");
  expect(s).toContain("Signing in to Claude Code");
});
