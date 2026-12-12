// Probes that need a real Discord client, for checking the Activity login plan.
// Off unless ACTIVITY_DEBUG=1; off, none of these routes exist (404) and the
// home page is untouched. Nothing here touches the database, the sessions or
// the rooms, and no secret or token is ever returned or logged.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { config } from './config.mjs';

const BASE = '/api/v1/activity-debug';
const PAGE_DIR = new URL('./activity-debug/', import.meta.url);
const DISCORD = 'https://discord.com/api/v10';
const PROBE = /^fitdle-debug-[\w-]{16,64}$/;
const LINK_TTL_MS = 10 * 60 * 1000;
const links = new Map();
const reports = [];
const sha = (value) => crypto.createHash('sha256').update(String(value)).digest('base64url');
const random = (bytes) => crypto.randomBytes(bytes).toString('base64url');
// A report never keeps a long number: Discord ids are 17 digits or more.
const scrub = (value) => JSON.parse(JSON.stringify(value).replace(/\d{15,}/g, '[id]'));
const mask = (value) => (value ? `...${String(value).slice(-4)}` : null);
const bearer = (request) => /^Bearer (.+)$/.exec(String(request.headers.authorization || ''))?.[1] || '';

async function discordUser(code) {
  const token = await fetch('https://discord.com/api/oauth2/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.DISCORD_CLIENT_ID || '',
      client_secret: process.env.DISCORD_CLIENT_SECRET || '',
      grant_type: 'authorization_code',
      code,
    }),
  });
  if (!token.ok) return { step: 'token', status: token.status };
  const { access_token: accessToken } = await token.json();
  const me = await fetch(`${DISCORD}/users/@me`, { headers: { authorization: `Bearer ${accessToken}` } });
  if (!me.ok) return { step: 'me', status: me.status };
  const user = await me.json();
  return { id: String(user.id), name: String(user.global_name || user.username || '') };
}

