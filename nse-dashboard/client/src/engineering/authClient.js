const API_BASE = import.meta.env?.DEV
  ? "http://localhost:5002"
  : typeof window !== "undefined"
    ? window.location.origin
    : "http://localhost:5002";

let _cachedToken = null;
let _pendingTokenFetch = null;

export function getApiBase() {
  return API_BASE;
}

export async function getOperatorToken() {
  if (_cachedToken) return _cachedToken;
  if (_pendingTokenFetch) return _pendingTokenFetch;
  _pendingTokenFetch = fetch(`${API_BASE}/api/sentinel/auth-bootstrap`)
    .then((r) => r.json())
    .then((j) => {
      if (j?.ok && j.token) _cachedToken = j.token;
      return _cachedToken || "";
    })
    .catch(() => "")
    .finally(() => { _pendingTokenFetch = null; });
  return _pendingTokenFetch;
}

export async function operatorFetch(pathOrUrl, options = {}) {
  const url = pathOrUrl.startsWith("http") ? pathOrUrl : `${API_BASE}${pathOrUrl}`;
  const headers = { ...(options.headers || {}) };
  const tok = await getOperatorToken();
  if (tok) headers["x-agent-token"] = tok;
  const res = await fetch(url, { ...options, headers });
  if (res.status === 401) {
    _cachedToken = null;
    const freshTok = await getOperatorToken();
    if (freshTok) {
      return fetch(url, { ...options, headers: { ...headers, "x-agent-token": freshTok } });
    }
  }
  return res;
}

export async function mintTaskSseUrl(taskId) {
  const res = await operatorFetch(`/api/engineering/tasks/${encodeURIComponent(taskId)}/sse-token`, { method: "POST" });
  const j = await res.json();
  if (!j?.ok || !j.sseToken) throw new Error(j?.error || "Failed to acquire task SSE token");
  return `${API_BASE}/api/engineering/tasks/${encodeURIComponent(taskId)}/events?sseToken=${encodeURIComponent(j.sseToken)}`;
}

export async function mintWorkforceSseUrl() {
  const res = await operatorFetch(`/api/workforce/sse-token`, { method: "POST" });
  const j = await res.json();
  if (!j?.ok || !j.sseToken) throw new Error(j?.error || "Failed to acquire workforce SSE token");
  return `${API_BASE}/api/workforce/events/stream?sseToken=${encodeURIComponent(j.sseToken)}`;
}
