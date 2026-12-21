/**
 * Graceful Process Supervisor for NSE Dashboard (`npm start`)
 *
 * Keeps the server running across self-approved AI code patches:
 *   - Exit code 42 (`RESTART_EXIT_CODE`): clean planned restart -> respawns immediately
 *   - Exit code 0: intentional shutdown -> exits cleanly
 *   - Unexpected non-zero crash: rate-limited respawn after 2.5s so server_lifecycle.js
 *     boot crash-loop detector can auto-rollback any bad patch cleanly.
 */

import { spawn } from "child_process";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SERVER_ENTRY = path.join(ROOT, "src", "server.js");
const RESTART_EXIT_CODE = 42;

let child = null;
let shuttingDown = false;
const unexpectedCrashes = [];

function launchServer() {
  if (shuttingDown) return;
  child = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, NSE_SUPERVISED: "1" },
  });

  child.on("exit", (code, signal) => {
    child = null;
    if (shuttingDown || signal === "SIGINT" || signal === "SIGTERM") {
      process.exit(0);
    }
    if (code === RESTART_EXIT_CODE) {
      console.log("[SUPERVISOR] Graceful restart requested (exit 42) — restarting in 700ms...");
      setTimeout(launchServer, 700);
      return;
    }
    if (code === 0) {
      process.exit(0);
    }

    const now = Date.now();
    while (unexpectedCrashes.length && now - unexpectedCrashes[0] > 120_000) {
      unexpectedCrashes.shift();
    }
    unexpectedCrashes.push(now);
    if (unexpectedCrashes.length >= 4) {
      console.error("[SUPERVISOR] Too many rapid crashes (4 within 2m) — stopping supervisor safely.");
      process.exit(code || 1);
    }
    console.warn(`[SUPERVISOR] Server exited with code ${code} — restarting in 2500ms (crash ${unexpectedCrashes.length}/4)...`);
    setTimeout(launchServer, 2500);
  });
}

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    shuttingDown = true;
    if (child) child.kill(sig);
    else process.exit(0);
  });
}

launchServer();