export function registerActivityDebug(app) {
  if (!['1', 'true', 'yes', 'on'].includes(String(process.env.ACTIVITY_DEBUG || '').toLowerCase())) return;

  // The page is entered by its own path. Only inside an Activity (Discord adds frame_id)
  // the home address leads there; the normal site is never replaced.
  const page = fs.readFileSync(new URL('index.html', PAGE_DIR), 'utf8');
  const script = fs.readFileSync(new URL('page.js', PAGE_DIR), 'utf8');
  app.addHook('onRequest', async (request, reply) => {
    const [path, query = ''] = request.url.split('?');
    if (path === '/' && new URLSearchParams(query).has('frame_id') && !new URLSearchParams(query).has('app')) {
      reply.code(302).header('location', `/activity-debug?${query}`).send();
    }
  });
  app.get('/activity-debug', async (request, reply) => reply.type('text/html; charset=utf-8').header('cache-control', 'no-store').send(page));
  app.get('/activity-debug.js', async (request, reply) => reply.type('text/javascript; charset=utf-8').header('cache-control', 'no-store').send(script));

  // Point 4: does the Discord proxy pass the Authorization header on?
  const echo = (request) => ({
    headerPresent: Boolean(request.headers.authorization),
    headerLength: String(request.headers.authorization || '').length,
    headerMatchesProbe: PROBE.test(bearer(request)) && bearer(request) === String(request.query?.probe || request.body?.probe || ''),
    bodyProbeReceived: PROBE.test(String(request.body?.probe || '')),
    cookiePresent: Boolean(request.headers.cookie),
    headerNames: Object.keys(request.headers).sort(),
    method: request.method,
    scheme: request.protocol,
  });
  app.get(`${BASE}/echo`, async (request) => echo(request));
  app.post(`${BASE}/echo`, async (request) => echo(request));

  // Point 1: the code of authorize() exchanged for a user. The access token is dropped at once.
  app.post(`${BASE}/exchange`, async (request, reply) => {
    const code = String(request.body?.code || '');
    if (!code) return reply.code(400).send({ error: 'code-missing' });
    try {
      const user = await discordUser(code);
      if (user.step) return reply.code(502).send({ error: 'discord', step: user.step, status: user.status });
      return { userId: user.id, name: user.name };
    } catch {
      return reply.code(502).send({ error: 'discord-unreachable' });
    }
  });

  // Point 6: activity instance lookup with the bot token. IDs are compared here and only masked ones leave.
  app.post(`${BASE}/instance`, async (request, reply) => {
    const instanceId = String(request.body?.instanceId || '');
    if (!/^[\w-]{1,128}$/.test(instanceId)) return reply.code(400).send({ error: 'instance-missing' });
    const wanted = (list) => (Array.isArray(list) ? list.map(String).slice(0, 50) : []);
    const channelId = String(request.body?.channelId || '');
    const userId = String(request.body?.userId || '');
    const participants = wanted(request.body?.participantIds);
    try {
      const response = await fetch(`${DISCORD}/applications/${process.env.DISCORD_CLIENT_ID}/activity-instances/${encodeURIComponent(instanceId)}`, {
        headers: { authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}` },
      });
      if (!response.ok) return { found: false, status: response.status };
      const body = await response.json();
      const users = wanted(body.users);
      return {
        found: true,
        status: response.status,
        fields: Object.keys(body).sort(),
        locationKind: body.location?.kind ?? null,
        locationFields: Object.keys(body.location || {}).sort(),
        channelMatchesSdk: channelId ? String(body.location?.channel_id) === channelId : null,
        channelMask: mask(body.location?.channel_id),
        userCount: users.length,
        usersMasked: users.map(mask),
        userListed: userId ? users.includes(userId) : null,
        participantsListed: participants.length ? participants.filter((id) => users.includes(id)).length : null,
        participantsAsked: participants.length,
        instanceMask: mask(body.instance_id || instanceId),
      };
    } catch {
      return reply.code(502).send({ error: 'discord-unreachable' });
    }
  });

  // Point 3: a link opened in the system browser, finished there, polled from the Activity.
  app.post(`${BASE}/link`, async () => {
    const linkId = random(16);
    const pollSecret = random(32);
    links.set(linkId, { pollHash: sha(pollSecret), done: false, polls: 0, firstPollAt: 0, lastPollAt: 0, expiresAt: Date.now() + LINK_TTL_MS });
    for (const [id, link] of links) if (link.expiresAt <= Date.now()) links.delete(id);
    return { linkId, pollSecret, loginUrl: `${config.publicOrigin}${BASE}/ext?link=${linkId}` };
  });
  // A plain page and a GET: a browser form would post a media type the server has no parser for.
  app.get(`${BASE}/ext`, async (request, reply) => {
    const link = links.get(String(request.query?.link || ''));
    reply.type('text/html; charset=utf-8');
    if (!link) return '<!doctype html><meta charset="utf-8"><title>FITDLE debug</title><p>Link expired.';
    const head = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FITDLE debug</title><body style="font:18px sans-serif;margin:2em">';
    if (request.query?.finish) {
      link.done = true;
      link.doneAt ||= Date.now();
      return `${head}<p>Done. Go back to Discord.</p>`;
    }
    return `${head}<p>FITDLE Discord test: wait about 30 seconds, then press the button and go back to Discord.</p>
<form method="get" action="${BASE}/ext"><input type="hidden" name="link" value="${encodeURIComponent(request.query.link)}"><input type="hidden" name="finish" value="1"><button style="font-size:22px;padding:.5em 1em">Finish</button></form>`;
  });
  app.get(`${BASE}/link/:id`, async (request, reply) => {
    const link = links.get(String(request.params.id));
    if (!link || link.expiresAt <= Date.now() || sha(bearer(request)) !== link.pollHash) return reply.code(404).send({ error: 'link-not-found' });
    link.polls += 1;
    link.firstPollAt ||= Date.now();
    link.lastPollAt = Date.now();
    return { status: link.done ? 'done' : 'pending', polls: link.polls, firstPollAt: link.firstPollAt, lastPollAt: link.lastPollAt, doneAt: link.doneAt || null };
  });

  // Point 5: a WebSocket through the proxy; the first message authenticates, as planned for rooms.
  app.get(`${BASE}/ws`, { websocket: true }, (socket) => {
    const started = Date.now();
    let authenticated = false;
    let ticks = 0;
    const deadline = setTimeout(() => { if (!authenticated) socket.close(1008, 'unauthorized'); }, 5000);
    const timer = setInterval(() => {
      ticks += 1;
      socket.send(JSON.stringify({ t: 'tick', n: ticks, at: Date.now() }));
      if (Date.now() - started > 200_000) socket.close(1000, 'done');
    }, 10_000);
    socket.on('message', (raw) => {
      let message = null;
      try { message = JSON.parse(String(raw)); } catch { /* not JSON */ }
      if (!authenticated) {
        clearTimeout(deadline);
        if (message?.t !== 'auth' || !PROBE.test(String(message.token || ''))) { socket.close(1008, 'unauthorized'); return; }
        authenticated = true;
        socket.send(JSON.stringify({ t: 'ok', at: Date.now() }));
        return;
      }
      if (message?.t === 'ping') socket.send(JSON.stringify({ t: 'pong', n: message.n, at: Date.now() }));
    });
    socket.on('close', (code) => {
      clearTimeout(deadline);
      clearInterval(timer);
      app.log.info({ code, ms: Date.now() - started, ticks }, 'activity-debug socket closed');
    });
  });

  // The result table of one client, kept in memory and in the log (no identifiers inside).
  app.post(`${BASE}/report`, async (request) => {
    const runId = String(request.body?.runId || '').slice(0, 80);
    const report = { runId, at: new Date().toISOString(), label: String(request.body?.label || '').slice(0, 80), results: scrub(request.body?.results ?? null) };
    const at = runId ? reports.findIndex((entry) => entry.runId === runId) : -1;
    if (at >= 0) reports[at] = report; else reports.push(report);
    if (reports.length > 50) reports.shift();
    app.log.info({ report }, 'activity-debug report');
    return { ok: true, count: reports.length };
  });
  app.get(`${BASE}/reports`, async () => reports);
  app.log.warn('ACTIVITY_DEBUG is on: experiment endpoints are public, switch it off after the test');
}
