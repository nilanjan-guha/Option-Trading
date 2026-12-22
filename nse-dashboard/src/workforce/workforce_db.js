/**
 * Persistent SQLite Workforce Store (`node:sqlite` DatabaseSync, zero external SQL server!)
 * (src/workforce/workforce_db.js)
 *
 * Stores transactional workforce state in `nse-dashboard/data/shards/workforce.db` (WAL mode):
 *   - wf_jobs        (durable queue, depends_on, leases, retries, crash recovery)
 *   - wf_events      (sequential SSE-ready audit ledger)
 *   - wf_memories    (shared company + per-employee personal memory)
 *   - wf_role_states (live 20-employee status & metrics)
 *
 * Automatically falls back to in-memory/JSON-safe mode if an older runtime lacks `node:sqlite`.
 */

import path from "path";
import { createRequire } from "module";
import { DASHBOARD_ROOT } from "../agent_platform/repository/project_indexer.js";
import { ensureDir } from "../automation_agents/redactor.js";

const DB_DIR = path.join(DASHBOARD_ROOT, "data", "shards");
export const WORKFORCE_DB_PATH = path.join(DB_DIR, "workforce.db");

let _db = null;
let _mode = "uninitialized"; // "sqlite" | "disabled"

export function getWorkforceDb() {
  if (_mode === "sqlite") return _db;
  if (_mode === "disabled") return null;

  try {
    ensureDir(DB_DIR);
    const req = createRequire(import.meta.url);
    const sqlite = req("node:sqlite");
    if (!sqlite?.DatabaseSync) {
      _mode = "disabled";
      return null;
    }
    _db = new sqlite.DatabaseSync(WORKFORCE_DB_PATH);
    _db.exec("PRAGMA journal_mode = WAL;");
    _db.exec("PRAGMA synchronous = NORMAL;");
    _db.exec(`
      CREATE TABLE IF NOT EXISTS wf_jobs (
        job_id TEXT PRIMARY KEY,
        workflow TEXT NOT NULL,
        role_id TEXT NOT NULL,
        title TEXT NOT NULL,
        payload_json TEXT DEFAULT '{}',
        depends_on_json TEXT DEFAULT '[]',
        priority INTEGER DEFAULT 5,
        status TEXT NOT NULL,
        attempts INTEGER DEFAULT 0,
        max_retries INTEGER DEFAULT 1,
        lease_until INTEGER DEFAULT 0,
        result_summary TEXT,
        output_json TEXT,
        error TEXT,
        provider_used TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS wf_events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT UNIQUE NOT NULL,
        role_id TEXT NOT NULL,
        department TEXT DEFAULT '',
        event TEXT NOT NULL,
        status TEXT DEFAULT 'IDLE',
        task_id TEXT,
        message TEXT DEFAULT '',
        meta_json TEXT DEFAULT '{}',
        ts TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS wf_memories (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL,
        role_id TEXT,
        category TEXT NOT NULL,
        evidence_id TEXT,
        content TEXT NOT NULL,
        tags TEXT DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS wf_role_states (
        role_id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        current_task_id TEXT,
        last_action TEXT,
        last_finding TEXT,
        last_model TEXT,
        tasks_completed INTEGER DEFAULT 0,
        tasks_failed INTEGER DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS wf_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    _mode = "sqlite";
    return _db;
  } catch {
    _mode = "disabled";
    return null;
  }
}

export function getWorkforceStorageMode() {
  getWorkforceDb();
  return _mode === "sqlite" ? "node:sqlite (WAL)" : "json-fallback";
}

export function closeWorkforceDb() {
  if (_db) {
    try { _db.close(); } catch { /* ignore */ }
    _db = null;
  }
  _mode = "uninitialized";
}
