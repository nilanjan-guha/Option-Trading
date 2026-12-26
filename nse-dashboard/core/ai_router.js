const PROVIDER_TIMEOUT_MAP = { 'gemini': 60000, 'groq': 10000, 'default': 30000 };
const providerFailures = new Map();

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = null) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs || PROVIDER_TIMEOUT_MAP.default);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    return await response.json();
  } finally {
    clearTimeout(id);
  }
}

async function routeRequest(providerId, requestData) {
  const timeout = PROVIDER_TIMEOUT_MAP[providerId] || PROVIDER_TIMEOUT_MAP.default;
  try {
    return await fetchJsonWithTimeout(requestData.url, requestData.options, timeout);
  } catch (err) {
    if (err.name !== 'AbortError') {
      const count = (providerFailures.get(providerId) || 0) + 1;
      providerFailures.set(providerId, count);
      if (count > 5) triggerGlobalCooling();
    }
    throw err;
  }
}