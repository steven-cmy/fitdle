import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Writable } from 'node:stream';
import WebSocket from 'ws';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const dbFile = path.join(ROOT, '.cache', `activity-login-${process.pid}.sqlite`);

// A stand-in for EVE SSO: metadata, JWKS and a token endpoint that signs with RS256.
const { publicKey, privateKey } = await generateKeyPair('RS256');
const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
let eveCharacter = { name: 'Alpha Pilot', id: 9001, owner: 'owner-a' };
const eve = http.createServer(async (request, response) => {
  const origin = `http://127.0.0.1:${eve.address().port}`;
  if (request.url === '/meta') {
    response.end(JSON.stringify({
      authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, jwks_uri: `${origin}/jwks`,
    }));
  } else if (request.url === '/jwks') {
    response.end(JSON.stringify({ keys: [jwk] }));
  } else if (request.url === '/token') {
    const token = await new SignJWT({ name: eveCharacter.name, sub: `CHARACTER:EVE:${eveCharacter.id}`, owner: eveCharacter.owner })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer('login.eveonline.com')
      .setAudience(['EVE Online', 'eve-client'])
      .setExpirationTime('5m')
      .sign(privateKey);
    response.end(JSON.stringify({ access_token: token }));
  } else {
    response.statusCode = 404;
    response.end();
  }
});
await new Promise((resolve) => eve.listen(0, '127.0.0.1', resolve));

Object.assign(process.env, {
  DATABASE_PATH: dbFile,
  SESSION_SECRET: 'test-secret',
  PUBLIC_ORIGIN: 'http://127.0.0.1:8790',
  NODE_ENV: 'test',
  TARGET_SHELF_SIZE: '0',
  TARGET_REFILL_INTERVAL_MS: '0',
  ZKILL_MIN_INTERVAL_MS: '0',
  ROOM_MAX_PLAYERS: '3',
  ROOM_RECONNECT_GRACE_MS: '5000',
  ACTIVITY_LOGIN: '1',
  DISCORD_CLIENT_ID: '111',
  DISCORD_CLIENT_SECRET: 'discord-secret-value',
  DISCORD_BOT_TOKEN: 'bot-token-value',
  EVE_CLIENT_ID: 'eve-client',
  EVE_CLIENT_SECRET: 'eve-secret',
  EVE_SSO_METADATA_URL: `http://127.0.0.1:${eve.address().port}/meta`,
});

// Stand-in for Discord: authorization codes name users, instances list who is in them.
const discordUsers = {
  'code-a': { id: '9000000000000001', username: 'alice', global_name: 'Alice' },
  'code-b': { id: '9000000000000002', username: 'bob' },
  'code-c': { id: '9000000000000003', username: 'carol' },
  'code-d': { id: '9000000000000004', username: 'dave' },
};
const instances = {
  inst1: { channel: '777000000000001', users: ['9000000000000001', '9000000000000002', '9000000000000004'] },
  inst2: { channel: '777000000000002', users: ['9000000000000003'] },
};
let discordDown = false;
let instanceRequests = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  if (url === 'https://discord.com/api/v10/oauth2/token') {
    const body = new URLSearchParams(String(init.body));
    assert.equal(body.get('client_secret'), 'discord-secret-value');
    assert.equal(body.has('redirect_uri'), false);
    const user = discordUsers[body.get('code')];
    return user ? Response.json({ access_token: `at-${user.id}` }) : Response.json({ error: 'invalid_grant' }, { status: 400 });
  }
  if (url === 'https://discord.com/api/v10/users/@me') {
    const id = String(init.headers.Authorization).replace('Bearer at-', '');
    return Response.json(Object.values(discordUsers).find((user) => user.id === id));
  }
  const instance = /activity-instances\/(\w+)$/.exec(url);
  if (instance) {
    instanceRequests += 1;
    assert.equal(init.headers.Authorization, 'Bot bot-token-value');
    if (discordDown) return new Response('down', { status: 500 });
    const entry = instances[instance[1]];
    return entry
      ? Response.json({ instance_id: instance[1], location: { kind: 'gc', channel_id: entry.channel, guild_id: '1' }, users: entry.users })
      : Response.json({ message: 'unknown' }, { status: 404 });
  }
  return realFetch(input, init);
};

