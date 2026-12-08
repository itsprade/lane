#!/usr/bin/env bun
import { defaultDbPath, MellowService, openDb } from "@mellow/core";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { runEngine } from "./engine.ts";
import { createServer, VERSION } from "./server.ts";

const [cmd] = process.argv.slice(2);

if (cmd === "--version" || cmd === "-v") {
  console.log(VERSION);
} else if (cmd === "--help" || cmd === "-h") {
  console.log(`mellow-mcp ${VERSION}

  mellow-mcp            MCP server on stdio (add to Claude Code / Codex)
  mellow-mcp engine     data engine for the Mellow app (JSON lines on stdio)
  mellow-mcp --db-path  print the database path

  Env: MELLOW_DB overrides the database path (${defaultDbPath()})`);
} else if (cmd === "--db-path") {
  console.log(defaultDbPath());
} else if (cmd === "engine") {
  await runEngine();
} else {
  // stdout is the MCP channel: never console.log here.
  const lane = new MellowService(openDb());
  const server = createServer(lane);
  await server.connect(new StdioServerTransport());
}
