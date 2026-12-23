import Fastify, { LogController } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gameDateKey, msUntilNextDowntime } from '../../js/game.js';
import { activityLoginEnabled, config } from './config.mjs';
import { activityDebugEnabled, registerActivityDebug } from './activity-debug.mjs';
import { cleanupExpired, guarded } from './db.mjs';
import { pruneActivity, registerActivityLoginRoutes } from './activity-login.mjs';
import { registerAuthRoutes } from './auth.mjs';
import { expireRuns, registerRunRoutes } from './runs.mjs';
import { RUN_PROTOCOL_HEADER, RUN_PROTOCOL_VERSION } from '../../js/run-sync.js';
import { pruneLimits } from './limits.mjs';
import { prettyStream } from './log-format.mjs';
import { evictExpiredRooms, registerRoomRoutes, releaseSeats, restoreRooms } from './rooms.mjs';
import { pruneTargetCaches } from './targets.mjs';
import { sessionSecretWarnings, startupLines, startupWarnings } from './startup.mjs';
import { loadUsageCache, startUsageRefresh } from './usage-refresh.mjs';

/**
 * Query strings may hold sign-in codes and room player ids: log the path only.
 * The sign-in request of an Activity is named in its path, so that goes too.
 */
const logPath = (request) => String(request.url || '').split('?')[0]
  .replace(/^(\/api\/v1\/activity\/link\/)[^/]+/, '$1:id');

function loggerOptions(logStream) {
  if (process.env.NODE_ENV === 'test' && !logStream) return false;
  const color = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
  const stream = logStream || (config.logFormat === 'pretty' ? prettyStream(process.stdout, { color }) : null);
  return {
    level: process.env.LOG_LEVEL || 'info',
    serializers: {
      req: (request) => ({
        method: request.method,
        url: logPath(request),
        host: request.host,
        remoteAddress: request.ip,
      }),
    },
    ...(stream ? { stream } : {}),
  };
}

/** The housekeeping of every ten minutes; one failing step never holds back the rest. */
export function runCleanup() {
  guarded('cleanup of expired rows failed', cleanupExpired);
  guarded('cleanup of old runs failed', expireRuns);
  guarded('cleanup of rooms failed', evictExpiredRooms);
  guarded('cleanup of limits failed', pruneLimits);
  guarded('cleanup of Activity sign-ins failed', pruneActivity);
  guarded('cleanup of targets failed', pruneTargetCaches);
}

/** Fastify's own answer to an unknown address, without the query string. */
function notFound(request, reply) {
  const message = `Route ${request.method}:${logPath(request)} not found`;
  request.log.info(message);
  reply.code(404).send({ message, error: 'Not Found', statusCode: 404 });
}

const HEALTH_PATH = '/api/v1/health';
/** Static documents of build-dist that also answer without their extension. */
const LEGAL_PAGES = ['terms', 'privacy'];

/**
 * Who may frame the pages: the service itself, and the Discord client together
 * with the proxy origin it loads an Activity from. Every ancestor must match.
 */
const FRAME_ANCESTORS = [
  "'self'",
  'https://discord.com',
  'https://*.discord.com',
  'https://discordsays.com',
  'https://*.discordsays.com',
].join(' ');

/**
 * The container health check asks every 30 seconds: its request lines are left
 * out while it succeeds. The first line is written before the outcome is known,
 * so a failed check writes both lines when it completes.
 */
class QuietHealthLogController extends LogController {
  incomingRequest(request, reply, metadata) {
    if (request.routeOptions.url !== HEALTH_PATH) super.incomingRequest(request, reply, metadata);
  }

  requestCompleted(error, request, reply, metadata) {
    if (request.routeOptions.url === HEALTH_PATH) {
      if (!error && reply.statusCode >= 200 && reply.statusCode < 300) return;
      super.incomingRequest(request, reply, metadata);
    }
    super.requestCompleted(error, request, reply, metadata);
  }
}

/**
 * Fastify logs one "Server listening at" line per network interface and has no
 * switch for it; the service writes its own single line instead.
 */
export async function listenQuietly(app, options) {
  await app.ready();
  const { level } = app.log;
  const muted = Boolean(app.log.isLevelEnabled?.('info'));
  if (muted) app.log.level = 'warn';
  try {
    return await app.listen(options);
  } finally {
    if (muted) app.log.level = level;
  }
}

/** Version query of the served release, written by build-dist into index.html. */
function assetVersion() {
  try {
    const html = fs.readFileSync(path.join(config.staticDir, 'index.html'), 'utf8');
    return /\/main\.js\?v=([\w.-]+)/.exec(html)?.[1] || '';
  } catch {
    return '';
  }
}