const lines = [];
const logStream = new Writable({ write(chunk, enc, done) { lines.push(String(chunk)); done(); } });
const { buildApp } = await import('../src/index.mjs');
const { CHANNEL_ROOMS, ROOMS, flushRooms, restoreRooms } = await import('../src/rooms.mjs');
const { createLink, pollLink, resetActivity, MAX_LINKS, MAX_SESSIONS } = await import('../src/activity-login.mjs');
const { PROTOCOL_VERSION } = await import('../../js/mp/protocol.js');
const { db } = await import('../src/db.mjs');
const { resetLimits } = await import('../src/limits.mjs');
const app = await buildApp({ logStream });
await app.listen({ port: 0, host: '127.0.0.1' });
const base = `http://127.0.0.1:${app.server.address().port}`;
const wsBase = base.replace('http', 'ws');

test.after(async () => {
  await app.close();
  eve.close();
  globalThis.fetch = realFetch;
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.rmSync(`${dbFile}${suffix}`, { force: true }); } catch { /* still open */ }
  }
});

const bearer = (token) => ({ authorization: `Bearer ${token}` });
const call = (method, url, { token, body } = {}) => realFetch(base + url, {
  method,
  headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? bearer(token) : {}) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The whole sign-in: Discord code -> request -> EVE in "another browser" -> token. */
async function login(code, instanceId, character) {
  resetLimits();
  eveCharacter = character;
  const link = await call('POST', '/api/v1/activity/link', { body: { code, instanceId } }).then((r) => r.json());
  assert.ok(link.linkId, JSON.stringify(link));
  const start = await realFetch(`${base}/api/v1/auth/eve/start?link=${link.linkId}`, { redirect: 'manual' });
  assert.equal(start.status, 302);
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const stateCookie = start.headers.getSetCookie()[0].split(';')[0];
  const callback = await realFetch(`${base}/api/v1/auth/eve/callback?code=eve-code&state=${state}`, {
    redirect: 'manual', headers: { cookie: stateCookie },
  });
  assert.equal(callback.headers.get('location'), 'http://127.0.0.1:8790/activity-login?done=1');
  assert.ok(!callback.headers.getSetCookie().some((cookie) => cookie.startsWith('fitdle_session=')), 'the browser gets no session');
  await wait(1050); // the poll of one request is limited to once a second
  const done = await call('GET', `/api/v1/activity/link/${link.linkId}`, { token: link.pollSecret }).then((r) => r.json());
  assert.equal(done.status, 'done');
  return { token: done.token, link };
}

const ALPHA = { name: 'Alpha Pilot', id: 9001, owner: 'owner-a' };
const BRAVO = { name: 'Bravo Pilot', id: 9002, owner: 'owner-b' };
const CHARLIE = { name: 'Charlie Pilot', id: 9003, owner: 'owner-c' };
const DELTA = { name: 'Delta Pilot', id: 9004, owner: 'owner-d' };
const me = (token) => call('GET', '/api/v1/auth/me', { token }).then((r) => r.json());

function resetRooms() {
  for (const room of [...ROOMS.values()]) ROOMS.delete(room.code);
  CHANNEL_ROOMS.clear();
}

test('the meta says the Activity sign-in is on', async () => {
  const meta = await realFetch(`${base}/api/v1/meta`).then((r) => r.json());
  assert.equal(meta.features.activityLogin, true);
});

test('full sign-in: request, confirmation data, EVE in another browser, one token', async () => {
  eveCharacter = ALPHA;
  const link = await call('POST', '/api/v1/activity/link', { body: { code: 'code-a', instanceId: 'inst1' } }).then((r) => r.json());
  assert.equal(link.loginUrl, `http://127.0.0.1:8790/activity-login?link=${link.linkId}`);
  assert.deepEqual(await call('GET', `/api/v1/activity/link/${link.linkId}/info`).then((r) => r.json()), { discordName: 'Alice', status: 'pending' });
  assert.equal((await call('GET', '/api/v1/activity/link/nope/info')).status, 404);
  // The poll needs the secret.
  assert.equal((await call('GET', `/api/v1/activity/link/${link.linkId}`, { token: 'x'.repeat(40) })).status, 404);
  await wait(1050);
  assert.equal((await call('GET', `/api/v1/activity/link/${link.linkId}`)).status, 404);
  await wait(1050);
  assert.deepEqual(await call('GET', `/api/v1/activity/link/${link.linkId}`, { token: link.pollSecret }).then((r) => r.json()), { status: 'pending' });

  const start = await realFetch(`${base}/api/v1/auth/eve/start?link=${link.linkId}`, { redirect: 'manual' });
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const stateCookie = start.headers.getSetCookie()[0].split(';')[0];
  const callback = await realFetch(`${base}/api/v1/auth/eve/callback?code=eve-code&state=${state}`, { redirect: 'manual', headers: { cookie: stateCookie } });
  assert.equal(callback.headers.get('location'), 'http://127.0.0.1:8790/activity-login?done=1');
  assert.ok(!callback.headers.getSetCookie().some((cookie) => cookie.startsWith('fitdle_session=')));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 0, 'nothing in the session table');

  await wait(1050);
  const done = await call('GET', `/api/v1/activity/link/${link.linkId}`, { token: link.pollSecret }).then((r) => r.json());
  assert.equal(done.status, 'done');
  assert.match(done.token, /^[\w-]{43}$/);
  await wait(1050);
  assert.equal((await call('GET', `/api/v1/activity/link/${link.linkId}`, { token: link.pollSecret })).status, 404, 'handed out once');

  const account = await me(done.token);
  assert.equal(account.loggedIn, true);
  assert.equal(account.name, 'Alpha Pilot');
  assert.equal(account.characterId, 9001);
  // The same account as on the website: one row, no extra storage.
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users WHERE name_key = ?').get('alpha pilot').n, 1);
});

