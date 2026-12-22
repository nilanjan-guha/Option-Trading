# Autonomous Free-First AI Company (`feature/autonomous-ai-company`)

## Hardware Detected & Default Free-First Policy
- **CPU:** Intel Core i5-1345U · **RAM:** 16 GB (`15.53 GB` usable) · **GPU:** Intel UHD Graphics
- **Installed Local Model:** `qwen2.5:1.5b` (`986 MB`, fast local inference on CPU with zero API bill)
- **Default Priority (`ai_router.js`):** `ollama-local` is **primary** (`OLLAMA_PRIMARY=true`). Set `FREE_ONLY_LOCAL=true` to strictly disable all external cloud endpoints. Optional documented cloud APIs (official Google AI Studio `GEMINI_API_KEY`/`GEMINI_API_KEYS`, Cloudflare Workers AI, Cerebras, Groq, OpenRouter) act strictly as fallbacks when configured.
- **Excluded Intentionally:** Unofficial reverse-engineered web wrappers (`gemini-web2api`) are **not** integrated.

## Architecture Implemented
- **Persistence (`src/workforce/workforce_db.js`):** Built-in `node:sqlite` (`DatabaseSync`, WAL mode) at `nse-dashboard/data/shards/workforce.db` (zero external SQL server) storing `wf_jobs`, `wf_events`, `wf_memories`, and `wf_role_states` with automatic restart crash recovery (`recoverInterruptedWorkforceJobs()`).
- **20 Named Employees across 6 Departments & 14 Rooms (`src/workforce/agent_registry.js`):**
  - *Executive:* **Astra** (Chief AI Orchestrator)
  - *Market Intelligence:* **Pulse**, **Atlas**, **Flow**, **Apex** (SMC Analyst)
  - *Quant Research:* **Quanta**, **Tuner** (Strategy Optimizer), **Forge**, **Neuron**, **Proof** *(veto)*
  - *Risk Management:* **Guardian** *(veto)*, **Vault** (Paper Trading Supervisor)
  - *Data & Platform:* **Schema**, **Beacon**, **Cipher** *(veto)*
  - *Engineering:* **Blueprint**, **Builder**, **Pixel**, **Hawk** *(veto)*, **Shipper** (GitOps / Release Engineer)
- **Real AI-Driven Worker Runtime (`src/workforce/worker_runtime.js`):** Retrieves upstream job outputs & SQLite memory, invokes authorized read-only tools (market snapshot, scanner, order flow, Vault coverage, ML report, repo index, Git context, secret-pattern security scan, Risk Officer veto), calls the shared free-first AI router (`maxConcurrent: 2`, priority queue, circuit breaker, abort cancellation) within per-role daily budgets, and persists evidence to memory + SSE event stream. Refuses to fabricate AI output when LLM is unavailable.
- **Interactive 14-Room 3D Office (`client/src/engineering/EngineeringStudioCanvas.jsx`):** Renders all 14 rooms and 20 clickable articulated 3D avatars mapped strictly to real backend SQLite states, camera room navigation, employee inspector drawer (personality, live task, model, budget, recent events, memory, one-click task runner), live Workforce SSE stream, and `AI QUEUE` tab with Cancel/Retry controls. Keeps `WebGLErrorBoundary` + `2D CLASSIC VIEW` fallback and zero `<input>`/`<form>` elements in `LAB`.

## Single-Command Startup
```powershell
cd "C:\Nagarro\MyCreations\Option Trading\nse-dashboard"
npm start
```
Open **`http://127.0.0.1:5002`** → **LAB** tab. (`supervisor.mjs` automatically manages the Node server on `5002`, local Ollama on `11434`, and optional Python LightGBM ML sidecar on `8010`.)
