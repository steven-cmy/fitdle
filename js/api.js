import { RUN_PROTOCOL_HEADER, RUN_PROTOCOL_VERSION } from './run-sync.js';

let API_BASE = (() => {
  try {
    const value = globalThis.__FITDLE_API_BASE__;
    return value ? String(value).replace(/\/$/, '') : '';
  } catch {
    return '';
  }
})();

function url(path) {
  return `${API_BASE}${path}`;
}

/**
 * The token of a Discord Activity. The Activity has no cookie, so every request
 * carries it as a bearer token; the website never sets it.
 */
let ACTIVITY_TOKEN = '';

async function request(path, { method = 'GET', body = null, timeoutMs = 20000, token = ACTIVITY_TOKEN } = {}) {
  const headers = body == null ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  // Online runs are only exchanged between a page and a service of the same protocol.
  if (path.startsWith('/api/v1/online/')) headers[RUN_PROTOCOL_HEADER] = String(RUN_PROTOCOL_VERSION);
  const response = await fetch(url(path), {
    method,
    credentials: 'include',
    headers,
    body: body == null ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  // The session ended while the page was open: let the page offer a new sign-in.
  // A refused poll secret or token of a request in flight is not a lost session.
  if (response.status === 401 && token === ACTIVITY_TOKEN) api.onUnauthorized?.();
  if (!response.ok) {
    const error = new Error(payload?.error || `http-${response.status}`);
    error.status = response.status;
    error.code = payload?.error || '';
    error.payload = payload;
    throw error;
  }
  return payload;
}

export const api = {
  base: API_BASE,
  setBase(value) {
    API_BASE = String(value || '').replace(/\/$/, '');
    api.base = API_BASE;
  },
  onUnauthorized: null,
  /** An Activity signs in with a token instead of a cookie; an empty value forgets it. */
  setToken(value) {
    ACTIVITY_TOKEN = String(value || '');
  },
  hasToken: () => Boolean(ACTIVITY_TOKEN),
  activityToken: () => ACTIVITY_TOKEN,
  me: () => request('/api/v1/auth/me', { timeoutMs: 4000 }),
  /** For a refusal that may or may not mean the session ended (a room socket). */
  async checkSession() {
    try {
      const me = await api.me();
      if (me && !me.loggedIn) api.onUnauthorized?.();
    } catch {
      // Unreachable service: nothing is known about the session.
    }
  },
  stats: () => request('/api/v1/stats/me', { timeoutMs: 4000 }),
  meta: () => request('/api/v1/meta', { timeoutMs: 4000 }),
  loginUrl(returnTo = location.pathname + location.search + location.hash) {
    return url(`/api/v1/auth/eve/start?return=${encodeURIComponent(returnTo)}`);
  },
  async logout() {
    // An Activity ends its own session; the cookie logout would leave the token alive.
    if (ACTIVITY_TOKEN) {
      try {
        await request('/api/v1/activity/session', { method: 'DELETE', timeoutMs: 4000 });
      } finally {
        ACTIVITY_TOKEN = '';
      }
      return { ok: true };
    }
    return request('/api/v1/auth/logout', { method: 'POST' });
  },
  activityLink: (code, instanceId) => request('/api/v1/activity/link', { method: 'POST', body: { code, instanceId }, token: '' }),
  activityPoll: (linkId, pollSecret) => request(`/api/v1/activity/link/${encodeURIComponent(linkId)}`, { token: pollSecret, timeoutMs: 8000 }),
  activityPing: () => request('/api/v1/activity/ping', { method: 'POST', body: {}, timeoutMs: 8000 }),
  activityRoom: () => request('/api/v1/activity/room', { method: 'POST', body: {}, timeoutMs: 30000 }),
  daily: () => request('/api/v1/online/daily', { timeoutMs: 60000 }),
  start: (gameplay, allowEmpty = true) => request('/api/v1/online/start', { method: 'POST', body: { gameplay, allowEmpty }, timeoutMs: 60000 }),
  guess: (runId, shipId, elapsedMs = 0) => request(`/api/v1/online/runs/${encodeURIComponent(runId)}/guess`, { method: 'POST', body: { shipId, elapsedMs }, timeoutMs: 10000 }),
  begin: (runId, elapsedMs = 0) => request(`/api/v1/online/runs/${encodeURIComponent(runId)}/begin`, { method: 'POST', body: { elapsedMs }, timeoutMs: 10000 }),
  abandon: (runId) => request(`/api/v1/online/runs/${encodeURIComponent(runId)}/abandon`, { method: 'POST', body: {}, timeoutMs: 10000 }),
  finish: (runId, payload) => request(`/api/v1/online/runs/${encodeURIComponent(runId)}/finish`, { method: 'POST', body: payload }),
  run: (runId) => request(`/api/v1/online/runs/${encodeURIComponent(runId)}`),
  createRoom: (body) => request('/api/v1/rooms', { method: 'POST', body }),
  joinRoom: (code, body) => request(`/api/v1/rooms/${encodeURIComponent(code)}/join`, { method: 'POST', body }),
  room: (code) => request(`/api/v1/rooms/${encodeURIComponent(code)}`),
  wsUrl: (path) => {
    if (API_BASE) {
      const base = new URL(API_BASE, location.href);
      base.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${base.origin}${path}`;
    }
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${location.host}${path}`;
  },
};