test('a request is completed once; a finished or made-up link gives an ordinary sign-in', async () => {
  eveCharacter = ALPHA;
  const link = await call('POST', '/api/v1/activity/link', { body: { code: 'code-a', instanceId: 'inst1' } }).then((r) => r.json());
  const first = await realFetch(`${base}/api/v1/auth/eve/start?link=${link.linkId}`, { redirect: 'manual' });
  const second = await realFetch(`${base}/api/v1/auth/eve/start?link=${link.linkId}`, { redirect: 'manual' });
  const finish = async (response) => {
    const state = new URL(response.headers.get('location')).searchParams.get('state');
    return realFetch(`${base}/api/v1/auth/eve/callback?code=c&state=${state}`, {
      redirect: 'manual', headers: { cookie: response.headers.getSetCookie()[0].split(';')[0] },
    });
  };
  assert.match((await finish(first)).headers.get('location'), /activity-login\?done=1/);
  assert.match((await finish(second)).headers.get('location'), /activity-login\?expired=1/);
  const plain = await realFetch(`${base}/api/v1/auth/eve/start?link=${link.linkId}`, { redirect: 'manual' });
  const plainEnd = await finish(plain);
  assert.ok(plainEnd.headers.getSetCookie().some((cookie) => cookie.startsWith('fitdle_session=')));
  assert.ok(!plainEnd.headers.get('location').includes('activity-login'));
});

test('creating requests is rate limited per address and per Discord user', async () => {
  resetLimits();
  const statuses = [];
  for (let index = 0; index < 11; index += 1) {
    statuses.push((await call('POST', '/api/v1/activity/link', { body: { code: 'code-c', instanceId: 'inst2' } })).status);
  }
  // The sixth request of one Discord user within a minute is refused, then the address limit.
  assert.deepEqual(statuses.slice(0, 6), [200, 200, 200, 200, 200, 200]);
  assert.equal(statuses[6], 429);
  assert.equal(statuses[10], 429);
  const limited = await call('POST', '/api/v1/activity/link', { body: { code: 'code-c', instanceId: 'inst2' } });
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  resetLimits();
});

test('bad requests: no code, bad instance, wrong code', async () => {
  resetLimits();
  assert.equal((await call('POST', '/api/v1/activity/link', { body: { instanceId: 'inst1' } })).status, 400);
  assert.equal((await call('POST', '/api/v1/activity/link', { body: { code: 'code-a', instanceId: '../x' } })).status, 400);
  assert.equal((await call('POST', '/api/v1/activity/link', { body: { code: 'nope', instanceId: 'inst1' } })).status, 401);
});

