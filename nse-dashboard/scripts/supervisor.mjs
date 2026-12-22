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
import net from "net";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const SERVER_ENTRY = path.join(ROOT, "src", "server.js");
const RESTART_EXIT_CODE = 42;

let child = null;
let ollamaProc = null;
let mlProc = null;
let shuttingDown = false;
const unexpectedCrashes = [];

function checkTcpPort(host, port, timeoutMs = 800) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port });
    const done = (ok) => {
      try { sock.destroy(); } catch { /* ignore */ }
      resolve(ok);
    };
    sock.setTimeout(timeoutMs);
    sock.once("connect", () => done(true));
    sock.once("timeout", () => done(false));
    sock.once("error", () => done(false));
  });
}

async function ensureLocalOllamaRunning() {
  if (process.env.OLLAMA_ENABLED === "false" || process.env.OLLAMA_AUTO_START === "false") return;
  const alreadyUp = await checkTcpPort("127.0.0.1", 11434, 700);
  if (alreadyUp) return;
  try {
    ollamaProc = spawn("ollama", ["serve"], { stdio: "ignore", detached: false, windowsHide: true });
    ollamaProc.on("error", () => { ollamaProc = null; });
    ollamaProc.on("exit", () => { ollamaProc = null; });
  } catch {
    ollamaProc = null;
  }
}

async function ensurePythonMlServiceRunning() {
  if (process.env.ML_AUTO_START === "false") return;
  const alreadyUp = await checkTcpPort("127.0.0.1", 8010, 700);
  if (alreadyUp) return;
  const repoRoot = path.resolve(ROOT, "..");
  try {
    mlProc = spawn("python", ["-m", "uvicorn", "ml_service.app:app", "--host", "127.0.0.1", "--port", "8010"], {
      cwd: repoRoot,
      stdio: "ignore",
      detached: false,
      windowsHide: true,
    });
    mlProc.on("error", () => { mlProc = null; });
    mlProc.on("exit", () => { mlProc = null; });
  } catch {
    mlProc = null;
  }
}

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
    if (ollamaProc) {
      try { ollamaProc.kill(); } catch { /* ignore */ }
    }
    if (mlProc) {
      try { mlProc.kill(); } catch { /* ignore */ }
    }
    if (child) child.kill(sig);
    else process.exit(0);
  });
}

Promise.allSettled([ensureLocalOllamaRunning(), ensurePythonMlServiceRunning()]).finally(launchServer);
