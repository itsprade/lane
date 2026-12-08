import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

/** Fresh database per run; the Vite bridge spawns the engine against it. */
export const E2E_DB = join(tmpdir(), "mellow-e2e.db");
const PORT = 5199;

export default defineConfig({
  testDir: "e2e",
  testMatch: "*.spec.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 30_000,
  use: { baseURL: `http://localhost:${PORT}`, viewport: { width: 1360, height: 860 } },
  webServer: {
    command: `rm -f "${E2E_DB}" "${E2E_DB}-wal" "${E2E_DB}-shm" && bunx vite --port ${PORT} --strictPort --bypass-lock`,
    url: `http://localhost:${PORT}`,
    env: { MELLOW_DB: E2E_DB, VITE_PORT: String(PORT) },
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