test('the token works like a session; a newer sign-in replaces it; logout ends it', async () => {
  const first = await login('code-b', 'inst1', BRAVO);
  assert.equal((await call('POST', '/api/v1/activity/ping', { token: first.token, body: {} })).status, 200);
  assert.equal((await call('POST', '/api/v1/activity/ping', { token: 'y'.repeat(43), body: {} })).status, 401);
  const second = await login('code-b', 'inst1', BRAVO);
  assert.equal((await me(first.token)).loggedIn, false, 'the newer sign-in took over');
  assert.equal((await me(second.token)).loggedIn, true);
  assert.equal((await call('DELETE', '/api/v1/activity/session', { token: second.token })).status, 200);
  assert.equal((await me(second.token)).loggedIn, false);
  assert.equal((await call('DELETE', '/api/v1/activity/session', { token: second.token })).status, 401);
  // Cookie logout leaves tokens alone.
  const third = await login('code-b', 'inst1', BRAVO);
  await call('POST', '/api/v1/auth/logout', { body: {} });
  assert.equal((await me(third.token)).loggedIn, true);
});

test('three idle minutes end a session; requests and pings keep it', async () => {
  const { token } = await login('code-b', 'inst1', BRAVO);
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 2.5 * 60 * 1000;
    assert.equal((await call('POST', '/api/v1/activity/ping', { token, body: {} })).status, 200);
    Date.now = () => realNow() + 5 * 60 * 1000;
    assert.equal((await me(token)).loggedIn, true);
    Date.now = () => realNow() + 9 * 60 * 1000;
    assert.equal((await me(token)).loggedIn, false);
  } finally {
    Date.now = realNow;
  }
});

test('a session ends after twelve hours however active', async () => {
  const { token } = await login('code-b', 'inst1', BRAVO);
  const realNow = Date.now;
  try {
    // Always active: a request every 2.5 minutes for just under twelve hours.
    const step = 150 * 1000;
    for (let at = step; at < 12 * 60 * 60 * 1000 - 100 * 1000; at += step) {
      Date.now = () => realNow() + at;
      assert.equal((await me(token)).loggedIn, true, `after ${at / 60000} minutes`);
    }
    Date.now = () => realNow() + 12 * 60 * 60 * 1000 - 30 * 1000;
    assert.equal((await me(token)).loggedIn, true);
    Date.now = () => realNow() + 12 * 60 * 60 * 1000 + 1000;
    assert.equal((await me(token)).loggedIn, false);
  } finally {
    Date.now = realNow;
  }
});

test('the number of open requests and sessions is bounded', () => {
  resetActivity();
  const first = createLink({ discordKey: 'k-0', discordName: 'x', instanceId: 'i' });
  for (let index = 1; index < MAX_LINKS + 50; index += 1) createLink({ discordKey: `k-${index}`, discordName: 'x', instanceId: 'i' });
  assert.equal(pollLink(first.linkId, first.pollSecret), null, 'the oldest request made room');
  const last = createLink({ discordKey: 'k-last', discordName: 'x', instanceId: 'i' });
  assert.deepEqual(pollLink(last.linkId, last.pollSecret), { status: 'pending' });
  assert.ok(MAX_SESSIONS >= 1000);
  resetActivity();
});

