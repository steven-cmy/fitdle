/**
 * Sign-in inside a Discord Activity, the page side: the token store, the
 * requests with and without it, the sign-in steps against a fake Discord and a
 * fake service, and the places where the website must stay as it was.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  activityReady, clearActivityToken, readActivityToken, startActivityPing, storeActivityToken,
} from '../js/activity.js';
import {
  openSignInPage, prepareSignIn, SignInError, waitForSignIn,
} from '../js/activity-login.js';
import { RoomSurface } from '../js/rooms.js';
import { MESSAGES } from '../js/i18n.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const SEARCH = '?frame_id=f1&instance_id=inst-1&launch_id=launch-1&channel_id=ch-1';

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
    map,
  };
}

test('the token is kept for this launch only, in sessionStorage', () => {
  const storage = fakeStorage();
  assert.equal(readActivityToken({ storage, search: SEARCH }), '');
  storeActivityToken('t'.repeat(43), { storage, search: SEARCH });
  assert.equal(readActivityToken({ storage, search: SEARCH }), 't'.repeat(43), 'a reload keeps it');
  // Another launch of the Activity, or another instance, must sign in again.
  assert.equal(readActivityToken({ storage, search: SEARCH.replace('launch-1', 'launch-2') }), '');
  assert.equal(readActivityToken({ storage, search: SEARCH.replace('inst-1', 'inst-2') }), '');
  assert.equal(readActivityToken({ storage, search: '' }), '', 'no Activity address, no token');
  clearActivityToken({ storage });
  assert.equal(readActivityToken({ storage, search: SEARCH }), '');
  assert.equal(storage.map.size, 0);
  // Broken storage or a damaged value never throws.
  storage.setItem('fitdle:v1:activity-session', '{bad');
  assert.equal(readActivityToken({ storage, search: SEARCH }), '');
  assert.equal(readActivityToken({ storage: { getItem() { throw new Error('denied'); } }, search: SEARCH }), '');
  assert.doesNotThrow(() => storeActivityToken('x', { storage: { setItem() { throw new Error('full'); } }, search: SEARCH }));
});

test('the token never touches localStorage or a cookie', () => {
  const code = (file) => read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  for (const file of ['js/activity.js', 'js/activity-login.js', 'js/api.js']) {
    assert.doesNotMatch(code(file), /localStorage|document\.cookie/, file);
  }
});

test('requests carry the token only when one is set; the poll uses its own secret', async () => {
  const requests = [];
  const savedFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), method: init.method, headers: init.headers });
    return Response.json({ ok: true, status: 'pending' });
  };
  try {
    const { api } = await import('../js/api.js');
    await api.me();
    assert.equal(requests.at(-1).headers.Authorization, undefined, 'the website sends no bearer header');
    assert.equal(api.hasToken(), false);
    api.setToken('a'.repeat(43));
    await api.me();
    assert.equal(requests.at(-1).headers.Authorization, `Bearer ${'a'.repeat(43)}`);
    await api.activityPoll('link1', 'secret-secret');
    assert.equal(requests.at(-1).headers.Authorization, 'Bearer secret-secret');
    await api.activityLink('code', 'inst-1');
    assert.equal(requests.at(-1).headers.Authorization, undefined, 'the request is made before any token exists');
    await api.activityPing();
    assert.equal(requests.at(-1).url, '/api/v1/activity/ping');
    await api.logout();
    assert.equal(requests.at(-1).method, 'DELETE');
    assert.equal(requests.at(-1).url, '/api/v1/activity/session');
    assert.equal(api.hasToken(), false, 'logging out forgets the token');
    await api.logout();
    assert.equal(requests.at(-1).url, '/api/v1/auth/logout', 'without a token it is the cookie logout');
  } finally {
    globalThis.fetch = savedFetch;
  }
});

test('a refused poll or a stale token does not look like a lost session', async () => {
  const savedFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ error: 'unauthorized' }, { status: 401 });
  try {
    const { api } = await import('../js/api.js');
    let lost = 0;
    api.onUnauthorized = () => { lost += 1; };
    api.setToken('a'.repeat(43));
    await assert.rejects(api.activityPoll('link1', 'another-secret'));
    assert.equal(lost, 0);
    await assert.rejects(api.me());
    assert.equal(lost, 1, 'the token of this page was refused');
    api.setToken('');
    api.onUnauthorized = null;
  } finally {
    globalThis.fetch = savedFetch;
  }
});

test('step 1: Discord authorizes, the service registers the request', async () => {
  const calls = [];
  const sdk = {
    commands: {
      authorize: async (options) => { calls.push(options); return { code: 'discord-code' }; },
    },
  };
  const api = { activityLink: async (code, instance) => ({ linkId: 'l1', pollSecret: 's1', loginUrl: `https://site.test/activity-login?link=l1&c=${code}&i=${instance}` }) };
  const link = await prepareSignIn({ api, sdk, clientId: '111', instanceId: 'inst-1', ready: async () => sdk });
  assert.equal(link.linkId, 'l1');
  assert.deepEqual(calls[0], { client_id: '111', response_type: 'code', state: '', prompt: 'none', scope: ['identify'] });
});

test('step 1 fails in a way the page can explain', async () => {
  const sdk = (authorize) => ({ commands: { authorize } });
  const ok = async () => ({ code: 'c' });
  const link = async () => ({ linkId: 'l', pollSecret: 's', loginUrl: 'u' });
  const kind = (promise) => promise.then(() => 'none', (error) => error.kind);
  // After a reload Discord does not answer the handshake.
  assert.equal(await kind(prepareSignIn({ api: { activityLink: link }, sdk: sdk(ok), clientId: '1', instanceId: 'i', ready: async () => { throw new Error('timeout'); } })), 'reopen');
  assert.equal(await kind(prepareSignIn({ api: { activityLink: link }, sdk: null, clientId: '1', instanceId: 'i' })), 'reopen');
  assert.equal(await kind(prepareSignIn({ api: { activityLink: link }, sdk: sdk(ok), clientId: '', instanceId: 'i', ready: async () => {} })), 'reopen');
  assert.equal(await kind(prepareSignIn({ api: { activityLink: link }, sdk: sdk(ok), clientId: '1', instanceId: '', ready: async () => {} })), 'reopen');
  // The player declined, or Discord failed.
  assert.equal(await kind(prepareSignIn({ api: { activityLink: link }, sdk: sdk(async () => { throw new Error('declined'); }), clientId: '1', instanceId: 'i', ready: async () => {} })), 'denied');
  assert.equal(await kind(prepareSignIn({ api: { activityLink: link }, sdk: sdk(async () => ({})), clientId: '1', instanceId: 'i', ready: async () => {} })), 'denied');
  // The service said no.
  const refuse = (status) => ({ activityLink: async () => { throw Object.assign(new Error('x'), { status }); } });
  assert.equal(await kind(prepareSignIn({ api: refuse(429), sdk: sdk(ok), clientId: '1', instanceId: 'i', ready: async () => {} })), 'rate-limited');
  assert.equal(await kind(prepareSignIn({ api: refuse(401), sdk: sdk(ok), clientId: '1', instanceId: 'i', ready: async () => {} })), 'denied');
  assert.equal(await kind(prepareSignIn({ api: refuse(502), sdk: sdk(ok), clientId: '1', instanceId: 'i', ready: async () => {} })), 'unavailable');
});

test('the handshake wait gives up instead of hanging after a reload', async () => {
  const never = { ready: () => new Promise(() => {}) };
  await assert.rejects(activityReady({ sdk: never, timeoutMs: 20 }), /ready-timeout/);
  await assert.rejects(activityReady({ sdk: null }), /no-sdk/);
  assert.equal(await activityReady({ sdk: { ready: async () => {} }, timeoutMs: 1000 }).then(() => 'ready'), 'ready');
});

test('step 2 hands the address to Discord and does not wait for the answer', () => {
  let opened = '';
  const result = openSignInPage({ sdk: { commands: { openExternalLink: (options) => { opened = options.url; return new Promise(() => {}); } } }, loginUrl: 'https://site.test/activity-login?link=l1' });
  assert.equal(opened, 'https://site.test/activity-login?link=l1');
  assert.ok(result instanceof Promise);
});

test('step 3 polls until the browser finished, and comes back at once on return', async () => {
  const link = { linkId: 'l1', pollSecret: 's1' };
  const answers = [{ status: 'pending' }, new Error('offline'), { status: 'pending' }, { status: 'done', token: 'tok' }];
  const polled = [];
  const sleeps = [];
  const api = {
    activityPoll: async (id, secret) => {
      polled.push([id, secret]);
      const next = answers.shift();
      if (next instanceof Error) throw next;
      return next;
    },
  };
  const token = await waitForSignIn({ api, link, sleep: async (ms) => { sleeps.push(ms); }, pollMs: 2000 });
  assert.equal(token, 'tok');
  assert.equal(polled.length, 4);
  assert.deepEqual(polled[0], ['l1', 's1']);
  assert.deepEqual(sleeps, [2000, 2000, 2000]);
});

test('step 3 ends with expired, cancelled or a timeout', async () => {
  const link = { linkId: 'l1', pollSecret: 's1' };
  const gone = { activityPoll: async () => { throw Object.assign(new Error('x'), { status: 404 }); } };
  await assert.rejects(waitForSignIn({ api: gone, link, sleep: async () => {} }), (error) => error.kind === 'expired');
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(waitForSignIn({ api: { activityPoll: async () => ({ status: 'pending' }) }, link, signal: controller.signal, sleep: async () => {} }), (error) => error.kind === 'cancelled');
  let at = 0;
  await assert.rejects(waitForSignIn({
    api: { activityPoll: async () => ({ status: 'pending' }) },
    link,
    timeoutMs: 1000,
    now: () => at,
    sleep: async () => { at += 400; },
  }), (error) => error.kind === 'expired');
  assert.ok(new SignInError('x') instanceof Error);
});

test('the Activity pings once a minute and when it comes back to the front', () => {
  const listeners = new Map();
  const doc = {
    visibilityState: 'hidden',
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: (name) => listeners.delete(name),
  };
  let pings = 0;
  const stop = startActivityPing(() => { pings += 1; }, { intervalMs: 20, doc });
  doc.visibilityState = 'visible';
  listeners.get('visibilitychange')();
  assert.equal(pings, 1);
  doc.visibilityState = 'hidden';
  listeners.get('visibilitychange')();
  assert.equal(pings, 1, 'hidden pages do not ping');
  stop();
  assert.equal(listeners.size, 0);
});

test('the channel room button exists only where the Activity is signed in', () => {
  const t = (key) => key;
  const plain = new RoomSurface({ t }).lobbySkeleton();
  assert.equal(plain.includes('data-room-channel'), false);
  assert.equal(plain.includes('activity.channelRoom'), false);
  const signedIn = new RoomSurface({ t, channelRoom: true }).lobbySkeleton();
  assert.equal(signedIn.includes('data-room-channel'), true);
  // The ordinary ways in stay.
  assert.match(signedIn, /data-room-form="create"/);
  assert.match(signedIn, /data-room-form="join"/);
});

test('the socket sends the token first, only when the page has one', () => {
  const sockets = [];
  const savedWebSocket = globalThis.WebSocket;
  globalThis.WebSocket = class {
    constructor(url) { this.url = url; this.sent = []; this.listeners = {}; sockets.push(this); }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    send(data) { this.sent.push(data); }
    close() {}
  };
  try {
    for (const token of ['', 'tok-123']) {
      const surface = new RoomSurface({ t: (key) => key, api: { wsUrl: (p) => `ws://x${p}`, activityToken: () => token } });
      surface.code = 'AB12CD';
      surface.playerId = 'p1';
      surface.update = () => {};
      surface.startHeartbeat = () => {};
      surface.connect();
      sockets.at(-1).listeners.open();
      assert.deepEqual(sockets.at(-1).sent, token ? [JSON.stringify({ t: 'auth', token })] : []);
      assert.equal(sockets.at(-1).url.includes('tok-123'), false, 'never in the address');
    }
  } finally {
    globalThis.WebSocket = savedWebSocket;
  }
});

test('the website stays as it was: the Activity code is only reached from an Activity', () => {
  const main = read('js/main.js');
  // One dynamic import, behind the Activity button.
  assert.equal((main.match(/import\('\.\/activity-login\.js'\)/g) || []).length, 1);
  assert.doesNotMatch(main, /from '\.\/activity-login\.js'/);
  assert.match(main, /if \(ACTIVITY\) restoreActivitySession\(\)/);
  assert.match(main, /const href = ACTIVITY \? '#' : esc\(api\.loginUrl\(\)\)/);
  assert.match(main, /channelRoom: ACTIVITY && api\.hasToken\(\)/);
  // The sign-in button of an Activity needs the service to have switched it on.
  assert.match(main, /if \(ACTIVITY\) return Boolean\(state\.meta\?\.features\?\.activityLogin\)/);
});

test('the sign-in texts exist in every language with the same keys', () => {
  const keys = Object.keys(MESSAGES.en).filter((key) => key.startsWith('activity.') || /^room\.error\.(not-in-instance|discord-unavailable)$/.test(key));
  assert.equal(keys.length, 15);
  for (const [locale, messages] of Object.entries(MESSAGES)) {
    for (const key of keys) assert.ok(String(messages[key] || '').trim(), `${locale} ${key}`);
  }
});

test('the browser page of the sign-in is built, escapes nothing it cannot and names no site', async () => {
  const { renderActivityLoginPage } = await import('../scripts/activity-login-page.mjs');
  const html = renderActivityLoginPage();
  assert.match(html, /\/api\/v1\/activity\/link\//);
  assert.match(html, /\/api\/v1\/auth\/eve\/start\?link=/);
  // The page confirms with its own request first; no link leads straight to EVE.
  assert.match(html, /fetch\('\/api\/v1\/auth\/eve\/confirm', \{\s*method: 'POST'/);
  assert.doesNotMatch(html, /\.href = '\/api/);
  for (const text of ['The sign-in was not finished', '登录未完成']) assert.ok(html.includes(text), text);
  // The Discord name is put in as text, never as markup.
  assert.match(html, /message\.textContent = text\.ask\.replace/);
  assert.doesNotMatch(html, /innerHTML/);
  assert.doesNotMatch(html, /https?:\/\/(?!www\.w3)/, 'no address in the page');
});
