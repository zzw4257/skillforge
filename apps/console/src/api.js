const defaultBase = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8082';

function timeoutSignal(timeoutMs = 3500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}

export async function apiRequest(path, { method = 'GET', body, token, baseUrl = defaultBase, idempotencyKey } = {}) {
  const headers = {
    'Content-Type': 'application/json',
  };

  if (token) headers.Authorization = `Bearer ${token}`;
  if (idempotencyKey) headers['x-idempotency-key'] = idempotencyKey;

  const { signal, clear } = timeoutSignal();
  let response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });
  } finally {
    clear();
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || data?.message || `HTTP_${response.status}`);
  }
  return data;
}

export function randomKey(prefix) {
  return `${prefix}-${Math.random().toString(36).slice(2, 12)}`;
}

export async function probeGateway(baseUrl) {
  const started = performance.now();
  const { signal, clear } = timeoutSignal(2200);
  try {
    const response = await fetch(`${baseUrl}/health`, { signal });
    const data = await response.json().catch(() => ({}));
    return {
      ok: response.ok && Boolean(data?.ok),
      latency_ms: Math.round(performance.now() - started),
      service: data?.service || null,
    };
  } catch {
    return { ok: false, latency_ms: null, service: null };
  } finally {
    clear();
  }
}

export async function autoSelectGateway(candidates) {
  for (const candidate of candidates) {
    const result = await probeGateway(candidate);
    if (result.ok) {
      return { baseUrl: candidate, ...result };
    }
  }
  return { baseUrl: candidates[0], ok: false, latency_ms: null, service: null };
}
