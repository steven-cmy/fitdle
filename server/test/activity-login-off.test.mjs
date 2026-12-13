import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const dbFile = path.join(ROOT, '.cache', `activity-login-off-${process.pid}.sqlite`);
Object.assign(process.env, {
  DATABASE_PATH: dbFile,
  SESSION_SECRET: 'test-secret',
  PUBLIC_ORIGIN: 'http://127.0.0.1:8790',
  NODE_ENV: 'test',
  TARGET_SHELF_SIZE: '0',
  TARGET_REFILL_INTERVAL_MS: '0',
  EVE_CLIENT_ID: 'eve-client',
  EVE_CLIENT_SECRET: 'eve-secret',
  // The values are there, the switch is not.
  DISCORD_CLIENT_ID: '111',
  DISCORD_CLIENT_SECRET: 'discord-secret-value',
  DISCORD_BOT_TOKEN: 'bot-token-value',
});
delete process.env.ACTIVITY_LOGIN;

const { buildApp } = await import('../src/index.mjs');
const { activityLoginEnabled, config } = await import('../src/config.mjs');
const app = await buildApp();
await app.ready();

test.after(async () => {
  await app.close();
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.rmSync(`${dbFile}${suffix}`, { force: true }); } catch { /* still open */ }
  }
});

test('without ACTIVITY_LOGIN the service is as before', async () => {
  assert.equal(activityLoginEnabled(), false);
  const meta = (await app.inject({ method: 'GET', url: '/api/v1/meta' })).json();
  assert.equal(meta.features.activityLogin, false);
  for (const [method, url] of [
    ['POST', '/api/v1/activity/link'],
    ['GET', '/api/v1/activity/link/abc/info'],
    ['GET', '/api/v1/activity/link/abc'],
    ['POST', '/api/v1/activity/ping'],
    ['DELETE', '/api/v1/activity/session'],
    ['POST', '/api/v1/activity/room'],
  ]) {
    const response = await app.inject({ method, url, payload: method === 'POST' ? {} : undefined });
    assert.equal(response.statusCode, 404, `${method} ${url}`);
  }
});

test('a bearer header means nothing without it', async () => {
  const response = await app.inject({
    method: 'GET', url: '/api/v1/auth/me', headers: { authorization: `Bearer ${'a'.repeat(43)}` },
  });
  assert.deepEqual(response.json(), { loggedIn: false });
});

test('on without the Discord values or without EVE sign-in stays off and warns', async () => {
  const saved = { ...config.activity };
  try {
    config.activity.requested = true;
    config.activity.botToken = '';
    assert.equal(activityLoginEnabled(), false);
    config.activity.botToken = saved.botToken;
    assert.equal(activityLoginEnabled(), true);
    const eve = { ...config.eve };
    config.eve.clientSecret = '';
    assert.equal(activityLoginEnabled(), false);
    Object.assign(config.eve, eve);
  } finally {
    Object.assign(config.activity, saved);
  }
});
