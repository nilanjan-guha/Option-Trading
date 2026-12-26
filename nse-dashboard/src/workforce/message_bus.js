/**
 * Real Structured Agent-to-Agent Messaging & Meeting Bus (src/workforce/message_bus.js)
 *
 * Replaces status-only events with genuine persisted multi-agent communication:
 *   senderRoleId -> recipientRoleId | BROADCAST
 *   conversationId, taskId, messageType, content, evidenceRefs, parentMessageId, status
 *
 * Enforces bounded turn caps per conversation to guarantee termination (no infinite chat loops).
 */

import { redactSecrets } from "../automation_agents/redactor.js";
import { emitWorkforceEvent } from "./event_bus.js";
import { getWorkforceDb } from "./workforce_db.js";

export const MESSAGE_TYPES = {
  REQUEST: "REQUEST",
  RESPONSE: "RESPONSE",
  QUESTION: "QUESTION",
  FINDING: "FINDING",
  REVIEW: "REVIEW",
  DISAGREEMENT: "DISAGREEMENT",
  TASK_HANDOFF: "TASK_HANDOFF",
  APPROVAL_REQUEST: "APPROVAL_REQUEST",
  APPROVAL_RESULT: "APPROVAL_RESULT",
};

export const MAX_CONVERSATION_TURNS = 18;
const _memMessages = [];
let _memMsgSeq = 1;

function hydrateMessage(row) {
  if (!row) return null;
  let evidenceRefs = [];
  try { evidenceRefs = JSON.parse(row.evidence_refs_json || "[]"); } catch { evidenceRefs = []; }
  return {
    seq: row.seq || 0,
    messageId: row.message_id,
    conversationId: row.conversation_id,
    taskId: row.task_id || null,
    senderRoleId: row.sender_role_id,
    recipientRoleId: row.recipient_role_id,
    messageType: row.message_type,
    content: row.content,
    evidenceRefs,
    parentMessageId: row.parent_message_id || null,
    replyMessageId: row.reply_message_id || null,
    status: row.status || "OPEN",
    providerUsed: row.provider_used || null,
    ts: row.ts,
  };
}

export function countConversationTurns(conversationId) {
  if (!conversationId) return 0;
  const db = getWorkforceDb();
  if (db) {
    const row = db.prepare("SELECT COUNT(*) AS cnt FROM wf_messages WHERE conversation_id = ?").get(conversationId);
    return Number(row?.cnt || 0);
  }
  return _memMessages.filter((m) => m.conversationId === conversationId).length;
}

export function sendAgentMessage({
  senderRoleId,
  recipientRoleId = "BROADCAST",
  taskId = null,
  conversationId = null,
  messageType = MESSAGE_TYPES.FINDING,
  content = "",
  evidenceRefs = [],
  parentMessageId = null,
  status = "OPEN",
  providerUsed = null,
  maxTurns = MAX_CONVERSATION_TURNS,
} = {}) {
  const convId = String(conversationId || (taskId ? `CONV-${taskId}` : `CONV-${Date.now()}`));
  const turnCount = countConversationTurns(convId);
  if (turnCount >= Math.max(2, Number(maxTurns || MAX_CONVERSATION_TURNS))) {
    return {
      ok: false,
      limited: true,
      error: `Conversation ${convId} reached turn cap (${turnCount}/${maxTurns})`,
    };
  }

  const validType = MESSAGE_TYPES[String(messageType || "").toUpperCase()] || MESSAGE_TYPES.FINDING;
  const safeContent = redactSecrets(String(content || "")).trim().slice(0, 1200);
  if (!safeContent) return { ok: false, error: "Empty agent message content" };

  const safeRefs = (Array.isArray(evidenceRefs) ? evidenceRefs : [])
    .slice(0, 12)
    .map((r) => redactSecrets(String(r || "")).slice(0, 180))
    .filter(Boolean);

  const ts = new Date().toISOString();
  const messageId = `MSG_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const db = getWorkforceDb();

  let seq = _memMsgSeq++;
  if (db) {
    const info = db.prepare(`
      INSERT INTO wf_messages (
        message_id, conversation_id, task_id, sender_role_id, recipient_role_id,
        message_type, content, evidence_refs_json, parent_message_id, status, provider_used, ts
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      messageId,
      convId,
      taskId ? String(taskId) : null,
      String(senderRoleId || "CHIEF_ORCHESTRATOR"),
      String(recipientRoleId || "BROADCAST"),
      validType,
      safeContent,
      JSON.stringify(safeRefs),
      parentMessageId ? String(parentMessageId) : null,
      String(status || "OPEN"),
      providerUsed ? String(providerUsed) : null,
      ts
    );
    seq = Number(info.lastInsertRowid || seq);

    if (parentMessageId) {
      try {
        db.prepare("UPDATE wf_messages SET reply_message_id = ?, status = 'REPLIED' WHERE message_id = ?").run(messageId, parentMessageId);
      } catch { /* ignore */ }
    }
  } else {
    const rec = {
      seq,
      messageId,
      conversationId: convId,
      taskId,
      senderRoleId: String(senderRoleId || "CHIEF_ORCHESTRATOR"),
      recipientRoleId: String(recipientRoleId || "BROADCAST"),
      messageType: validType,
      content: safeContent,
      evidenceRefs: safeRefs,
      parentMessageId,
      replyMessageId: null,
      status: String(status || "OPEN"),
      providerUsed,
      ts,
    };
    _memMessages.unshift(rec);
    if (parentMessageId) {
      const parent = _memMessages.find((m) => m.messageId === parentMessageId);
      if (parent) {
        parent.replyMessageId = messageId;
        parent.status = "REPLIED";
      }
    }
  }

  const msg = {
    seq,
    messageId,
    conversationId: convId,
    taskId,
    senderRoleId: String(senderRoleId || "CHIEF_ORCHESTRATOR"),
    recipientRoleId: String(recipientRoleId || "BROADCAST"),
    messageType: validType,
    content: safeContent,
    evidenceRefs: safeRefs,
    parentMessageId,
    status: String(status || "OPEN"),
    providerUsed,
    ts,
  };

  emitWorkforceEvent({
    roleId: msg.senderRoleId,
    event: "AGENT_MESSAGE",
    status: validType === MESSAGE_TYPES.DISAGREEMENT ? "REVIEWING" : "ANALYZING",
    taskId: msg.taskId,
    message: `[${validType}] ${msg.senderRoleId} → ${msg.recipientRoleId}: ${safeContent.slice(0, 180)}`,
    meta: { messageId, conversationId: convId, recipientRoleId: msg.recipientRoleId, messageType: validType, evidenceRefs: safeRefs, parentMessageId, providerUsed },
  });

  return { ok: true, message: msg };
}

