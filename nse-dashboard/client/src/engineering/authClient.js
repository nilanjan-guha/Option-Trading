const API_BASE = import.meta.env?.DEV
  ? "http://localhost:5002"
  : typeof window !== "undefined"
    ? window.location.origin
    : "http://localhost:5002";

let _cachedToken = null;
let _pendingTokenFetch = null;
let _tokenGeneration = 0;

export function getApiBase() {
  return API_BASE;
}

/**
 * Validate external/user-supplied URLs before rendering them in anchor hrefs.
 * Only permits http: and https: protocols.
 */
export function safeHttpUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const base = typeof window !== "undefined" ? window.location.origin : "http://localhost";
    const parsed = new URL(trimmed, base);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

function withDefaultTimeout(options = {}, timeoutMs = 12_000) {
  if (options?.signal || typeof AbortSignal === "undefined" || typeof AbortSignal.timeout !== "function") {
    return options;
  }
  return { ...options, signal: AbortSignal.timeout(timeoutMs) };
}

export async function getOperatorToken() {
  if (_cachedToken) return _cachedToken;
  if (_pendingTokenFetch) return _pendingTokenFetch;
  const startGen = _tokenGeneration;
  _pendingTokenFetch = fetch(`${API_BASE}/api/sentinel/auth-bootstrap`, withDefaultTimeout({}, 6000))
    .then(async (r) => {
      if (!r.ok) return "";
      const j = await r.json().catch(() => null);
      if (j?.ok && j.token && _tokenGeneration === startGen) {
        _cachedToken = String(j.token);
        return _cachedToken;
      }
      return j?.token ? String(j.token) : (_cachedToken || "");
    })
    .catch(() => "")
    .finally(() => { _pendingTokenFetch = null; });
  return _pendingTokenFetch;
}

export async function operatorFetch(pathOrUrl, options = {}) {
  const url = pathOrUrl.startsWith("http") ? pathOrUrl : `${API_BASE}${pathOrUrl}`;
  const headers = { ...(options.headers || {}) };
  const genBefore = _tokenGeneration;
  const tok = await getOperatorToken();
  if (tok) headers["x-agent-token"] = tok;
  const reqOpts = withDefaultTimeout({ ...options, headers }, 12_000);
  const res = await fetch(url, reqOpts);
  if (res.status === 401) {
    if (_tokenGeneration === genBefore && _cachedToken === tok) {
      _cachedToken = null;
      _tokenGeneration += 1;
    }
    const freshTok = await getOperatorToken();
    if (freshTok && freshTok !== tok) {
      return fetch(url, withDefaultTimeout({ ...options, headers: { ...headers, "x-agent-token": freshTok } }, 12_000));
    }
  }
  return res;
}

export async function mintTaskSseUrl(taskId) {
  const res = await operatorFetch(`/api/engineering/tasks/${encodeURIComponent(taskId)}/sse-token`, { method: "POST" });
  const j = await res.json().catch(() => null);
  if (!res.ok || !j?.ok || !j.sseToken) throw new Error(j?.error || `Failed to acquire task SSE token (${res.status})`);
  return `${API_BASE}/api/engineering/tasks/${encodeURIComponent(taskId)}/events?sseToken=${encodeURIComponent(j.sseToken)}`;
}

export async function mintWorkforceSseUrl() {
  const res = await operatorFetch(`/api/workforce/sse-token`, { method: "POST" });
  const j = await res.json().catch(() => null);
  if (!res.ok || !j?.ok || !j.sseToken) throw new Error(j?.error || `Failed to acquire workforce SSE token (${res.status})`);
  return `${API_BASE}/api/workforce/events/stream?sseToken=${encodeURIComponent(j.sseToken)}`;
}
