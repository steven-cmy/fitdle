/**
 * Sign-in inside a Discord Activity (ACTIVITY_LOGIN=1).
 *
 * The Activity is a cross-site frame, so it carries no cookie: the EVE sign-in
 * happens in the player's own browser and the Activity collects a short-lived
 * token afterwards. Everything here lives in memory: nothing is written to the
 * database, a restart ends every Activity session, and the Discord user ID and
 * the channel ID are only ever kept as keyed hashes.
 */
import crypto from 'node:crypto';
import { activityLoginEnabled, config } from './config.mjs';
import { withinLimit } from './limits.mjs';

export const LINK_TTL_MS = 10 * 60 * 1000;
/** From "continue" on the confirmation page to the start of the EVE sign-in. */
export const CONFIRM_TTL_MS = 2 * 60 * 1000;
export const MAX_LINKS = 500;
export const MAX_SESSIONS = 2000;
/** A session is dropped after this long without a request, ping or socket message. */
export const SESSION_IDLE_MS = 3 * 60 * 1000;
export const SESSION_MAX_MS = 12 * 60 * 60 * 1000;
const INSTANCE_CACHE_MS = 30 * 1000;
const DISCORD_API = 'https://discord.com/api/v10';
const DISCORD_UA = 'DiscordBot (https://github.com/steven-cmy/fitdle, 1)';
const TOKEN_PATTERN = /^[\w-]{32,64}$/;
const LINK_PATTERN = /^[\w-]{8,64}$/;
const INSTANCE_PATTERN = /^[\w-]{1,64}$/;

/** linkId -> { pollHash, discordKey, discordName, instanceId, status, nameKey, expiresAt, confirm } */
const LINKS = new Map();
/** tokenHash -> { nameKey, discordKey, instanceId, createdAt, lastSeen } */
const SESSIONS = new Map();
/** instanceId -> { at, value } */
const INSTANCES = new Map();
/** instanceId -> the running request to Discord, shared by everyone who asks meanwhile */
const INSTANCE_REQUESTS = new Map();

const clock = () => Date.now();
const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
const random = (bytes) => crypto.randomBytes(bytes).toString('base64url');

function derivedKey() {
  return crypto.createHmac('sha256', config.sessionSecret || 'fitdle').update('activity').digest();
}

/** Keyed hash of a Discord ID: equal IDs give equal keys, the ID itself is not kept. */
export function discordKeyOf(id) {
  return crypto.createHmac('sha256', derivedKey()).update(`id:${id}`).digest('hex');
}