export function listAgentMessages({ conversationId = null, taskId = null, roleId = null, limit = 60 } = {}) {
  const maxN = Math.min(200, Math.max(1, Number(limit || 60)));
  const db = getWorkforceDb();
  if (db) {
    const clauses = [];
    const params = [];
    if (conversationId) { clauses.push("conversation_id = ?"); params.push(String(conversationId)); }
    if (taskId) { clauses.push("task_id = ?"); params.push(String(taskId)); }
    if (roleId) { clauses.push("(sender_role_id = ? OR recipient_role_id = ?)"); params.push(String(roleId), String(roleId)); }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = db.prepare(`SELECT * FROM wf_messages ${where} ORDER BY seq DESC LIMIT ?`).all(...params, maxN);
    return rows.map(hydrateMessage).reverse();
  }
  return _memMessages
    .filter((m) =>
      (!conversationId || m.conversationId === conversationId) &&
      (!taskId || m.taskId === taskId) &&
      (!roleId || m.senderRoleId === roleId || m.recipientRoleId === roleId)
    )
    .slice(0, maxN)
    .reverse();
}

export function getActiveMeetingRoomActivity({ windowMs = 90_000 } = {}) {
  const cutoffMs = Date.now() - Math.max(10_000, Number(windowMs || 90_000));
  const recent = listAgentMessages({ limit: 40 }).filter((m) => (Date.parse(m.ts) || 0) >= cutoffMs);
  if (!recent.length) return { active: false, conversations: [], participants: [] };

  const byConv = new Map();
  for (const m of recent) {
    if (!byConv.has(m.conversationId)) byConv.set(m.conversationId, { conversationId: m.conversationId, participants: new Set(), messageCount: 0, latestAt: m.ts, latestType: m.messageType, topic: m.content.slice(0, 90) });
    const c = byConv.get(m.conversationId);
    c.participants.add(m.senderRoleId);
    if (m.recipientRoleId && m.recipientRoleId !== "BROADCAST") c.participants.add(m.recipientRoleId);
    c.messageCount += 1;
    c.latestAt = m.ts;
    c.latestType = m.messageType;
  }

  const conversations = [...byConv.values()]
    .map((c) => ({ ...c, participants: [...c.participants] }))
    .sort((a, b) => Date.parse(b.latestAt) - Date.parse(a.latestAt));
  const participants = [...new Set(conversations.slice(0, 2).flatMap((c) => c.participants))].slice(0, 8);
  return {
    active: participants.length >= 2,
    conversations: conversations.slice(0, 6),
    participants,
  };
}
