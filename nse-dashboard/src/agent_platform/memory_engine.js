/**
 * Persistent Long-Term + Cross-Chat Memory Engine (agent_platform/memory_engine.js)
 *
 * Implements the 3 separate memory tiers from the AI Agent Architecture:
 *   1. Short-Term Memory: active conversation turns (handled per-bot session).
 *   2. Long-Term User Memory: user preferences, risk rules, budgets, watched tickers,
 *      preferred language (Hinglish/English), and explicit "remember..." rules persisted across ALL chats!
 *   3. Knowledge Memory: BM25 code/doc + solved-incident KB (delegated cleanly to rag_code_index).
 */

import path from "path";
import { fileURLToPath } from "url";
import { readJsonSafe, redactSecrets, writeJsonAtomic } from "../automation_agents/redactor.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const USER_MEMORY_FILE = path.resolve(__dirname, "..", "..", "data", "automation", "user_long_term_memory.json");

const MAX_MEMORIES = 80;
let _memCache = null;

function defaultStore() {
  return {
    version: 1,
    updatedAt: null,
    items: [],
  };
}

export function loadUserMemory() {
  if (_memCache) return _memCache;
  const saved = readJsonSafe(USER_MEMORY_FILE, null);
  _memCache = saved && Array.isArray(saved.items)
    ? { version: 1, updatedAt: saved.updatedAt || null, items: saved.items.slice(0, MAX_MEMORIES) }
    : defaultStore();
  return _memCache;
}

function saveUserMemory(persist = true) {
  if (!_memCache || !persist) return;
  _memCache.updatedAt = new Date().toISOString();
  try {
    writeJsonAtomic(USER_MEMORY_FILE, _memCache);
  } catch {
    // ignore disk errors
  }
}

export function listMemoryItems() {
  return loadUserMemory().items;
}

export function upsertMemoryItem({ key = null, category = "PREFERENCE", text, source = "chat" }, persist = true) {
  const cleanText = redactSecrets(String(text || "").trim()).slice(0, 260);
  if (!cleanText) return null;
  const store = loadUserMemory();
  const normKey = key || `${category}:${cleanText.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 48)}`;
  const existing = store.items.find((m) => m.key === normKey || m.text.toLowerCase() === cleanText.toLowerCase());
  const now = new Date().toISOString();

  if (existing) {
    existing.text = cleanText;
    existing.category = category;
    existing.updatedAt = now;
    existing.hits = (existing.hits || 1) + 1;
    saveUserMemory(persist);
    return existing;
  }

  const item = {
    id: `MEM_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    key: normKey,
    category,
    text: cleanText,
    source,
    hits: 1,
    createdAt: now,
    updatedAt: now,
  };
  store.items.unshift(item);
  if (store.items.length > MAX_MEMORIES) store.items = store.items.slice(0, MAX_MEMORIES);
  saveUserMemory(persist);
  return item;
}

export function deleteMemoryItem(id, persist = true) {
  const store = loadUserMemory();
  const before = store.items.length;
  store.items = store.items.filter((m) => m.id !== id);
  if (store.items.length !== before) {
    saveUserMemory(persist);
    return true;
  }
  return false;
}

/**
 * Automatically extract durable user preferences/instructions from natural chat messages
 * (e.g., "remember...", "yaad rakhna...", Hinglish preference, budget limit, watched ticker, SL rule).
 */
export function extractAndSaveMemoriesFromMessage(rawMessage, source = "chat", persist = true) {
  const msg = redactSecrets(String(rawMessage || "").trim());
  if (!msg || msg.length < 6) return [];
  const added = [];

  // 1. Explicit "remember / yaad rakhna / note that / hamesha" instruction
  const expMatch = msg.match(/(?:remember(?:\s+that)?|yaad\s+rakh(?:na)?|always\s+|hamesha\s+|never\s+|kabhi\s+mat\s+)([^.?!\n]{6,180})/i);
  if (expMatch) {
    const it = upsertMemoryItem({ category: "INSTRUCTION", text: msg.slice(0, 200), source }, persist);
    if (it) added.push(it);
  }

  // 2. Option buying budget preference (e.g., "under 1500 rs", "budget 2000")
  const bMatch = msg.match(/(?:under|below|max|budget|limit)\s*(?:rs\.?|₹)?\s*(\d{3,5})\s*(?:rs|₹|rupees)?/i);
  if (bMatch) {
    const amt = Number(bMatch[1]);
    if (amt >= 300 && amt <= 50000) {
      const it = upsertMemoryItem({ key: "pref:option_budget", category: "BUDGET", text: `User option buying budget preference: <= ₹${amt}/lot`, source }, persist);
      if (it) added.push(it);
    }
  }

  // 3. Language preference (Hinglish)
  if (/\b(hinglish|hindi)\b/i.test(msg)) {
    const it = upsertMemoryItem({ key: "pref:language", category: "PREFERENCE", text: "User prefers concise Hinglish/Hindi explanations with exact numbers.", source }, persist);
    if (it) added.push(it);
  }

  // 4. Risk discipline preferences
  if (/\b(no\s+fake|no\s+loss|pullback|only\s+5m|strict\s+sl|debit\s+spread)\b/i.test(msg)) {
    const it = upsertMemoryItem({ key: "pref:risk_style", category: "RISK_RULE", text: "User prioritizes strict SL/risk caps, 5m/pullback confirmation, and avoiding fake-breakout chasing.", source }, persist);
    if (it) added.push(it);
  }

  return added;
}

/**
 * Retrieve relevant long-term user memories for the current query using token overlap + recency.
 */
export function retrieveRelevantMemories(query = "", limit = 6) {
  const items = loadUserMemory().items;
  if (!items.length) return [];
  const qToks = new Set(String(query || "").toLowerCase().split(/[^a-z0-9_]+/).filter((w) => w.length >= 3));
  const scored = items.map((m, idx) => {
    const mToks = String(m.text || "").toLowerCase().split(/[^a-z0-9_]+/);
    let overlap = 0;
    for (const w of mToks) if (qToks.has(w)) overlap += 1;
    const catBoost = m.category === "INSTRUCTION" || m.category === "RISK_RULE" ? 2 : 1;
    const recency = Math.max(0, 1 - idx * 0.03);
    return { item: m, score: overlap * 2 + catBoost + recency };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.item);
}
