/**
 * Persistent SQLite Workforce Store (`node:sqlite` DatabaseSync, zero external SQL server!)
 * (src/workforce/workforce_db.js)
 *
 * Stores transactional workforce state in `nse-dashboard/data/shards/workforce.db` (WAL mode):
 *   - wf_jobs               (durable queue, depends_on, checkpoints, leases, retries, crash recovery)
 *   - wf_events             (sequential SSE-ready audit ledger)
 *   - wf_messages           (real structured agent-to-agent conversations & handoffs)
 *   - wf_controls           (global, department & per-employee pause/stop controls)
 *   - wf_loss_investigations(TRADE_CLOSED_WITH_LOSS evidence & root-cause reports)
 *   - wf_deployments        (end-to-end build -> restart -> health -> rollback ledger)
 *   - wf_memories           (shared company + per-employee personal memory)
 *   - wf_role_states        (live 20-employee status & metrics)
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

function tryAlterColumn(db, sql) {
  try {
    db.exec(sql);
  } catch {
    // column already exists
  }
}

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
    _db.exec("PRAGMA busy_timeout = 5000;");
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
        conversation_id TEXT,
        assigned_by_role_id TEXT,
        paused_checkpoint_json TEXT,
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

      CREATE TABLE IF NOT EXISTS wf_messages (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        message_id TEXT UNIQUE NOT NULL,
        conversation_id TEXT NOT NULL,
        task_id TEXT,
        sender_role_id TEXT NOT NULL,
        recipient_role_id TEXT NOT NULL,
        message_type TEXT NOT NULL,
        content TEXT NOT NULL,
        evidence_refs_json TEXT DEFAULT '[]',
        parent_message_id TEXT,
        reply_message_id TEXT,
        status TEXT DEFAULT 'OPEN',
        provider_used TEXT,
        ts TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS wf_controls (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS wf_loss_investigations (
        investigation_id TEXT PRIMARY KEY,
        trade_id TEXT NOT NULL,
        symbol TEXT NOT NULL,
        strategy_id TEXT,
        strategy_version TEXT,
        net_pnl REAL NOT NULL,
        root_cause_category TEXT,
        status TEXT NOT NULL,
        conversation_id TEXT,
        trade_json TEXT DEFAULT '{}',
        findings_json TEXT DEFAULT '{}',
        report_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS wf_deployments (
        deployment_id TEXT PRIMARY KEY,
        task_id TEXT,
        branch_name TEXT,
        commit_sha TEXT,
        build_id TEXT,
        diff_hash TEXT,
        files_changed_json TEXT DEFAULT '[]',
        stages_json TEXT DEFAULT '[]',
        status TEXT NOT NULL,
        health_json TEXT,
        rollback_status TEXT,
        test_report_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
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

      CREATE TABLE IF NOT EXISTS wf_dynamic_agents (
        role_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        title TEXT NOT NULL,
        department TEXT NOT NULL,
        room TEXT NOT NULL,
        offset_json TEXT DEFAULT '[0,0.35]',
        coat_color TEXT,
        accent_color TEXT,
        personality TEXT,
        objective TEXT,
        system_prompt TEXT,
        tools_json TEXT DEFAULT '[]',
        permissions_json TEXT DEFAULT '[]',
        daily_call_budget INTEGER DEFAULT 40,
        hired_by_role_id TEXT,
        specialty TEXT,
        status TEXT DEFAULT 'ACTIVE',
        avatar_json TEXT DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS wf_intelligence_ledger (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        entry_id TEXT UNIQUE NOT NULL,
        category TEXT NOT NULL,
        symbol TEXT DEFAULT '',
        role_id TEXT DEFAULT 'CHIEF_ORCHESTRATOR',
        title TEXT NOT NULL,
        summary TEXT DEFAULT '',
        status TEXT DEFAULT 'RECORDED',
        score REAL,
        dedupe_key TEXT DEFAULT '',
        evidence_refs_json TEXT DEFAULT '[]',
        meta_json TEXT DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_wf_intel_cat_ts ON wf_intelligence_ledger(category, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_wf_intel_dedupe ON wf_intelligence_ledger(dedupe_key, created_at DESC);

      CREATE TABLE IF NOT EXISTS wf_shadow_trades (
        trade_id TEXT PRIMARY KEY,
        symbol TEXT NOT NULL,
        action TEXT NOT NULL,
        contract TEXT NOT NULL,
        strategy_id TEXT DEFAULT 'E2E_SIGNAL',
        regime TEXT DEFAULT 'UNKNOWN',
        lot_size INTEGER NOT NULL,
        entry_price REAL NOT NULL,
        current_price REAL NOT NULL,
        stop_loss REAL NOT NULL,
        target1 REAL NOT NULL,
        target2 REAL NOT NULL,
        exit_price REAL,
        exit_reason TEXT,
        gross_pnl REAL DEFAULT 0,
        charges_rs REAL DEFAULT 0,
        net_pnl REAL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'OPEN',
        paper_only INTEGER NOT NULL DEFAULT 1,
        opened_at TEXT NOT NULL,
        closed_at TEXT,
        meta_json TEXT DEFAULT '{}'
      );

      CREATE TABLE IF NOT EXISTS wf_signal_outcomes (
        outcome_id TEXT PRIMARY KEY,
        symbol TEXT NOT NULL,
        action TEXT NOT NULL,
        contract TEXT DEFAULT '',
        regime TEXT DEFAULT 'UNKNOWN',
        strategy_id TEXT DEFAULT '',
        entry_spot REAL,
        entry_option_ltp REAL,
        stop_loss REAL,
        target1 REAL,
        conviction REAL,
        status TEXT NOT NULL DEFAULT 'PENDING',
        grade TEXT DEFAULT 'PENDING',
        spot_at_grade REAL,
        option_ltp_at_grade REAL,
        move_pct REAL,
        rag_chunk_ids_json TEXT DEFAULT '[]',
        created_at TEXT NOT NULL,
        grade_after_ms INTEGER NOT NULL,
        graded_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_wf_sig_out_status ON wf_signal_outcomes(status, grade_after_ms);

      CREATE TABLE IF NOT EXISTS wf_brain_synapses (
        synapse_key TEXT PRIMARY KEY,
        pillar_name TEXT NOT NULL,
        weight REAL NOT NULL DEFAULT 1.0,
        positive_reinforcements INTEGER DEFAULT 0,
        negative_reinforcements INTEGER DEFAULT 0,
        total_updates INTEGER DEFAULT 0,
        last_delta REAL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS wf_brain_episodes (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        episode_id TEXT UNIQUE NOT NULL,
        symbol TEXT DEFAULT '',
        regime TEXT DEFAULT 'UNKNOWN',
        action TEXT DEFAULT '',
        predicted_conviction REAL,
        outcome_grade TEXT NOT NULL,
        reward REAL NOT NULL,
        calibration_error REAL,
        pillars_json TEXT DEFAULT '{}',
        critique TEXT DEFAULT '',
        consolidated INTEGER DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_wf_brain_ep_cons ON wf_brain_episodes(consolidated, created_at DESC);
    `);
    // Safe forward migration for pre-existing workforce.db tables
    tryAlterColumn(_db, "ALTER TABLE wf_jobs ADD COLUMN conversation_id TEXT;");
    tryAlterColumn(_db, "ALTER TABLE wf_jobs ADD COLUMN assigned_by_role_id TEXT;");
    tryAlterColumn(_db, "ALTER TABLE wf_jobs ADD COLUMN paused_checkpoint_json TEXT;");

    pruneOldWorkforceRows(_db);
    _mode = "sqlite";
    return _db;
  } catch {
    _mode = "disabled";
    return null;
  }
}

export function pruneOldWorkforceRows(db = _db, { maxDays = 21 } = {}) {
  if (!db) return { ok: false, deleted: 0 };
  const days = Math.max(3, Number(maxDays || 21));
  const cutoffIso = new Date(Date.now() - days * 86_400_000).toISOString();
  let deleted = 0;
  try {
    db.exec("BEGIN IMMEDIATE");
    deleted += Number(db.prepare("DELETE FROM wf_jobs WHERE status IN ('COMPLETED', 'FAILED', 'CANCELLED') AND updated_at < ?").run(cutoffIso)?.changes || 0);
    deleted += Number(db.prepare("DELETE FROM wf_messages WHERE created_at < ?").run(cutoffIso)?.changes || 0);
    deleted += Number(db.prepare("DELETE FROM wf_events WHERE created_at < ?").run(cutoffIso)?.changes || 0);
    deleted += Number(db.prepare("DELETE FROM wf_signal_outcomes WHERE status = 'GRADED' AND created_at < ?").run(cutoffIso)?.changes || 0);
    db.exec("COMMIT");
  } catch {
    try { db.exec("ROLLBACK"); } catch { /* ignore */ }
  }
  return { ok: true, deleted };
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