export async function buildApp({ logStream = null } = {}) {
  const app = Fastify({
    logger: loggerOptions(logStream),
    logController: new QuietHealthLogController(),
    trustProxy: config.trustProxy,
    bodyLimit: 256 * 1024,
  });
  await app.register(cookie);
  await app.register(websocket, {
    options: { maxPayload: 64 * 1024 },
  });

  app.addHook('onRequest', async (request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    // No X-Frame-Options beside this: it cannot allow another origin.
    reply.header('Content-Security-Policy', `frame-ancestors ${FRAME_ANCESTORS}`);
    const origin = String(request.headers.origin || '');
    if (origin && config.allowedOrigins.length && !config.allowedOrigins.includes(origin)) {
      reply.code(403).send({ error: 'origin-not-allowed' });
      return;
    }
    if (origin && config.allowedOrigins.includes(origin)) {
      reply.header('Access-Control-Allow-Origin', origin);
      reply.header('Vary', 'Origin, Accept-Encoding');
      reply.header('Access-Control-Allow-Credentials', 'true');
      reply.header('Access-Control-Allow-Headers', `content-type, ${RUN_PROTOCOL_HEADER}`);
      reply.header('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    }
    if (request.method === 'OPTIONS') {
      reply.code(204).send();
      return;
    }
  });

  app.get(HEALTH_PATH, async () => ({ ok: true, now: Date.now() }));
  app.get('/api/v1/meta', async () => {
    const now = new Date();
    const day = gameDateKey(now, config.gameDayStartMinutes);
    return {
      serverTime: now.toISOString(),
      gameDay: day,
      gameDayStartMinutes: config.gameDayStartMinutes,
      nextReset: new Date(now.getTime() + msUntilNextDowntime(now, config.gameDayStartMinutes)).toISOString(),
      dataVersion: String(config.manifest?.dataVersion || ''),
      algorithmVersion: config.algorithmVersion,
      ...(config.publicContact ? { contact: config.publicContact } : {}),
      features: {
        online: true,
        rooms: true,
        sso: Boolean(config.eve.clientId),
        activityLogin: activityLoginEnabled(),
        ...(activityDebugEnabled() ? { activityDebug: true } : {}),
      },
      runProtocol: RUN_PROTOCOL_VERSION,
      limits: {
        maxPlayers: config.roomMaxPlayers,
        room: {
          arbitrationBigRounds: config.roomArbitrationBigRounds,
          arbitrationBigRoundsMax: config.roomArbitrationMaxBigRounds,
          timedDurationMinutes: config.roomTimedDurationMinutes,
          timedDurationMaxMinutes: config.roomTimedMaxDurationMinutes,
          reconnectGraceMs: config.roomReconnectGraceMs,
        },
      },
    };
  });

  for (const warning of config.warnings) app.log.warn(warning);
  registerAuthRoutes(app, { onAccountReplaced: releaseSeats });
  registerActivityLoginRoutes(app);
  registerRunRoutes(app);
  registerRoomRoutes(app);
  registerActivityDebug(app);

  // Missing static files end here too.
  app.setNotFoundHandler(notFound);
  app.setErrorHandler((error, request, reply) => {
    request.log?.error?.({ err: error, url: logPath(request) }, 'request failed');
    const status = Number(error.statusCode) || 500;
    reply.code(status).send({ error: status === 500 ? 'internal-error' : error.code || 'request-failed' });
  });

  if (fs.existsSync(config.staticDir)) {
    const version = assetVersion();
    const versioned = new RegExp(`\\.(?:js|css)\\?v=${version.replace(/[.]/g, '\\.')}$`);
    app.addHook('onSend', async (request, reply) => {
      // Only files of exactly this release: their address changes with the content.
      if (version && [200, 304].includes(reply.statusCode) && versioned.test(request.url)) {
        reply.header('Cache-Control', 'public, max-age=31536000, immutable');
      }
    });
    await app.register(fastifyStatic, {
      root: config.staticDir,
      prefix: '/',
      index: ['index.html'],
      wildcard: true,
      cacheControl: true,
      maxAge: 0,
      // build-dist writes .br/.gz siblings; HTML has none and is served as is.
      // The plugin adds Accept-Encoding to Vary without dropping the CORS Origin.
      preCompressed: true,
    });
    // The addresses without .html, as GitHub Pages serves them too.
    for (const page of LEGAL_PAGES) app.get(`/${page}`, (request, reply) => reply.sendFile(`${page}.html`));
    // Where the browser finishes the EVE sign-in of an Activity.
    if (activityLoginEnabled()) app.get('/activity-login', (request, reply) => reply.sendFile('activity-login.html'));
  } else {
    app.log.warn(`static directory not found: ${config.staticDir}`);
  }

  const cleanupTimer = setInterval(runCleanup, 10 * 60 * 1000);
  cleanupTimer.unref?.();
  app.addHook('onClose', async () => clearInterval(cleanupTimer));
  return app;
}

const isMain = process.argv[1]
  && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain || process.env.FITDLE_SERVER_MAIN === '1') {
  const app = await buildApp();
  loadUsageCache();
  guarded('cleanup of expired rows failed', cleanupExpired);
  guarded('cleanup of old runs failed', expireRuns);
  const restoredRooms = restoreRooms({ log: app.log });
  let stopUsageRefresh = () => {};
  try {
    await listenQuietly(app, { host: config.host, port: config.port });
    app.log.info(`FITDLE online service listening on ${config.host}:${config.port}`);
    for (const line of startupLines()) app.log.info(line);
    app.log.info(`restored ${restoredRooms} rooms`);
    for (const warning of [...sessionSecretWarnings(), ...startupWarnings()]) app.log.warn(warning);
    stopUsageRefresh = startUsageRefresh({ log: app.log });
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }
  const shutdown = async () => {
    stopUsageRefresh();
    try {
      await app.close();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