export function channelKeyOf(id) {
  return crypto.createHmac('sha256', derivedKey()).update(`channel:${id}`).digest('hex');
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

// --- Sign-in requests -------------------------------------------------------

function pruneLinks() {
  const t = clock();
  for (const [id, link] of LINKS) if (link.expiresAt <= t) LINKS.delete(id);
}

/** Opens a request; an older one of the same player and instance is cancelled. */
export function createLink({ discordKey, discordName, instanceId }) {
  pruneLinks();
  for (const [id, link] of LINKS) {
    if (link.discordKey === discordKey && link.instanceId === instanceId) LINKS.delete(id);
  }
  while (LINKS.size >= MAX_LINKS) LINKS.delete(LINKS.keys().next().value);
  const linkId = random(16);
  const pollSecret = random(32);
  LINKS.set(linkId, {
    pollHash: sha256(pollSecret),
    discordKey,
    discordName,
    instanceId,
    status: 'pending',
    nameKey: '',
    expiresAt: clock() + LINK_TTL_MS,
  });
  return { linkId, pollSecret };
}

function liveLink(linkId) {
  const link = LINKS.get(String(linkId || ''));
  if (!link) return null;
  if (link.expiresAt <= clock()) {
    LINKS.delete(String(linkId));
    return null;
  }
  return link;
}

/** The external confirmation page shows whose Discord account asked. */
export function linkInfo(linkId) {
  const link = liveLink(linkId);
  return link ? { discordName: link.discordName, status: link.status } : null;
}

export const isLinkId = (value) => LINK_PATTERN.test(String(value || ''));

/**
 * The player pressed "continue" on the confirmation page. Returns the one-time
 * proof their browser keeps in a cookie (a newer one replaces it), or '' when
 * the request is not open.
 */
export function confirmLink(linkId) {
  const link = liveLink(linkId);
  if (link?.status !== 'pending') return '';
  const proof = random(32);
  link.confirm = { hash: sha256(proof), expiresAt: clock() + CONFIRM_TTL_MS };
  return proof;
}

/** True once for the proof of exactly this request, while both are valid. */
export function useConfirmation(linkId, proof) {
  const link = liveLink(linkId);
  if (link?.status !== 'pending' || !link.confirm || !proof) return false;
  const { hash, expiresAt } = link.confirm;
  if (!safeEqual(hash, sha256(proof))) return false;
  link.confirm = null;
  return expiresAt > clock();
}

/** The EVE sign-in of a pending request finished for this account. */
export function completeLink(linkId, nameKey) {
  const link = liveLink(linkId);
  if (!link || link.status !== 'pending') return false;
  link.status = 'done';
  link.nameKey = nameKey;
  return true;
}

/**
 * The Activity asks whether its sign-in finished. Only the holder of the poll
 * secret may; a finished request is handed out once and then forgotten.
 * Returns null (not found), { status: 'pending' } or { status: 'done', token }.
 */
export function pollLink(linkId, pollSecret) {
  const link = liveLink(linkId);
  if (!link || !safeEqual(link.pollHash, sha256(pollSecret))) return null;
  if (link.status !== 'done') return { status: 'pending' };
  LINKS.delete(String(linkId));
  return { status: 'done', token: createSession(link) };
}

// --- Sessions ---------------------------------------------------------------

function pruneSessions() {
  const t = clock();
  for (const [hash, session] of SESSIONS) {
    if (t - session.lastSeen > SESSION_IDLE_MS || t - session.createdAt > SESSION_MAX_MS) SESSIONS.delete(hash);
  }
}

function createSession(link) {
  pruneSessions();
  // One session per player and instance: signing in again replaces the old one.
  for (const [hash, session] of SESSIONS) {
    if (session.discordKey === link.discordKey && session.instanceId === link.instanceId) SESSIONS.delete(hash);
  }
  while (SESSIONS.size >= MAX_SESSIONS) SESSIONS.delete(SESSIONS.keys().next().value);
  const token = random(32);
  const t = clock();
  SESSIONS.set(sha256(token), {
    nameKey: link.nameKey,
    discordKey: link.discordKey,
    instanceId: link.instanceId,
    createdAt: t,
    lastSeen: t,
  });
  return token;
}

export function bearerToken(request) {
  const match = /^Bearer (\S+)$/.exec(String(request.headers?.authorization || ''));
  return match && TOKEN_PATTERN.test(match[1]) ? match[1] : '';
}

/** The live session of a token (refreshing its idle clock), or null. */
export function activitySession(token, { touch = true } = {}) {
  if (!activityLoginEnabled() || !TOKEN_PATTERN.test(String(token || ''))) return null;
  const hash = sha256(token);
  const session = SESSIONS.get(hash);
  if (!session) return null;
  const t = clock();
  if (t - session.lastSeen > SESSION_IDLE_MS || t - session.createdAt > SESSION_MAX_MS) {
    SESSIONS.delete(hash);
    return null;
  }
  if (touch) session.lastSeen = t;
  return { ...session, hash };
}

/** A socket that stays open keeps its session alive. */
export function touchSession(hash) {
  const session = SESSIONS.get(hash);
  if (session) session.lastSeen = clock();
}

export function endSession(token) {
  return SESSIONS.delete(sha256(token));
}

/** The account was replaced (character transfer): its Activity sessions end with it. */
export function endSessionsOf(nameKey) {
  for (const [hash, session] of SESSIONS) if (session.nameKey === nameKey) SESSIONS.delete(hash);
}

export function pruneActivity() {
  pruneLinks();
  pruneSessions();
  const t = clock();
  for (const [id, entry] of INSTANCES) if (t - entry.at > INSTANCE_CACHE_MS) INSTANCES.delete(id);
}

/** For tests. */
export function resetActivity() {
  LINKS.clear();
  SESSIONS.clear();
  INSTANCES.clear();
  INSTANCE_REQUESTS.clear();
}

// --- Discord ----------------------------------------------------------------

export class DiscordError extends Error {
  constructor(kind, retryAfter = 0) {
    super(kind);
    this.kind = kind;
    this.retryAfter = retryAfter;
  }
}

function retryAfterOf(response) {
  const value = Number(response.headers.get('retry-after'));
  return Number.isFinite(value) && value > 0 ? Math.min(Math.ceil(value), 3600) : 1;
}

/** Trades the authorization code for the Discord user, then forgets the access token. */
async function discordUser(code) {
  const { clientId, clientSecret } = config.activity;
  const tokenResponse = await fetch(`${DISCORD_API}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'User-Agent': DISCORD_UA },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'authorization_code',
      code,
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (tokenResponse.status === 429) throw new DiscordError('rate-limited', retryAfterOf(tokenResponse));
  if (tokenResponse.status >= 400 && tokenResponse.status < 500) throw new DiscordError('invalid-code');
  if (!tokenResponse.ok) throw new DiscordError('unavailable');
  const accessToken = String((await tokenResponse.json())?.access_token || '');
  if (!accessToken) throw new DiscordError('unavailable');
  const meResponse = await fetch(`${DISCORD_API}/users/@me`, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json', 'User-Agent': DISCORD_UA },
    signal: AbortSignal.timeout(15000),
  });
  if (meResponse.status === 429) throw new DiscordError('rate-limited', retryAfterOf(meResponse));
  if (!meResponse.ok) throw new DiscordError('unavailable');
  const me = await meResponse.json();
  const id = String(me?.id || '');
  if (!/^\d{5,25}$/.test(id)) throw new DiscordError('unavailable');
  const name = String(me.global_name || me.username || '').trim().slice(0, 64);
  return { id, name: name || 'Discord' };
}

/**
 * Who is in an Activity instance, according to Discord (bot token). Cached for a
 * short while; a cached list in which `isListed(userId)` finds nobody may be
 * older than the player's arrival, so Discord is asked again. Returns
 * { channelId, users: string[] } or null when Discord does not know the instance.
 */
export function activityInstance(instanceId, isListed) {
  const cached = INSTANCES.get(instanceId);
  if (cached && clock() - cached.at < INSTANCE_CACHE_MS && cached.value?.users.some(isListed)) {
    return Promise.resolve(cached.value);
  }
  let request = INSTANCE_REQUESTS.get(instanceId);
  if (!request) {
    request = requestInstance(instanceId).finally(() => {
      if (INSTANCE_REQUESTS.get(instanceId) === request) INSTANCE_REQUESTS.delete(instanceId);
    });
    INSTANCE_REQUESTS.set(instanceId, request);
  }
  return request;
}

async function requestInstance(instanceId) {
  const { clientId, botToken } = config.activity;
  const response = await fetch(`${DISCORD_API}/applications/${clientId}/activity-instances/${encodeURIComponent(instanceId)}`, {
    headers: { Authorization: `Bot ${botToken}`, Accept: 'application/json', 'User-Agent': DISCORD_UA },
    signal: AbortSignal.timeout(15000),
  });
  if (response.status === 404) return null;
  if (response.status === 429) throw new DiscordError('rate-limited', retryAfterOf(response));
  if (!response.ok) throw new DiscordError('unavailable');
  const data = await response.json();
  const channelId = String(data?.location?.channel_id || '');
  const value = channelId && Array.isArray(data.users)
    ? { channelId, users: data.users.map(String) }
    : null;
  INSTANCES.set(instanceId, { at: clock(), value });
  return value;
}

// --- Routes -----------------------------------------------------------------

export function registerActivityLoginRoutes(app) {
  if (!activityLoginEnabled()) return;

  app.post('/api/v1/activity/link', async (request, reply) => {
    if (!withinLimit(`alink-ip:${request.ip}`, 10, 60 * 1000)) {
      reply.code(429).header('Retry-After', '60').send({ error: 'rate-limited' });
      return;
    }
    const code = String(request.body?.code || '');
    const instanceId = String(request.body?.instanceId || '');
    if (!code || code.length > 512 || !INSTANCE_PATTERN.test(instanceId)) {
      reply.code(400).send({ error: 'invalid-request' });
      return;
    }
    let user;
    try {
      user = await discordUser(code);
    } catch (error) {
      if (error instanceof DiscordError && error.kind === 'rate-limited') {
        reply.code(429).header('Retry-After', String(error.retryAfter)).send({ error: 'rate-limited' });
      } else if (error instanceof DiscordError && error.kind === 'invalid-code') {
        reply.code(401).send({ error: 'invalid-code' });
      } else {
        reply.code(502).send({ error: 'discord-unavailable' });
      }
      return;
    }
    const discordKey = discordKeyOf(user.id);
    if (!withinLimit(`alink-user:${discordKey}`, 6, 60 * 1000)) {
      reply.code(429).header('Retry-After', '60').send({ error: 'rate-limited' });
      return;
    }
    const { linkId, pollSecret } = createLink({ discordKey, discordName: user.name, instanceId });
    return {
      linkId,
      pollSecret,
      loginUrl: `${config.publicOrigin}/activity-login?link=${linkId}`,
    };
  });

  app.get('/api/v1/activity/link/:linkId/info', async (request, reply) => {
    const info = linkInfo(request.params.linkId);
    if (!info) {
      reply.code(404).send({ error: 'not-found' });
      return;
    }
    return info;
  });

  app.get('/api/v1/activity/link/:linkId', async (request, reply) => {
    if (!withinLimit(`alink-poll:${request.params.linkId}`, 1, 1000)) {
      reply.code(429).header('Retry-After', '1').send({ error: 'rate-limited' });
      return;
    }
    const secret = bearerToken(request);
    const result = secret ? pollLink(request.params.linkId, secret) : null;
    if (!result) {
      reply.code(404).send({ error: 'not-found' });
      return;
    }
    return result;
  });

  // Refreshes the idle clock; the Activity calls this every minute.
  app.post('/api/v1/activity/ping', async (request, reply) => {
    if (!activitySession(bearerToken(request))) {
      reply.code(401).send({ error: 'unauthorized' });
      return;
    }
    return { ok: true };
  });

  app.delete('/api/v1/activity/session', async (request, reply) => {
    const token = bearerToken(request);
    if (!token || !endSession(token)) {
      reply.code(401).send({ error: 'unauthorized' });
      return;
    }
    return { ok: true };
  });
}
