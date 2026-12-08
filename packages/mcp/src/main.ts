#!/usr/bin/env bun
import { defaultDbPath, LaneService, openDb } from "@lane/core";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { runEngine } from "./engine.ts";
import { createServer, VERSION } from "./server.ts";

const [cmd] = process.argv.slice(2);

if (cmd === "--version" || cmd === "-v") {
  console.log(VERSION);
} else if (cmd === "--help" || cmd === "-h") {
  console.log(`lane-mcp ${VERSION}

  lane-mcp            MCP server on stdio (add to Claude Code / Codex)
  lane-mcp engine     data engine for the Lane app (JSON lines on stdio)
  lane-mcp --db-path  print the database path

  Env: LANE_DB overrides the database path (${defaultDbPath()})`);
} else if (cmd === "--db-path") {
  console.log(defaultDbPath());
} else if (cmd === "engine") {
  await runEngine();
} else {
  // stdout is the MCP channel: never console.log here.
  const lane = new LaneService(openDb());
  const server = createServer(lane);
  await server.connect(new StdioServerTransport());
}