test('rooms: the token creates a room; the socket takes the token as first message', async () => {
  const alpha = await login('code-a', 'inst1', ALPHA);
  const created = await call('POST', '/api/v1/rooms', { token: alpha.token, body: {} }).then((r) => r.json());
  assert.ok(created.code, JSON.stringify(created));
  const url = `${wsBase}${created.wsPath}&v=${PROTOCOL_VERSION}`;
  const socket = new WebSocket(url);
  const welcome = await new Promise((resolve, reject) => {
    socket.on('open', () => socket.send(JSON.stringify({ t: 'auth', token: alpha.token })));
    socket.on('message', (raw) => { const message = JSON.parse(String(raw)); if (message.t === 'welcome') resolve(message); });
    socket.on('close', (code, reason) => reject(new Error(`closed ${code} ${reason}`)));
  });
  assert.equal(welcome.selfId, created.playerId);

  // A wrong token, a message that is no sign-in and silence are all refused;
  // none of them knocks the seated player off.
  const wrong = new WebSocket(url);
  const wrongClose = await new Promise((resolve) => {
    wrong.on('open', () => wrong.send(JSON.stringify({ t: 'auth', token: 'z'.repeat(43) })));
    wrong.on('close', (code, reason) => resolve({ code, reason: String(reason) }));
  });
  assert.deepEqual(wrongClose, { code: 1008, reason: 'unauthorized' });
  const noise = new WebSocket(url);
  const noiseClose = await new Promise((resolve) => {
    noise.on('open', () => noise.send('not json'));
    noise.on('close', (code, reason) => resolve({ code, reason: String(reason) }));
  });
  assert.deepEqual(noiseClose, { code: 1008, reason: 'unauthorized' });
  const silent = new WebSocket(url);
  const startedAt = Date.now();
  const silentClose = await new Promise((resolve) => silent.on('close', (code, reason) => resolve({ code, reason: String(reason) })));
  assert.deepEqual(silentClose, { code: 1008, reason: 'unauthorized' });
  assert.ok(Date.now() - startedAt >= 4500, 'it waits for a first message');
  assert.equal(socket.readyState, WebSocket.OPEN, 'the seated player stays connected');

  // An open socket keeps the session alive.
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 2.5 * 60 * 1000;
    socket.send(JSON.stringify({ t: 'ping' }));
    await wait(150);
    Date.now = () => realNow() + 5 * 60 * 1000;
    assert.equal((await me(alpha.token)).loggedIn, true);
  } finally {
    Date.now = realNow;
  }
  socket.close();
});

test('channel room: one room per Discord channel, owner first, only people in the instance', async () => {
  resetRooms();
  const alpha = await login('code-a', 'inst1', ALPHA);
  const bravo = await login('code-b', 'inst1', BRAVO);
  const charlie = await login('code-c', 'inst2', CHARLIE);
  const delta = await login('code-d', 'inst1', DELTA);
  const press = (token) => call('POST', '/api/v1/activity/room', { token, body: {} });

  // No token finds nothing; a bad token is not signed in.
  assert.equal((await call('POST', '/api/v1/activity/room', { body: {} })).status, 404);
  assert.equal((await press('q'.repeat(43))).status, 401);

  const first = await press(alpha.token).then((r) => r.json());
  assert.ok(first.code);
  assert.equal(first.room.ownerId, first.playerId, 'the first to press owns the room');
  const second = await press(bravo.token).then((r) => r.json());
  assert.equal(second.code, first.code, 'the same channel, the same room');
  assert.equal(second.room.players.length, 2);
  assert.equal(second.room.ownerId, first.playerId);
  const again = await press(alpha.token).then((r) => r.json());
  assert.equal(again.code, first.code);
  assert.equal(again.playerId, first.playerId, 'pressing again returns the own seat');
  assert.equal(again.room.players.length, 2);
  assert.equal(JSON.stringify(again).includes('channelKey'), false, 'the channel never reaches a page');

  assert.notEqual((await press(charlie.token).then((r) => r.json())).code, first.code, 'another channel, another room');

  // The room is a normal one: its code works.
  const join = await call('POST', `/api/v1/rooms/${first.code}/join`, { token: bravo.token, body: {} }).then((r) => r.json());
  assert.equal(join.playerId, second.playerId);
  const third = await press(delta.token).then((r) => r.json());
  assert.equal(third.code, first.code);
  assert.equal(third.room.players.length, 3);

  // A room made with the normal button is no channel room.
  const manual = await call('POST', '/api/v1/rooms', { token: alpha.token, body: {} }).then((r) => r.json());
  assert.notEqual(manual.code, first.code);
  assert.equal(CHANNEL_ROOMS.size, 2);

  // Only people Discord lists in the instance may enter.
  const outsider = await login('code-d', 'inst2', DELTA);
  assert.deepEqual(await press(outsider.token).then((r) => r.json()), { error: 'not-in-instance' });
  const unknown = await login('code-d', 'nothere', DELTA);
  assert.equal((await press(unknown.token)).status, 403);
});

