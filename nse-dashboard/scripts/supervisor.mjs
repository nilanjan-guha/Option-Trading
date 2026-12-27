/**
 * Graceful Process Supervisor for NSE Dashboard (`npm start`)
 *
 * Automatically starts and supervises companion local services:
 *   - Main NSE Dashboard & API server (`src/server.js`, default :5002)
 *   - Python ML & Quant FastAPI sidecar (`ml_service.app:app`, default :8010)
 *   - Optional local Ollama (`127.0.0.1:11434`, if installed)
 *   - Optional local freellmapi (`freellmapi/server/dist/index.js`, default :3001, if built)
 *   - Logs readiness of `nse-mcp` (auto-spawned on demand by `server.js`)
 *
 * Keeps the server running across self-approved AI code patches:
 *   - Exit code 42 (`RESTART_EXIT_CODE`): clean planned restart -> respawns immediately
 *   - Exit code 0: intentional shutdown -> exits cleanly
 *   - Unexpected non-zero crash: rate-limited respawn after 2.5s so server_lifecycle.js
 *     boot crash-loop detector can auto-rollback any bad patch cleanly.
 */

import { execFileSync, spawn } from "child_process";
import fs from "fs";
import net from "net";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(ROOT, "..");
const SERVER_ENTRY = path.join(ROOT, "src", "server.js");
const ENV_FILE = path.join(REPO_ROOT, ".env");
const RESTART_EXIT_CODE = 42;

let child = null;
let ollamaProc = null;
let mlProc = null;
let freellmProc = null;
let shuttingDown = false;
const unexpectedCrashes = [];
const mlUnexpectedCrashes = [];
const plannedRestarts = [];

function loadRootEnv() {
  if (!fs.existsSync(ENV_FILE)) return;
  try {
    const lines = fs.readFileSync(ENV_FILE, "utf8").split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      if (!key || Object.prototype.hasOwnProperty.call(process.env, key)) continue;
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      process.env[key] = val;
    }
  } catch {
    // Non-fatal: continue with existing process.env
  }
}

function parseHostPort(urlStr, fallbackHost, fallbackPort) {
  if (!urlStr) return { host: fallbackHost, port: fallbackPort };
  try {
    const u = new URL(urlStr);
    const host = u.hostname || fallbackHost;
    const port = Number(u.port || (u.protocol === "https:" ? 443 : 80));
    return { host, port: Number.isFinite(port) && port > 0 ? port : fallbackPort };
  } catch {
    return { host: fallbackHost, port: fallbackPort };
  }
}

function detectOllamaBinary() {
  try {
    execFileSync("ollama", ["--version"], { stdio: "pipe", timeout: 4000, windowsHide: true });
    return "ollama";
  } catch {
    // Fallback to default Windows per-user install path (works even before PATH refreshes)
  }
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    const winBin = path.join(process.env.LOCALAPPDATA, "Programs", "Ollama", "ollama.exe");
    if (fs.existsSync(winBin)) return winBin;
  }
  return null;
}

function detectPythonBinary() {
  for (const bin of ["python", "python3", "py"]) {
    try {
      execFileSync(bin, ["--version"], { stdio: "pipe", timeout: 4000, windowsHide: true });
      return bin;
    } catch {
      // try next
    }
  }
  return null;
}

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

