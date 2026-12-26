# New Laptop Setup & Database Transfer Guide

> **For AI Assistants (Antigravity / Claude Code / Codex):**
> This file is the single source of truth for setting up this repository on a new laptop and transferring the private local databases cleanly. Check every item below and install whatever is missing automatically.

---

## 1. Copy-Paste Prompt for AI on the New Laptop

After cloning the repo, open the folder in your AI IDE and paste this exact message:

```text
Read docs/NEW_LAPTOP_SETUP.md and run `node scripts/transfer_state.mjs doctor`.
Check everything inside this folder, install any missing submodules, npm packages,
frontend build, and Python ML requirements automatically, and tell me when the app
is verified and ready to start on http://localhost:5002.
```

If you also copied your private backup folder from the old laptop (e.g. `D:\Option-Trading-Local-Backup`), add:

```text
Also restore my local database and .env using:
node scripts/transfer_state.mjs import "D:\Option-Trading-Local-Backup"
```

---

## 2. Step 0 — Clone the Repository on the New Laptop

```powershell
git clone --recurse-submodules https://github.com/nilanjan-guha/Option-Trading.git
cd Option-Trading
```

---

## 3. Automated Setup Checklist (Run by AI or Manually)

1. **Audit current environment (zero external deps required):**
   ```powershell
   node scripts/transfer_state.mjs doctor
   ```
2. **Initialize Git submodules (if any are empty):**
   ```powershell
   git submodule update --init --recursive
   ```
3. **Verify Node.js 22+ is installed** (required for built-in `node:sqlite`):
   ```powershell
   node --version
   ```
4. **Install backend dependencies:**
   ```powershell
   cd nse-dashboard
   npm install
   cd ..
   ```
5. **Install frontend dependencies & build production UI:**
   ```powershell
   cd nse-dashboard/client
   npm install
   npm run build
   cd ../..
   ```
6. **Install Python ML sidecar dependencies *(optional for live `/quant-signal`)*:**
   ```powershell
   pip install -r ml_service/requirements.txt
   ```
7. **Restore `.env` and local databases** (see Section 4 below). If starting fresh without a backup, copy `.env.example` to `.env` and add your own API keys.
8. **Optional GitHub CLI auth** *(for autonomous feature-branch push & PRs)*:
   ```powershell
   gh auth login
   ```
9. **Run verification checks:**
   ```powershell
   cd nse-dashboard
   npm run audit
   npm test
   ```
   *(All checks should pass with `0 FAIL`.)*

---

## 4. Why Databases & `.env` Are NOT Pushed to GitHub (and How to Transfer Them)

`https://github.com/nilanjan-guha/Option-Trading` is a **public** repository. Therefore:
- **NEVER commit or push `.env`** (contains your private Upstox, Gemini, Groq, etc. API keys).
- **NEVER commit or push `.operator_token` or `nse-dashboard/data/automation/`**.
- **Do NOT commit live SQLite WAL files** (`workforce.db`, `rag_vectors.db`, `dataset_cache.json`) — they change constantly while running, exceed normal Git hygiene, and can corrupt if snapshotted mid-write.

### Exact 1-Command Export (Old Laptop)

First stop `npm start` on the old laptop so SQLite flushes cleanly, then run from repo root:

```powershell
node scripts/transfer_state.mjs export
```

This creates **`..\Option-Trading-Local-Backup`** (outside the Git repo!) containing:
- `.env` (private API keys — keep offline/private!)
- `nse-dashboard/data/shards/workforce.db` (all 56+ verified lessons, memories, messages, dynamic agents, studio level)
- `nse-dashboard/data/shards/rag_vectors.db` (full 2,600+ chunk Vector RAG database incl. live internet research)
- `nse-dashboard/data/historical_vault/*.json` (2Y historical market vault)
- All strategy playbooks, learned patterns, caches & `backup_manifest.json`
- Automatically **excludes** `.operator_token`, `node_modules/`, and `.agent_worktrees/`

Copy `Option-Trading-Local-Backup` to your new laptop via **USB / pendrive** (or encrypted private cloud).

### Exact 1-Command Import (New Laptop)

```powershell
node scripts/transfer_state.mjs import "PATH_TO\Option-Trading-Local-Backup"
```

This restores your `.env`, databases, and historical vault into the new clone and automatically runs `doctor` to confirm everything is healthy.

---

## 5. Daily Run Commands on the New Laptop

**Single Command — Auto-Starts Everything:**
```powershell
cd Option-Trading/nse-dashboard
npm start
```
The supervisor (`scripts/supervisor.mjs`) automatically starts and manages:
- **Main Dashboard, 3D Office, Signals & Full Autopilot** (`http://localhost:5002`)
- **Python ML `/quant-signal` sidecar** (`http://127.0.0.1:8010`, disable with `ML_AUTO_START=false` in `.env`)
- **`nse-mcp` market data bridge** (auto-started on demand by `server.js` once built)
- **Optional local Ollama** (`127.0.0.1:11434`, if installed) & **`freellmapi`** (`127.0.0.1:3001`, if built)

**Optional — Run Python ML sidecar manually (from repo root):**
```powershell
cd Option-Trading
python -m uvicorn ml_service.app:app --host 127.0.0.1 --port 8010
```

Open **`http://localhost:5002`** in Chrome or Edge.

### Keeping Both Laptops Synced Later

```powershell
git pull origin main
```

Then restart `npm start`.