test('channel room: full rooms, Discord errors and the short cache', async () => {
  resetRooms();
  instances.inst4 = { channel: '777000000000004', users: ['9000000000000001', '9000000000000002', '9000000000000003', '9000000000000004'] };
  const sessions = [];
  for (const [code, character] of [['code-a', ALPHA], ['code-b', BRAVO], ['code-c', CHARLIE], ['code-d', DELTA]]) {
    sessions.push(await login(code, 'inst4', character));
  }
  const press = (token) => call('POST', '/api/v1/activity/room', { token, body: {} });
  const before = instanceRequests;
  for (const { token } of sessions.slice(0, 3)) assert.equal((await press(token)).status, 200);
  assert.equal(instanceRequests - before, 1, 'Discord was asked once for three presses in one instance');
  const full = await press(sessions[3].token);
  assert.equal(full.status, 409);
  assert.deepEqual(await full.json(), { error: 'room-full' });

  discordDown = true;
  instances.inst5 = { channel: '777000000000005', users: ['9000000000000001'] };
  const fresh = await login('code-a', 'inst5', ALPHA);
  const down = await press(fresh.token);
  discordDown = false;
  assert.equal(down.status, 502);
  assert.deepEqual(await down.json(), { error: 'discord-unavailable' });
});

test('channel room: the owner passes on, the last one out removes the room and the channel', async () => {
  resetRooms();
  instances.inst6 = { channel: '777000000000006', users: ['9000000000000001', '9000000000000002'] };
  const alpha = await login('code-a', 'inst6', ALPHA);
  const bravo = await login('code-b', 'inst6', BRAVO);
  const press = (token) => call('POST', '/api/v1/activity/room', { token, body: {} }).then((r) => r.json());
  const a = await press(alpha.token);
  const b = await press(bravo.token);
  const connect = async (joined, token) => {
    const socket = new WebSocket(`${wsBase}${joined.wsPath}&v=${PROTOCOL_VERSION}`);
    await new Promise((resolve, reject) => {
      socket.on('open', () => socket.send(JSON.stringify({ t: 'auth', token })));
      socket.on('message', (raw) => { if (JSON.parse(String(raw)).t === 'welcome') resolve(); });
      socket.on('close', (code) => reject(new Error(`closed ${code}`)));
    });
    return socket;
  };
  const sa = await connect(a, alpha.token);
  const sb = await connect(b, bravo.token);
  sa.send(JSON.stringify({ t: 'leave' }));
  await wait(250);
  assert.equal(ROOMS.get(a.code).ownerId, b.playerId, 'the owner passed to the other player');
  sb.send(JSON.stringify({ t: 'leave' }));
  await wait(250);
  assert.equal(ROOMS.has(a.code), false);
  assert.equal(CHANNEL_ROOMS.size, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM rooms WHERE code = ?').get(a.code).n, 0);
  const next = await press(alpha.token);
  assert.notEqual(next.code, a.code, 'a new room');
  assert.equal(next.room.ownerId, next.playerId, 'and the one who pressed owns it');
});

test('channel room: the channel survives a restart of the service', async () => {
  resetRooms();
  flushRooms();
  db.prepare('DELETE FROM rooms').run();
  instances.inst7 = { channel: '777000000000007', users: ['9000000000000001', '9000000000000002'] };
  const alpha = await login('code-a', 'inst7', ALPHA);
  const press = (token) => call('POST', '/api/v1/activity/room', { token, body: {} }).then((r) => r.json());
  const first = await press(alpha.token);
  flushRooms();
  const stored = db.prepare('SELECT state_json FROM rooms WHERE code = ?').get(first.code).state_json;
  assert.ok(!stored.includes('777000000000007'), 'the channel itself is not stored');
  ROOMS.delete(first.code);
  CHANNEL_ROOMS.clear();
  assert.ok(restoreRooms() >= 1);
  assert.equal(CHANNEL_ROOMS.size, 1);
  const again = await press(alpha.token);
  assert.equal(again.code, first.code);
  assert.equal(again.playerId, first.playerId, 'back in the old seat');
});

test('the log never holds tokens, secrets, request names or Discord ids', async () => {
  const signedIn = await login('code-a', 'inst1', ALPHA);
  await call('POST', '/api/v1/activity/ping', { token: signedIn.token, body: {} });
  await call('POST', '/api/v1/activity/room', { token: signedIn.token, body: {} });
  const text = lines.join('\n');
  assert.ok(text.length > 100, 'there is a log');
  for (const secret of [signedIn.token, signedIn.link.pollSecret, signedIn.link.linkId, 'discord-secret-value', 'bot-token-value',
    '9000000000000001', '777000000000001', 'inst1', 'code-a', 'eve-code']) {
    assert.equal(text.includes(secret), false, `log holds ${secret.slice(0, 6)}`);
  }
});