async function waitForTcpPort(host, port, totalMs = 20_000, intervalMs = 400) {
  const deadline = Date.now() + totalMs;
  while (Date.now() < deadline) {
    if (shuttingDown) return false;
    if (await checkTcpPort(host, port, 700)) return true;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return false;
}

function killManagedProc(proc, sig = "SIGTERM") {
  if (!proc) return;
  try {
    if (process.platform === "win32" && proc.pid) {
      try {
        execFileSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore", timeout: 5000, windowsHide: true });
        return;
      } catch {
        // Fallback to Node kill
      }
    }
    proc.kill(sig);
  } catch {
    /* ignore */
  }
}

function shutdownAll(sig = "SIGTERM") {
  if (shuttingDown) return;
  shuttingDown = true;
  killManagedProc(ollamaProc, sig);
  ollamaProc = null;
  killManagedProc(mlProc, sig);
  mlProc = null;
  killManagedProc(freellmProc, sig);
  freellmProc = null;
  if (child) {
    killManagedProc(child, sig);
    child = null;
  }
  process.exit(0);
}

async function ensureLocalOllamaRunning() {
  if (process.env.OLLAMA_ENABLED === "false" || process.env.OLLAMA_AUTO_START === "false") {
    console.log("[SUPERVISOR] Ollama auto-start disabled via .env");
    return;
  }
  const { host, port } = parseHostPort(process.env.OLLAMA_BASE_URL, "127.0.0.1", 11434);
  if (await checkTcpPort(host, port, 700)) {
    console.log(`[SUPERVISOR] Ollama already running on http://${host}:${port}`);
    return;
  }
  const ollamaBin = detectOllamaBinary();
  if (!ollamaBin) {
    console.log("[SUPERVISOR] Ollama not installed (optional — skipping)");
    return;
  }
  try {
    console.log(`[SUPERVISOR] Starting Ollama on http://${host}:${port}...`);
    const proc = spawn(ollamaBin, ["serve"], { stdio: "ignore", detached: false, windowsHide: true });
    ollamaProc = proc;
    proc.on("error", (err) => {
      if (ollamaProc === proc) ollamaProc = null;
      if (err?.code === "ENOENT") {
        console.log("[SUPERVISOR] Ollama not installed (optional — skipping)");
      } else {
        console.warn(`[SUPERVISOR] Ollama failed to start (optional): ${err?.message || err}`);
      }
    });
    proc.on("exit", () => {
      if (ollamaProc === proc) ollamaProc = null;
    });
    waitForTcpPort(host, port, 15_000, 400).then((ready) => {
      if (shuttingDown) return;
      if (ready) {
        console.log(`[SUPERVISOR] Ollama READY on http://${host}:${port}`);
      } else if (ollamaProc === proc) {
        console.warn(`[SUPERVISOR] Ollama still starting on http://${host}:${port} (timed out waiting 15s)`);
      }
    });
  } catch (err) {
    ollamaProc = null;
    if (err?.code === "ENOENT") {
      console.log("[SUPERVISOR] Ollama not installed (optional — skipping)");
    }
  }
}

async function ensureFreellmapiRunning() {
  if (process.env.FREELLMAPI_AUTO_START === "false") {
    console.log("[SUPERVISOR] freellmapi auto-start disabled via .env");
    return;
  }
  const { host, port } = parseHostPort(process.env.FREELLMAPI_URL, "127.0.0.1", 3001);
  if (await checkTcpPort(host, port, 700)) {
    console.log(`[SUPERVISOR] freellmapi already running on http://${host}:${port}`);
    return;
  }
  const serverDir = path.join(REPO_ROOT, "freellmapi", "server");
  const entry = path.join(serverDir, "dist", "index.js");
  if (!fs.existsSync(entry)) {
    console.log("[SUPERVISOR] freellmapi not built (optional — direct API keys active)");
    return;
  }
  let stderrBuf = "";
  try {
    console.log(`[SUPERVISOR] Starting freellmapi on http://${host}:${port}...`);
    const proc = spawn(process.execPath, [entry], {
      cwd: serverDir,
      stdio: ["ignore", "ignore", "pipe"],
      detached: false,
      windowsHide: true,
      env: { ...process.env, PORT: String(port), HOST: host },
    });
    freellmProc = proc;
    proc.stderr?.on("data", (chunk) => {
      stderrBuf += chunk.toString("utf8");
      if (stderrBuf.length > 4000) stderrBuf = stderrBuf.slice(-4000);
    });
    proc.on("error", (err) => {
      if (freellmProc === proc) freellmProc = null;
      console.warn(`[SUPERVISOR] freellmapi failed to start (optional): ${err?.message || err}`);
    });
    proc.on("exit", (code, signal) => {
      if (freellmProc === proc) freellmProc = null;
      if (shuttingDown || signal === "SIGINT" || signal === "SIGTERM" || code === 0) return;
      const tail = stderrBuf.trim().split(/\r?\n/).slice(-8).join("\n");
      console.warn(`[SUPERVISOR] freellmapi exited (code=${code})${tail ? `:\n${tail}` : ""}`);
    });
    waitForTcpPort(host, port, 45_000, 500).then((ready) => {
      if (shuttingDown) return;
      if (ready) {
        console.log(`[SUPERVISOR] freellmapi READY on http://${host}:${port}`);
      } else if (freellmProc === proc) {
        console.warn(`[SUPERVISOR] freellmapi still starting on http://${host}:${port} (timed out waiting 45s)`);
      }
    });
  } catch (err) {
    freellmProc = null;
    console.warn(`[SUPERVISOR] freellmapi spawn error (optional): ${err?.message || err}`);
  }
}

function logNseMcpReadiness() {
  const nseMcpEntry = path.join(REPO_ROOT, "nse-mcp", "dist", "index.js");
  if (fs.existsSync(nseMcpEntry)) {
    console.log("[SUPERVISOR] nse-mcp ready (auto-started on demand by server)");
  } else {
    console.warn("[SUPERVISOR] nse-mcp not built (nse-mcp/dist/index.js missing — run npm install && npm run build in nse-mcp/)");
  }
}

function logObscuraReadiness() {
  const exeName = process.platform === "win32" ? "obscura.exe" : "obscura";
  const binPath = path.join(REPO_ROOT, "obscura", "bin", exeName);
  if (fs.existsSync(binPath)) {
    console.log(`[SUPERVISOR] obscura headless browser ready (${binPath})`);
  } else {
    console.warn("[SUPERVISOR] obscura binary missing in obscura/bin/ — JS-rendered research falls back to static HTTP fetch");
  }
}

async function ensurePythonMlServiceRunning() {
  if (shuttingDown) return;
  if (process.env.ML_AUTO_START === "false") {
    console.log("[SUPERVISOR] Python ML service auto-start disabled via .env (ML_AUTO_START=false)");
    return;
  }
  const { host, port } = parseHostPort(process.env.ML_SERVICE_URL, "127.0.0.1", 8010);
  if (await checkTcpPort(host, port, 700)) {
    console.log(`[SUPERVISOR] Python ML service already running on http://${host}:${port}`);
    return;
  }
  const pyBin = detectPythonBinary();
  if (!pyBin) {
    console.warn("[SUPERVISOR] Python not found — skipping ML sidecar (heuristic fallback remains active)");
    return;
  }

  console.log(`[SUPERVISOR] Starting Python ML service on http://${host}:${port}...`);
  let stderrBuf = "";
  try {
    const proc = spawn(pyBin, ["-m", "uvicorn", "ml_service.app:app", "--host", host, "--port", String(port)], {
      cwd: REPO_ROOT,
      stdio: ["ignore", "pipe", "pipe"],
      detached: false,
      windowsHide: true,
    });
    mlProc = proc;

    proc.stdout?.on("data", () => { /* suppress routine uvicorn stdout */ });
    proc.stderr?.on("data", (chunk) => {
      stderrBuf += chunk.toString("utf8");
      if (stderrBuf.length > 4000) stderrBuf = stderrBuf.slice(-4000);
    });

    proc.on("error", (err) => {
      if (mlProc === proc) mlProc = null;
      console.warn(`[SUPERVISOR] Python ML service failed to start: ${err?.message || err}`);
    });

    proc.on("exit", (code, signal) => {
      if (mlProc === proc) mlProc = null;
      if (shuttingDown || signal === "SIGINT" || signal === "SIGTERM" || code === 0) return;

      const tail = stderrBuf.trim().split(/\r?\n/).slice(-8).join("\n");
      console.warn(`[SUPERVISOR] Python ML service exited (code=${code})${tail ? `:\n${tail}` : ""}`);

      const now = Date.now();
      while (mlUnexpectedCrashes.length && now - mlUnexpectedCrashes[0] > 120_000) {
        mlUnexpectedCrashes.shift();
      }
      mlUnexpectedCrashes.push(now);
      if (mlUnexpectedCrashes.length >= 3) {
        console.warn("[SUPERVISOR] Python ML service crashed 3 times within 2m — stopping auto-restart (dashboard continues running).");
        return;
      }
      console.warn(`[SUPERVISOR] Restarting Python ML service in 3000ms (attempt ${mlUnexpectedCrashes.length}/3)...`);
      setTimeout(() => {
        if (!shuttingDown) ensurePythonMlServiceRunning();
      }, 3000);
    });

    // Non-blocking readiness check so the main dashboard boots immediately
    waitForTcpPort(host, port, 60_000, 500).then((ready) => {
      if (shuttingDown) return;
      if (ready) {
        console.log(`[SUPERVISOR] Python ML service READY on http://${host}:${port}`);
      } else if (mlProc === proc) {
        console.warn(`[SUPERVISOR] Python ML service still starting on http://${host}:${port} (timed out waiting 60s)`);
      }
    });
  } catch (err) {
    mlProc = null;
    console.warn(`[SUPERVISOR] Python ML service spawn error: ${err?.message || err}`);
  }
}

function launchServer() {
  if (shuttingDown) return;
  child = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, NSE_SUPERVISED: "1" },
  });

  child.on("error", (err) => {
    child = null;
    if (shuttingDown) return;
    console.error(`[SUPERVISOR] Server spawn error: ${err?.message || err}`);
    const now = Date.now();
    unexpectedCrashes.push(now);
    while (unexpectedCrashes.length && now - unexpectedCrashes[0] > 120_000) unexpectedCrashes.shift();
    if (unexpectedCrashes.length >= 4) {
      shutdownAll("SIGTERM");
      return;
    }
    setTimeout(launchServer, 3000);
  });

  child.on("exit", (code, signal) => {
    child = null;
    if (shuttingDown || signal === "SIGINT" || signal === "SIGTERM") {
      shutdownAll(signal || "SIGTERM");
      return;
    }
    if (code === RESTART_EXIT_CODE) {
      const now = Date.now();
      while (plannedRestarts.length && now - plannedRestarts[0] > 120_000) {
        plannedRestarts.shift();
      }
      plannedRestarts.push(now);
      if (plannedRestarts.length > 5) {
        console.error("[SUPERVISOR] Excessive exit-42 restart loop (>5 within 2m) — cooling down 20s before restart.");
        setTimeout(launchServer, 20_000);
        return;
      }
      console.log("[SUPERVISOR] Graceful restart requested (exit 42) — restarting in 700ms...");
      setTimeout(launchServer, 700);
      return;
    }
    if (code === 0) {
      shutdownAll("SIGTERM");
      return;
    }

    const now = Date.now();
    while (unexpectedCrashes.length && now - unexpectedCrashes[0] > 120_000) {
      unexpectedCrashes.shift();
    }
    unexpectedCrashes.push(now);
    if (unexpectedCrashes.length >= 4) {
      console.error("[SUPERVISOR] Too many rapid crashes (4 within 2m) — stopping supervisor safely.");
      killManagedProc(ollamaProc);
      killManagedProc(mlProc);
      killManagedProc(freellmProc);
      process.exit(code || 1);
    }
    console.warn(`[SUPERVISOR] Server exited with code ${code} — restarting in 2500ms (crash ${unexpectedCrashes.length}/4)...`);
    setTimeout(launchServer, 2500);
  });
}

for (const sig of ["SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP"]) {
  try {
    process.on(sig, () => shutdownAll(sig));
  } catch { /* unsupported signal on platform */ }
}
process.on("uncaughtException", (err) => {
  console.error(`[SUPERVISOR] Uncaught exception: ${err?.stack || err}`);
  shutdownAll("SIGTERM");
});

loadRootEnv();
logNseMcpReadiness();
logObscuraReadiness();
Promise.allSettled([
  ensureLocalOllamaRunning(),
  ensureFreellmapiRunning(),
  ensurePythonMlServiceRunning(),
]).finally(() => {
  if (!shuttingDown) launchServer();
});
