import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const dbFile = path.join(ROOT, '.cache', `activity-debug-${process.pid}.sqlite`);
Object.assign(process.env, {
  DATABASE_PATH: dbFile, SESSION_SECRET: 'test-secret', PUBLIC_ORIGIN: 'http://127.0.0.1:8790', NODE_ENV: 'test',
  TARGET_SHELF_SIZE: '0', TARGET_REFILL_INTERVAL_MS: '0', ACTIVITY_DEBUG: '1',
  DISCORD_CLIENT_ID: '111', DISCORD_CLIENT_SECRET: 'dsecret', DISCORD_BOT_TOKEN: 'bottoken',
});
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  if (url.includes('127.0.0.1')) return realFetch(input, init);
  if (url === 'https://discord.com/api/oauth2/token') {
    assert.equal(new URLSearchParams(String(init.body)).get('client_secret'), 'dsecret');
    return Response.json({ access_token: 'at' });
  }
  if (url.endsWith('/users/@me')) return Response.json({ id: '9001', username: 'alice' });
  if (url.endsWith('/activity-instances/inst1')) {
    assert.equal(init.headers.authorization, 'Bot bottoken');
    return Response.json({ application_id: '111', instance_id: 'inst1', location: { kind: 'gc', channel_id: '555', guild_id: '1' }, users: ['9001', '9002'] });
  }
  return Response.json({}, { status: 404 });
};

const { buildApp } = await import('../src/index.mjs');
const app = await buildApp();
await app.listen({ port: 0, host: '127.0.0.1' });
const base = `http://127.0.0.1:${app.server.address().port}`;
const B = '/api/v1/activity-debug';
const post = (url, body, headers = {}) => realFetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }).then((r) => r.json());

test('echo, exchange and instance never return tokens or full ids', async () => {
  const probe = 'fitdle-debug-0123456789abcdef0123';
  const echo = await realFetch(`${base}${B}/echo?probe=${probe}`, { headers: { authorization: `Bearer ${probe}` } }).then((r) => r.json());
  assert.equal(echo.headerMatchesProbe, true);
  const exchange = await post(`${B}/exchange`, { code: 'c' });
  assert.deepEqual(exchange, { userId: '9001', name: 'alice' });
  const instance = await post(`${B}/instance`, { instanceId: 'inst1', channelId: '555', userId: '9001', participantIds: ['9001', '9003'] });
  assert.equal(instance.channelMatchesSdk, true);
  assert.equal(instance.userListed, true);
  assert.equal(instance.participantsListed, 1);
  assert.deepEqual(instance.usersMasked, ['...9001', '...9002']);
  assert.ok(!JSON.stringify(instance).includes('bottoken'));
  assert.equal((await post(`${B}/instance`, { instanceId: 'nope' })).found, false);
});

test('page is served by its own path; home redirects only inside an Activity', async () => {
  assert.match(await realFetch(`${base}/activity-debug`).then((r) => r.text()), /FITDLE/);
  assert.match(await realFetch(`${base}/activity-debug.js`).then((r) => r.text()), /openExternalLink/);
  const inside = await realFetch(`${base}/?frame_id=1&instance_id=2`, { redirect: 'manual' });
  assert.equal(inside.status, 302);
  assert.equal(inside.headers.get('location'), '/activity-debug?frame_id=1&instance_id=2');
  assert.notEqual((await realFetch(`${base}/`, { redirect: 'manual' })).status, 302);
});

test('link: pending, done from the external page, poll needs the secret', async () => {
  const link = await post(`${B}/link`, {});
  assert.ok(link.loginUrl.startsWith(`http://127.0.0.1:8790${B}/ext?link=`));
  const poll = (secret) => realFetch(`${base}${B}/link/${link.linkId}`, { headers: { authorization: `Bearer ${secret}` } });
  assert.equal((await poll('wrong')).status, 404);
  assert.equal((await (await poll(link.pollSecret)).json()).status, 'pending');
  assert.equal((await realFetch(`${base}${B}/ext?link=${link.linkId}&finish=1`)).status, 200);
  const done = await (await poll(link.pollSecret)).json();
  assert.equal(done.status, 'done');
  assert.equal(done.polls, 2);
});

test('websocket: first message authenticates, silence is closed', async () => {
  const url = `${base.replace('http', 'ws')}${B}/ws`;
  const good = new WebSocket(url);
  const first = await new Promise((resolve) => { good.on('open', () => good.send(JSON.stringify({ t: 'auth', token: 'fitdle-debug-0123456789abcdef0123' }))); good.on('message', (m) => resolve(JSON.parse(String(m)))); });
  assert.equal(first.t, 'ok');
  good.send(JSON.stringify({ t: 'ping', n: 1 }));
  assert.equal(JSON.parse(String(await new Promise((r) => good.once('message', r)))).t, 'pong');
  good.close();
  const bad = new WebSocket(url);
  const closed = await new Promise((resolve) => { bad.on('open', () => bad.send('{"t":"auth","token":"x"}')); bad.on('close', (code, reason) => resolve({ code, reason: String(reason) })); });
  assert.deepEqual(closed, { code: 1008, reason: 'unauthorized' });
});

test('a report is replaced by the same run id, so every step can upload again', async () => {
  await post(`${B}/report`, { runId: 'r1', label: 'a', results: { step: 1 } });
  await post(`${B}/report`, { runId: 'r1', label: 'a', results: { step: 2 } });
  await post(`${B}/report`, { runId: 'r2', label: 'b', results: { role: 'second' } });
  await post(`${B}/report`, { runId: 'r3', label: 'c', results: { leak: '123456789012345678' } });
  const list = await realFetch(`${base}${B}/reports`).then((r) => r.json());
  assert.deepEqual(list.slice(0, 2).map((x) => x.results.step ?? x.results.role), [2, 'second']);
  assert.equal(list[2].results.leak, '[id]', 'long numbers never stay in a report');
});

test('off by default: no route exists', async () => {
  const { registerActivityDebug } = await import('../src/activity-debug.mjs');
  const saved = process.env.ACTIVITY_DEBUG;
  process.env.ACTIVITY_DEBUG = '';
  const routes = [];
  registerActivityDebug({ get: () => routes.push('get'), post: () => routes.push('post'), addHook: () => routes.push('hook'), log: { warn: () => routes.push('warn') } });
  process.env.ACTIVITY_DEBUG = saved;
  assert.deepEqual(routes, []);
});

test.after(async () => { await app.close(); for (const s of ['', '-wal', '-shm']) { try { fs.rmSync(`${dbFile}${s}`, { force: true }); } catch { /* still locked on Windows */ } } });
