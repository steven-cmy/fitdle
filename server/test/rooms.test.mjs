import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const dbFile = path.join(ROOT, '.cache', `rooms-test-${process.pid}.sqlite`);
process.env.DATABASE_PATH = dbFile;
process.env.SESSION_SECRET = 'test-secret';
process.env.FITDLE_DEV_AUTH = '1';
process.env.PUBLIC_ORIGIN = 'http://127.0.0.1:8790';
process.env.ROOM_MAX_PLAYERS = '6';
process.env.ROOM_RECONNECT_GRACE_MS = '5000';
process.env.TARGET_SHELF_SIZE = '0';
process.env.ZKILL_MIN_INTERVAL_MS = '0';
process.env.NODE_ENV = 'test';

const { config } = await import('../src/config.mjs');
const {
  arbitrationShare, arbitrationSolvePoints, arbitrationDealerRoundRaw, arbitrationEndBonusRaw,
} = await import('../../js/mp/rules.js');
const { ROOMS, acceptedNames, flushRooms, restoreRooms } = await import('../src/rooms.mjs');
const { calculateDogmaBaseline } = await import('../../js/dogma.js');
const { PROTOCOL_VERSION } = await import('../../js/mp/protocol.js');
const { zkill } = await import('../src/zkill.mjs');
const { resetTargets } = await import('../src/targets.mjs');
const { buildApp } = await import('../src/index.mjs');
const { db } = await import('../src/db.mjs');

/** Runs `act` while every database write fails; returns the warnings it logged. */
async function withoutWrites(act) {
  const warnings = [];
  const quiet = console.warn;
  console.warn = (message) => warnings.push(String(message));
  db.exec('PRAGMA query_only = 1');
  try {
    await act();
  } finally {
    db.exec('PRAGMA query_only = 0');
    console.warn = quiet;
  }
  return warnings;
}

const GRACE = 250;
config.roomReconnectGraceMs = GRACE;
config.roomHeartbeatMs = 60;

// Synthetic upstream: every hull has fitted losses; `gate` can hold responses.
const realFetch = globalThis.fetch;
let gate = null;
let failNext = false;
// null: every loss is fitted; 'mixed': one fitted among empty hulls; 'empty': all empty.
let upstreamEmpty = null;
// A list: the fitting of every loss instead of the usual one.
let upstreamItems = null;
let pageRequests = 0;
// A number: that many fixed killmails (same ids on every request) instead of fresh ones.
let upstreamFixed = 0;
let killSerial = 5000;
const items = [[27, 2048], [19, 5973], [11, 519]].map(([flag, item_type_id]) => ({
  flag, item_type_id, quantity_destroyed: 1, quantity_dropped: 0,
}));
globalThis.fetch = async (url, options) => {
  const { pathname, host } = new URL(String(url));
  if (!host.includes('zkillboard')) return realFetch(url, options);
  const ship = Number(/shipTypeID\/(\d+)\//.exec(pathname)?.[1]);
  pageRequests += 1;
  if (gate) await gate;
  if (failNext) return new Response('{}', { status: 404 });
  const cargo = [{ flag: 5, item_type_id: 34, quantity_destroyed: 1, quantity_dropped: 0 }];
  if (upstreamFixed) {
    return new Response(JSON.stringify(Array.from({ length: upstreamFixed }, (_, index) => ({
      killmail_id: 7000 + index,
      killmail_time: '2026-06-01T00:00:00Z',
      zkb: { totalValue: 1000 },
      victim: { ship_type_id: ship, items },
    }))), { status: 200 });
  }
  return new Response(JSON.stringify(Array.from({ length: 12 }, (_, index) => ({
    killmail_id: killSerial += 1,
    killmail_time: '2026-06-01T00:00:00Z',
    zkb: { totalValue: 1000 },
    victim: {
      ship_type_id: ship,
      items: upstreamEmpty === 'empty' || (upstreamEmpty === 'mixed' && index > 0) ? cargo : upstreamItems || items,
    },
  }))), { status: 200 });
};
// The response cache outlives a change of the synthetic upstream, so it is
// cleared together with the prepared targets.
function resetUpstream() {
  zkill.reset();
  resetTargets();
}
test.beforeEach(resetUpstream);

function holdUpstream() {
  // A cached page would answer without reaching the held upstream.
  resetUpstream();
  let release;
  gate = new Promise((resolve) => { release = resolve; });
  return () => { gate = null; release(); };
}

const app = await buildApp();
await app.listen({ port: 0, host: '127.0.0.1' });
const { port } = app.server.address();
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check, label, timeout = 4000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = check();
    if (value) return value;
    await wait(10);
  }
  throw new Error(`timed out: ${label}`);
}

let serial = 0;
class Pilot {
  static async create(label) {
    const pilot = new Pilot();
    pilot.name = `${label} ${serial += 1}`;
    const response = await app.inject({ method: 'GET', url: `/api/v1/auth/dev?name=${encodeURIComponent(pilot.name)}` });
    const raw = response.headers['set-cookie'];
    pilot.cookie = String(Array.isArray(raw) ? raw[0] : raw).split(';')[0];
    pilot.log = [];
    return pilot;
  }

  async post(url, payload = {}) {
    const response = await app.inject({
      method: 'POST', url, headers: { cookie: this.cookie, 'content-type': 'application/json' }, payload,
    });
    return { status: response.statusCode, body: JSON.parse(response.body) };
  }

  async open() {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/v1/rooms/${this.code}/ws?player=${this.id}&v=${PROTOCOL_VERSION}`, {
      headers: { Cookie: this.cookie },
    });
    const log = [];
    ws.on('message', (raw) => { const message = JSON.parse(String(raw)); log.push(message); this.log.push(message); });
    ws.log = log;
    ws.closed = new Promise((resolve) => ws.once('close', (code) => resolve(code)));
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    this.ws = ws;
    await until(() => log.some((message) => message.t === 'welcome'), 'welcome');
    return ws;
  }

  send(message) { this.ws.send(JSON.stringify(message)); }

  count(type) { return this.log.filter((message) => message.t === type).length; }

  last(type) { return this.log.filter((message) => message.t === type).at(-1); }
}

async function makeRoom(size, { connect = true } = {}) {
  const pilots = [];
  for (let i = 0; i < size; i += 1) pilots.push(await Pilot.create('Pilot'));
  const created = (await pilots[0].post('/api/v1/rooms')).body;
  pilots.forEach((pilot) => { pilot.code = created.code; });
  pilots[0].id = created.playerId;
  if (connect) await pilots[0].open();
  for (const pilot of pilots.slice(1)) {
    pilot.id = (await pilot.post(`/api/v1/rooms/${created.code}/join`)).body.playerId;
    if (connect) await pilot.open();
  }
  return { pilots, room: ROOMS.get(created.code), code: created.code };
}

async function closeAll(pilots, code) {
  for (const pilot of pilots) pilot.ws?.terminate();
  await wait(20);
  const room = ROOMS.get(code);
  if (room) for (const player of room.players.values()) clearTimeout(player.reconnectTimer);
  ROOMS.delete(code);
}

async function startArbitration(size) {
  const setup = await makeRoom(size);
  setup.pilots[0].send({ t: 'start', gameplay: 'arbitration', settings: {} });
  await until(() => setup.room.match?.rule === 'arbitration', 'arbitration start');
  setup.dealer = setup.pilots[0];
  return setup;
}

async function publish({ dealer, room }) {
  const index = room.match.clues.findIndex((clue, i) => clue.k !== 'equipment' && clue.k !== 'cargo' && !room.match.published.has(i));
  dealer.send({ t: 'publish', indices: [index] });
  await until(() => room.match?.phase === 'player', 'player phase');
}

async function startEndless(size, gameplay) {
  const setup = await makeRoom(size);
  setup.pilots[0].send({ t: 'start', gameplay, settings: {} });
  await until(() => setup.pilots.every((pilot) => pilot.last('endlessPrepare')), 'endless prepare');
  return setup;
}

async function readyAll({ pilots, room }) {
  for (const pilot of pilots) pilot.send({ t: 'ready', roundId: room.match.roundId });
}

/** Ships that are not the target of the running round. */
function wrongShips(room) {
  return [587, 588, 589, 590, 591, 592, 593, 594].filter((id) => id !== Number(room.match.target.shipId));
}

function loseRound(pilot, room) {
  for (const shipId of wrongShips(room).slice(0, 6)) pilot.send({ t: 'raceGuess', roundId: room.match.roundId, shipId });
}

async function playing(size, gameplay) {
  const setup = await startEndless(size, gameplay);
  await readyAll(setup);
  if (gameplay === 'timed') {
    await until(() => setup.room.match.phase === 'ready', 'ready');
    for (const pilot of setup.pilots) pilot.send({ t: 'prepare' });
  }
  await until(() => setup.room.match.phase === 'playing', 'playing', 5000);
  return setup;
}

// --- The server counts and judges race guesses ------------------------------

// Fields that would name or locate the target while a part is still open.
const ANSWER_KEYS = new Set(['target', 'killmail', 'killmail_id', 'killId', 'seed', 'sampleKill', 'fittedKills', 'fitDelta', 'plan', 'bonusKey', 'bonusTermKey']);

function answerKeys(value, found = []) {
  if (Array.isArray(value)) value.forEach((item) => answerKeys(item, found));
  else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (ANSWER_KEYS.has(key)) found.push(key);
      answerKeys(item, found);
    }
  }
  return found;
}

function assertNoAnswer(messages, label) {
  for (const message of messages) {
    assert.deepEqual(answerKeys(message), [], `${label}: ${message.t} names the answer`);
    for (const clue of message.board?.clues || []) {
      if (!clue.hidden) continue;
      assert.deepEqual(Object.keys(clue).sort(), ['c', 'hidden', 'i', 'k', 'w'], `${label}: a hidden clue carries only its kind`);
    }
  }
}

test('a race round keeps the answer on the service until each part ends', async () => {
  const { pilots, room, code } = await playing(2, 'standard');
  const { roundId, target, puzzle } = room.match;
  assertNoAnswer(pilots[0].log, 'start');
  assertNoAnswer(pilots[1].log, 'start');
  const opening = pilots[0].last('endlessStart').board;
  assert.ok(opening.revealed.length > 0 && opening.revealed.length < opening.clues.length, 'part of the board is open');
  assert.deepEqual(pilots[1].last('endlessStart').board.revealed, opening.revealed, 'every player starts from the same board');
  const released = puzzle.clues.map((clue) => JSON.stringify(clue.v));
  for (const clue of opening.clues.filter((item) => !item.hidden)) assert.ok(released.includes(JSON.stringify(clue.v)));
  const [miss] = wrongShips(room);
  pilots[0].send({ t: 'raceGuess', roundId, shipId: miss });
  await until(() => pilots[0].last('raceGuesses')?.guesses.length === 1, 'miss');
  const afterMiss = pilots[0].last('raceGuesses').board;
  assert.equal(afterMiss.feedback[0].correct, false);
  assert.ok(afterMiss.revealed.length >= opening.revealed.length);
  // The other player solves; the first one still sees no answer.
  pilots[1].send({ t: 'raceGuess', roundId, shipId: target.shipId });
  await until(() => pilots[1].last('raceGuesses')?.status === 'won', 'solved');
  const solved = pilots[1].last('raceGuesses');
  assert.equal(Number(solved.target.shipId), Number(target.shipId));
  assert.equal(solved.board.revealed.length, solved.board.clues.length, 'the full board follows the end');
  assertNoAnswer(pilots[0].log, 'open part');
  for (const shipId of wrongShips(room).slice(1, 6)) pilots[0].send({ t: 'raceGuess', roundId, shipId });
  await until(() => pilots[0].last('raceGuesses')?.status === 'lost', 'lost');
  assert.equal(Number(pilots[0].last('raceGuesses').target.killId), Number(target.killId));
  await until(() => pilots[0].last('endlessRoundResult'), 'round result');
  await closeAll(pilots, code);
});

test('a timed race releases clues on the server clock and ends when none are left', async () => {
  const { pilots, room, code } = await playing(2, 'timed');
  const { roundId } = room.match;
  const opening = pilots[0].last('endlessStart').board.revealed.length;
  pilots[0].send({ t: 'raceBoard', roundId });
  await until(() => pilots[0].count('raceGuesses') === 1, 'board');
  assert.equal(pilots[0].last('raceGuesses').board.revealed.length, opening, 'nothing more before the first release');
  room.match.startAt -= 30_000;
  pilots[0].send({ t: 'raceBoard', roundId });
  await until(() => pilots[0].count('raceGuesses') === 2, 'release');
  assert.equal(pilots[0].last('raceGuesses').board.revealed.length, opening + 1);
  assertNoAnswer(pilots[0].log, 'timed');
  room.match.startAt -= 30_000 * 500;
  pilots[0].send({ t: 'raceBoard', roundId });
  await until(() => pilots[0].last('raceGuesses')?.status === 'lost', 'exhausted');
  assert.equal(pilots[0].last('raceGuesses').endReason, 'exhausted');
  assert.ok(pilots[0].last('raceGuesses').target);
  pilots[1].send({ t: 'raceResult', roundId, status: 'lost' });
  await until(() => pilots[1].last('raceGuesses')?.status === 'lost', 'gave up');
  assert.equal(pilots[1].last('raceGuesses').endReason, 'gave-up');
  await until(() => pilots[0].last('endlessRoundResult'), 'round result');
  await closeAll(pilots, code);
});

test('a page of another WebSocket protocol is asked to reload', async () => {
  const { pilots, code } = await makeRoom(2, { connect: false });
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/v1/rooms/${code}/ws?player=${pilots[0].id}`, {
    headers: { Cookie: pilots[0].cookie },
  });
  const messages = [];
  ws.on('message', (raw) => messages.push(JSON.parse(String(raw))));
  const [closeCode, reason] = await new Promise((resolve) => ws.once('close', (codeValue, why) => resolve([codeValue, String(why)])));
  assert.equal(closeCode, 1008);
  assert.equal(reason, 'client-outdated');
  assert.deepEqual(messages, [{ t: 'error', code: 'client-outdated', protocol: PROTOCOL_VERSION }]);
  await closeAll(pilots, code);
});

test('room guesses are counted, deduplicated and judged by the server', async () => {
  const { pilots, room, code } = await playing(2, 'standard');
  const { roundId, target } = room.match;
  const [a, b] = wrongShips(room);
  for (const shipId of [a, a, b, 1, 'cni', b]) pilots[0].send({ t: 'raceGuess', roundId, shipId });
  pilots[0].send({ t: 'raceGuess', roundId: 'other', shipId: target.shipId });
  await until(() => pilots[0].last('raceGuesses')?.guesses?.length === 2, 'two guesses');
  assert.equal(room.match.results.length, 0);
  pilots[0].send({ t: 'raceGuess', roundId, shipId: target.shipId });
  await until(() => room.match.results.length === 1, 'won');
  const { playerId, status, attempts } = room.match.results[0];
  assert.deepEqual([playerId, status, attempts], [pilots[0].id, 'won', 3]);
  assert.equal(pilots[0].last('raceGuesses').status, 'won');
  assert.equal(pilots[1].count('raceGuesses'), 0, 'guesses stay private');
  // Nothing is accepted after the result.
  pilots[0].send({ t: 'raceGuess', roundId, shipId: wrongShips(room)[4] });
  loseRound(pilots[1], room);
  await until(() => pilots[0].last('endlessRoundResult'), 'round result');
  const result = pilots[0].last('endlessRoundResult').result;
  assert.deepEqual(result.results.map((item) => [item.status, item.attempts]), [['won', 3], ['lost', 6]]);
  assert.deepEqual([result.points[pilots[0].id], result.points[pilots[1].id]], [2000, 0]);
  await closeAll(pilots, code);
});

test('a claimed result is ignored outside giving up a timed round', async () => {
  const standard = await playing(2, 'standard');
  const claim = (pilot, room, extra) => pilot.send({ t: 'raceResult', roundId: room.match.roundId, attempts: 1, elapsedMs: 1, ...extra });
  claim(standard.pilots[0], standard.room, { status: 'won', answerId: standard.room.match.target.shipId });
  claim(standard.pilots[0], standard.room, { status: 'lost' });
  await wait(80);
  assert.equal(standard.room.match.results.length, 0);
  await closeAll(standard.pilots, standard.code);

  const timed = await playing(2, 'timed');
  claim(timed.pilots[0], timed.room, { status: 'won', answerId: timed.room.match.target.shipId });
  await wait(80);
  assert.equal(timed.room.match.results.length, 0);
  claim(timed.pilots[0], timed.room, { status: 'lost' });
  await until(() => timed.room.match.results.length === 1, 'gave up');
  assert.deepEqual([timed.room.match.results[0].status, timed.room.match.results[0].attempts], ['lost', 0]);
  await closeAll(timed.pilots, timed.code);
});

test('timed guesses keep the cooldown on the server', async () => {
  const { pilots, room, code } = await playing(2, 'timed');
  const { roundId, target } = room.match;
  const [a, b, c, d, e, f, g] = wrongShips(room);
  pilots[0].send({ t: 'raceGuess', roundId, shipId: a });
  pilots[0].send({ t: 'raceGuess', roundId, shipId: target.shipId });
  await until(() => pilots[0].count('raceGuesses') === 2, 'answers');
  const early = pilots[0].last('raceGuesses');
  assert.deepEqual(early.guesses, [a], 'the early guess is not judged');
  assert.ok(early.retryMs > 3000 && early.retryMs <= 5000);
  assert.equal(room.match.results.length, 0);
  // Six misses do not end a timed round.
  for (const shipId of [b, c, d, e, f, g]) {
    room.match.lastGuessAt.set(pilots[0].id, 0);
    pilots[0].send({ t: 'raceGuess', roundId, shipId });
    await until(() => pilots[0].last('raceGuesses').guesses.includes(shipId), 'guess');
  }
  assert.equal(room.match.results.length, 0);
  await closeAll(pilots, code);
});

test('a reload returns the guesses already made', async () => {
  const { pilots, room, code } = await playing(2, 'standard');
  const ships = wrongShips(room);
  for (const shipId of ships.slice(0, 4)) pilots[0].send({ t: 'raceGuess', roundId: room.match.roundId, shipId });
  await until(() => pilots[0].last('raceGuesses')?.guesses.length === 4, 'four');
  pilots[0].ws.terminate();
  await wait(30);
  const ws = await pilots[0].open();
  await until(() => ws.log.some((message) => message.t === 'endlessPrepare'), 'resume');
  const resumed = ws.log.find((message) => message.t === 'endlessPrepare');
  assert.deepEqual(resumed.guesses, ships.slice(0, 4));
  assert.deepEqual(resumed.board.feedback.map((item) => item.shipId), ships.slice(0, 4));
  assert.equal(resumed.target, undefined, 'the board comes back without the answer');
  assertNoAnswer(ws.log, 'resume');
  for (const shipId of ships.slice(4, 6)) pilots[0].send({ t: 'raceGuess', roundId: room.match.roundId, shipId });
  await until(() => room.match.results[0]?.status === 'lost', 'six in total lose');
  await closeAll(pilots, code);
});

test('leaving or timing out during a round is a loss, being kicked is not', async () => {
  const left = await playing(3, 'standard');
  left.pilots[2].send({ t: 'leave' });
  await until(() => left.pilots[0].last('endlessFinished')?.forfeit, 'forfeit');
  assert.equal(left.pilots[0].last('endlessFinished').name, left.pilots[2].name);
  left.pilots[1].ws.terminate();
  await until(() => left.room.match.results.length === 2, 'grace timeout');
  loseRound(left.pilots[0], left.room);
  await until(() => left.pilots[0].last('endlessRoundResult'), 'round result');
  const { results, points } = left.pilots[0].last('endlessRoundResult').result;
  assert.deepEqual(results.map((item) => [item.playerId, item.status, Boolean(item.forfeit)]), [
    [left.pilots[2].id, 'lost', true], [left.pilots[1].id, 'lost', true], [left.pilots[0].id, 'lost', false],
  ]);
  assert.equal(points[left.pilots[2].id], 0);
  await closeAll(left.pilots, left.code);

  const kicked = await playing(3, 'standard');
  kicked.pilots[0].send({ t: 'kick', playerId: kicked.pilots[2].id });
  await until(() => kicked.room.players.size === 2, 'kicked');
  assert.equal(kicked.room.match.results.length, 0);
  // A finished player keeps the result after leaving.
  loseRound(kicked.pilots[1], kicked.room);
  await until(() => kicked.room.match.results.length === 1, 'lost');
  kicked.pilots[1].send({ t: 'leave' });
  await until(() => kicked.room.players.size === 1, 'left');
  assert.equal(kicked.room.match.results.length, 1);
  assert.equal(Boolean(kicked.room.match.results[0].forfeit), false);
  await closeAll(kicked.pilots, kicked.code);
});

test('arbitration accepts full ship names only', async () => {
  const setup = await startArbitration(3);
  const { room, pilots } = setup;
  await publish(setup);
  const ship = config.catalogShips.find((item) => Number(item.id) === 17634);
  room.match.target.shipId = ship.id;
  room.match.accepted = acceptedNames(ship.id);
  pilots[1].send({ t: 'guess', text: ship.names.en.split(' ').map((word) => word[0]).join('') });
  await until(() => room.match.guessed.size === 1, 'abbreviation');
  assert.equal(room.match.solved.size, 0);
  pilots[2].send({ t: 'guess', text: ship.names.zh });
  await until(() => pilots[0].last('solved'), 'full name');
  assert.equal(pilots[0].last('solved').playerId, pilots[2].id);
  await closeAll(pilots, setup.code);
});

// --- Arbitration scoring ------------------------------------------------------

const shareOf = (match) => arbitrationShare(match.clues, match.published);
const answerText = (match) => [...match.accepted][0];

test('arbitration wire clues carry their weight share, never per-player values', async () => {
  const setup = await startArbitration(3);
  const { room, dealer } = setup;
  const clues = (await until(() => dealer.last('dealerClues'), 'dealer clues')).clues;
  assert.ok(clues.length > 0);
  assert.equal(clues.some((clue) => 'scores' in clue), false);
  assert.equal('scores' in dealer.last('dealerClues'), false);
  const total = clues.reduce((sum, clue) => sum + clue.p, 0);
  assert.ok(Math.abs(total - 1) < 1e-9);
  await publish(setup);
  const state = dealer.log.filter((message) => message.t === 'room').at(-1).room.match;
  assert.equal(state.playerCount, 2);
  assert.ok(state.share > 0 && Math.abs(state.share - shareOf(room.match)) < 1e-9);
  assert.equal(state.scoring.solveBase, 1200);
  await closeAll(setup.pilots, setup.code);
});

test('arbitration stands a representative in for an abyssal module', async () => {
  const abyssal = 47804; // Medium Abyssal Shield Extender
  upstreamItems = [{ flag: 19, item_type_id: abyssal, quantity_destroyed: 1, quantity_dropped: 0 }];
  try {
    resetUpstream();
    const setup = await startArbitration(2);
    const { clues, target } = setup.room.match;
    const representative = clues.find((clue) => clue.k === 'equipment' && clue.v.module === abyssal)?.calcModule;
    assert.ok(config.manifest.moduleFallbacks[abyssal].t2.concat(
      config.manifest.moduleFallbacks[abyssal].faction || [],
    ).includes(representative), `representative ${representative}`);
    // The simulation uses it too: the extender raises the shield above the bare hull.
    const ship = config.catalogShips.find((entry) => Number(entry.id) === Number(target.shipId));
    const bare = await calculateDogmaBaseline(ship);
    assert.ok(clues.find((clue) => clue.k === 'shield').v > Math.round(bare.shield));
    await closeAll(setup.pilots, setup.code);
  } finally {
    upstreamItems = null;
    resetUpstream();
  }
});

test('arbitration pays a solve at once and the dealer per unsolved player', async () => {
  const setup = await startArbitration(3);
  const { room, pilots } = setup;
  await publish(setup);
  const share = shareOf(room.match);
  pilots[1].send({ t: 'guess', text: answerText(room.match) });
  pilots[2].send({ t: 'guess', text: 'definitely wrong' });
  await until(() => room.match?.round === 2, 'round settled');
  await until(() => pilots[1].last('solved') && pilots[0].last('miss'), 'results delivered');
  const expectedSolve = arbitrationSolvePoints({ share, round: 1 });
  assert.equal(pilots[1].last('solved').points, expectedSolve);
  assert.equal(room.players.get(pilots[1].id).score, expectedSolve);
  assert.equal(room.players.get(pilots[2].id).score, 0);
  const dealerRound = Math.round(arbitrationDealerRoundRaw({ share, unsolved: 1 }) / 2);
  assert.equal(room.match.dealerPoints, dealerRound);
  assert.equal(room.players.get(pilots[0].id).score, dealerRound);
  assert.equal('points' in pilots[0].last('miss'), false);
  await closeAll(pilots, setup.code);
});

test('everyone solving ends the stint with only the end bonus for the dealer', async () => {
  const setup = await startArbitration(3);
  const { room, pilots } = setup;
  await publish(setup);
  const share = shareOf(room.match);
  pilots[1].send({ t: 'guess', text: answerText(room.match) });
  pilots[2].send({ t: 'guess', text: answerText(room.match) });
  await until(() => pilots[0].last('arbitrationReveal'), 'reveal');
  const bonus = Math.round(arbitrationEndBonusRaw({ share, players: 2 }) / 2);
  assert.equal(room.match.dealerPoints, bonus);
  assert.equal(pilots[0].last('arbitrationReveal').result.endBonus, bonus);
  await closeAll(pilots, setup.code);
});

test('a leaver keeps counting as unsolved for the dealer', async () => {
  const setup = await startArbitration(3);
  const { room, pilots } = setup;
  await publish(setup);
  const share = shareOf(room.match);
  pilots[2].send({ t: 'leave' });
  await until(() => !room.players.has(pilots[2].id), 'left');
  pilots[1].send({ t: 'guess', text: 'definitely wrong' });
  await until(() => room.match?.round === 2, 'round settled');
  assert.equal(room.match.dealerPoints, Math.round(arbitrationDealerRoundRaw({ share, unsolved: 2 }) / 2));
  await closeAll(pilots, setup.code);
});

test('ending arbitration settles the round and the end bonus first', async () => {
  const setup = await startArbitration(2);
  const { room, pilots } = setup;
  await publish(setup);
  const share = shareOf(room.match);
  pilots[0].send({ t: 'end' });
  await until(() => pilots[1].last('matchResult'), 'match result');
  const raw = arbitrationDealerRoundRaw({ share, unsolved: 1 }) + arbitrationEndBonusRaw({ share, players: 1 });
  const result = pilots[1].last('matchResult').result;
  assert.equal(result.dealerPoints, Math.round(raw));
  assert.equal(result.scores[pilots[0].id], Math.round(raw));
  assert.equal(room.match, null);
  await closeAll(pilots, setup.code);
});

test('each arbitration round must publish some weight', async () => {
  const setup = await startArbitration(2);
  const { room, dealer } = setup;
  const index = room.match.clues.findIndex((clue) => clue.k !== 'equipment' && clue.k !== 'cargo');
  room.match.clues[index].w = 0;
  room.match.autoIndices = new Set();
  dealer.send({ t: 'publish', indices: [index] });
  await until(() => dealer.log.some((message) => message.t === 'error' && message.code === 'clue-weight-required'), 'refused');
  assert.equal(room.match.phase, 'dealer');
  await closeAll(setup.pilots, setup.code);
});

// --- H1 / H2 / M5: arbitration never stalls ---------------------------------

test('arbitration settles when the last pending guesser leaves', async () => {
  const setup = await startArbitration(3);
  const { room, pilots } = setup;
  await publish(setup);
  pilots[1].send({ t: 'guess', text: 'definitely wrong' });
  await until(() => room.match.guessed.size === 1, 'first guess');
  pilots[2].send({ t: 'leave' });
  await until(() => room.match?.round === 2 && room.match.phase === 'dealer', 'round advanced after leave');
  await closeAll(pilots, setup.code);
});

test('arbitration settles when the last pending guesser times out', async () => {
  const setup = await startArbitration(3);
  const { room, pilots } = setup;
  await publish(setup);
  pilots[1].send({ t: 'guess', text: 'definitely wrong' });
  await until(() => room.match.guessed.size === 1, 'first guess');
  pilots[2].ws.terminate();
  await wait(60);
  assert.equal(room.match.round, 1, 'a short drop keeps the turn open');
  await until(() => room.match?.round === 2, 'round advanced after the grace');
  await closeAll(pilots, setup.code);
});

test('arbitration waits for a pilot who dropped before the others guessed', async () => {
  const setup = await startArbitration(3);
  const { room, pilots } = setup;
  await publish(setup);
  config.roomReconnectGraceMs = 2000;
  try {
    pilots[2].ws.terminate();
    await until(() => !room.players.get(pilots[2].id).connected, 'dropped');
    pilots[1].send({ t: 'guess', text: 'definitely wrong' });
    await until(() => room.match.guessed.size === 1 || room.match.round > 1, 'the other guess');
    await wait(60);
    assert.equal(room.match.round, 1, 'the round waits during the grace');
    assert.equal(room.match.phase, 'player');
    await pilots[2].open();
    assert.equal(room.match.round, 1);
    pilots[2].send({ t: 'guess', text: 'also wrong' });
    await until(() => room.match?.round === 2, 'round advanced after the late guess');
    assert.equal(room.match.guesses, 2, 'both guesses counted');
  } finally {
    config.roomReconnectGraceMs = GRACE;
  }
  await closeAll(pilots, setup.code);
});

test('arbitration goes on when a pilot who dropped first never returns', async () => {
  const setup = await startArbitration(3);
  const { room, pilots } = setup;
  await publish(setup);
  pilots[2].ws.terminate();
  await until(() => !room.players.get(pilots[2].id).connected, 'dropped');
  pilots[1].send({ t: 'guess', text: 'definitely wrong' });
  await until(() => room.match.guessed.size === 1 || room.match.round > 1, 'the other guess');
  assert.equal(room.match.round, 1);
  await until(() => room.match?.round === 2, 'round advanced after the grace');
  assert.equal(room.players.has(pilots[2].id), false);
  await closeAll(pilots, setup.code);
});

test('arbitration settles after a disconnected dealer returns', async () => {
  const setup = await startArbitration(2);
  const { room, pilots } = setup;
  await publish(setup);
  pilots[0].ws.terminate();
  await until(() => room.match.dealerDisconnected, 'dealer dropped');
  pilots[1].send({ t: 'guess', text: 'definitely wrong' });
  await until(() => room.match.guessed.size === 1, 'guess');
  assert.equal(room.match.round, 1);
  await pilots[0].open();
  await until(() => room.match?.round === 2, 'round advanced after dealer reconnect');
  await closeAll(pilots, setup.code);
});

test('arbitration ends when no guesser remains', async () => {
  const setup = await startArbitration(2);
  const { room, pilots } = setup;
  await publish(setup);
  pilots[1].send({ t: 'leave' });
  await until(() => room.match === null && room.phase === 'between_matches', 'match ended');
  await closeAll(pilots, setup.code);
});

test('a leaver does not reset or block the arbitration ready check', async () => {
  const setup = await startArbitration(3);
  const { room, pilots } = setup;
  room.match.round = 6;
  await publish(setup);
  pilots[1].send({ t: 'guess', text: 'definitely wrong' });
  pilots[2].send({ t: 'guess', text: 'definitely wrong' });
  await until(() => room.match?.phase === 'reveal', 'reveal');
  pilots[0].send({ t: 'prepare' });
  pilots[1].send({ t: 'prepare' });
  await until(() => room.match.prepared.size === 2, 'two prepared');
  pilots[2].send({ t: 'leave' });
  const matchId = room.match.id;
  await until(() => room.match && room.match.id !== matchId, 'next dealer stint');
  await closeAll(pilots, setup.code);
});

// --- H3 / H4: loading is exclusive and cancellable ---------------------------

test('starting twice creates a single arbitration match', async () => {
  const { pilots, room, code } = await makeRoom(2);
  const release = holdUpstream();
  pilots[0].send({ t: 'start', gameplay: 'arbitration', settings: {} });
  pilots[0].send({ t: 'start', gameplay: 'arbitration', settings: {} });
  await wait(60);
  assert.equal(room.phase, 'playing', 'the room is reserved while the target loads');
  release();
  await until(() => room.match, 'match');
  await wait(60);
  assert.equal(pilots[1].count('start'), 1);
  await closeAll(pilots, code);
});

test('an arbitration dealer who leaves while loading is replaced', async () => {
  const { pilots, room, code } = await makeRoom(3);
  const release = holdUpstream();
  pilots[0].send({ t: 'start', gameplay: 'arbitration', settings: {} });
  await wait(40);
  pilots[0].send({ t: 'leave' });
  await until(() => !room.players.has(pilots[0].id), 'left');
  release();
  await until(() => room.match, 'match');
  assert.ok(room.players.has(room.match.dealerId), 'the dealer is still in the room');
  assert.equal(room.match.dealerId, pilots[1].id, 'the next pilot in the dealer order deals');
  assert.equal(room.match.nonDealerIds.includes(room.match.dealerId), false);
  await closeAll(pilots, code);
});

test('ending while a target loads cancels it', async () => {
  const { pilots, room, code } = await makeRoom(2);
  const release = holdUpstream();
  pilots[0].send({ t: 'start', gameplay: 'arbitration', settings: {} });
  await wait(40);
  pilots[0].send({ t: 'end' });
  await until(() => room.phase === 'between_matches', 'cancelled');
  release();
  await wait(80);
  assert.equal(room.match, null, 'the late target is discarded');
  assert.equal(pilots[1].count('start'), 0);
  await closeAll(pilots, code);
});

test('a stale endless load neither broadcasts nor breaks a newer session', async () => {
  const { pilots, room, code } = await makeRoom(2);
  const release = holdUpstream();
  pilots[0].send({ t: 'start', gameplay: 'standard', settings: {} });
  await until(() => room.match, 'first session');
  const first = room.match.id;
  pilots[0].send({ t: 'end' });
  await until(() => room.match === null, 'ended');
  pilots[0].send({ t: 'start', gameplay: 'standard', settings: {} });
  await until(() => room.match && room.match.id !== first, 'second session');
  release();
  await until(() => pilots[1].last('endlessPrepare'), 'prepare');
  await wait(60);
  assert.equal(pilots[1].count('endlessPrepare'), 1);
  assert.equal(room.phase, 'playing');
  await closeAll(pilots, code);
});

test('repeated ready-for-next messages load one round', async () => {
  const { pilots, room, code } = await startEndless(2, 'standard');
  await readyAll({ pilots, room });
  await until(() => room.match.phase === 'playing', 'playing', 5000);
  for (const pilot of pilots) {
    loseRound(pilot, room);
  }
  await until(() => room.match.phase === 'finished', 'finished');
  const release = holdUpstream();
  pilots[0].send({ t: 'prepare' });
  for (let i = 0; i < 4; i += 1) pilots[1].send({ t: 'prepare' });
  await wait(60);
  release();
  await until(() => room.match.roundNo === 2, 'round two');
  await wait(80);
  assert.equal(pilots[0].count('endlessPrepare'), 2);
  await closeAll(pilots, code);
});

// --- H5: there is always a usable owner --------------------------------------

test('joining an abandoned room makes the newcomer its owner', async () => {
  const { pilots, room, code } = await makeRoom(1);
  pilots[0].send({ t: 'leave' });
  await until(() => room.players.size === 0, 'empty');
  const next = await Pilot.create('Newcomer');
  next.code = code;
  next.id = (await next.post(`/api/v1/rooms/${code}/join`)).body.playerId;
  await next.open();
  assert.equal(room.ownerId, next.id);
  await closeAll([...pilots, next], code);
});

test('a host who never connects is replaced after the grace', async () => {
  const { pilots, room, code } = await makeRoom(2, { connect: false });
  await pilots[1].open();
  await until(() => room.ownerId === pilots[1].id, 'owner moved');
  assert.equal(room.players.has(pilots[0].id), false);
  await closeAll(pilots, code);
});

// --- H6: one live connection per player ---------------------------------------

test('a second connection replaces the first one', async () => {
  const { pilots, room, code } = await makeRoom(2);
  const old = pilots[1].ws;
  await pilots[1].open();
  assert.equal(await old.closed, 4001);
  await wait(30);
  const player = room.players.get(pilots[1].id);
  assert.equal(player.connected, true, 'closing the old socket does not drop the player');
  await closeAll(pilots, code);
});

test('a removed player cannot act through a lingering socket', async () => {
  const { pilots, room, code } = await makeRoom(2);
  const player = room.players.get(pilots[1].id);
  player.removed = true;
  pilots[1].send({ t: 'chat', id: 'x', text: 'ghost' });
  await wait(60);
  assert.equal(pilots[0].count('chat'), 0);
  player.removed = false;
  await closeAll(pilots, code);
});

// --- H7: reconnects resume the right phase ------------------------------------

test('reconnecting while the target loads waits for it', async () => {
  const { pilots, room, code } = await makeRoom(2);
  const release = holdUpstream();
  pilots[0].send({ t: 'start', gameplay: 'standard', settings: {} });
  await until(() => room.match, 'session');
  pilots[1].ws.terminate();
  await wait(30);
  const ws = await pilots[1].open();
  await wait(40);
  assert.equal(ws.log.some((message) => message.t === 'endlessPrepare'), false, 'no empty target is sent');
  release();
  await until(() => ws.log.some((message) => message.t === 'endlessPrepare' && message.roundId), 'prepare');
  await closeAll(pilots, code);
});

test('reconnecting after submitting or after the round does not restart it', async () => {
  const { pilots, room, code } = await startEndless(2, 'standard');
  await readyAll({ pilots, room });
  await until(() => room.match.phase === 'playing', 'playing', 5000);
  loseRound(pilots[1], room);
  await until(() => room.match.results.length === 1, 'submitted');
  pilots[1].ws.terminate();
  await wait(30);
  let ws = await pilots[1].open();
  await wait(60);
  assert.equal(ws.log.find((message) => message.t === 'endlessPrepare')?.submitted?.status, 'lost');
  assert.equal(ws.log.some((message) => message.t === 'endlessStart'), false);
  loseRound(pilots[0], room);
  await until(() => room.match.phase === 'finished', 'finished');
  pilots[1].ws.terminate();
  await wait(30);
  ws = await pilots[1].open();
  await wait(60);
  assert.equal(ws.log.some((message) => message.t === 'endlessStart'), false);
  assert.equal(ws.log.find((message) => message.t === 'endlessRoundResult')?.result?.roundId, room.match.roundId);
  await closeAll(pilots, code);
});

// --- M1: heartbeat ------------------------------------------------------------

test('idle sockets are pinged and dead ones are dropped', async () => {
  const { pilots, room, code } = await makeRoom(2);
  let pings = 0;
  pilots[0].ws.on('ping', () => { pings += 1; });
  await until(() => pings >= 3, 'pings');
  assert.equal(room.players.get(pilots[0].id).connected, true);
  // Stop answering: the client no longer reads from the network.
  pilots[1].ws.pong = () => {};
  pilots[1].ws._autoPong = false;
  await until(() => !room.players.get(pilots[1].id)?.connected, 'dead socket dropped');
  await closeAll(pilots, code);
});

// --- M2 / M3: limits ----------------------------------------------------------

test('repeated wrong passwords are limited', async () => {
  const host = await Pilot.create('Locked');
  const guest = await Pilot.create('Guesser');
  const other = await Pilot.create('Friend');
  const { code } = (await host.post('/api/v1/rooms', { password: 'secret' })).body;
  const statuses = [];
  for (let i = 0; i < 12; i += 1) statuses.push((await guest.post(`/api/v1/rooms/${code}/join`, { password: `no${i}` })).status);
  assert.equal(statuses[0], 403);
  assert.equal(statuses.at(-1), 429);
  assert.equal((await guest.post(`/api/v1/rooms/${code}/join`, { password: 'secret' })).status, 429);
  assert.equal((await other.post(`/api/v1/rooms/${code}/join`, { password: 'secret' })).status, 200);
  await closeAll([], code);
});

test('seated players rejoin without the password and empty ones are not counted', async (t) => {
  // Nobody connects here and password hashing is slow on CI: keep the seats meanwhile.
  config.roomReconnectGraceMs = 60000;
  t.after(() => { config.roomReconnectGraceMs = GRACE; });
  const host = await Pilot.create('Keeper');
  const guest = await Pilot.create('Sitter');
  const { code } = (await host.post('/api/v1/rooms', { password: 'secret' })).body;
  const join = async (pilot, password) => (await pilot.post(`/api/v1/rooms/${code}/join`, password == null ? {} : { password })).status;
  for (let i = 0; i < 12; i += 1) assert.equal(await join(guest), 403, 'an invite link tries without a password first');
  for (let i = 0; i < 7; i += 1) assert.equal(await join(guest, 'wrong'), 403);
  assert.equal(await join(guest, 'secret'), 200);
  assert.equal(await join(guest), 200, 'the seat is kept');
  assert.equal(await join(host), 200);
  // A success starts the count again.
  const { code: second } = (await host.post('/api/v1/rooms', { password: 'other' })).body;
  for (let i = 0; i < 7; i += 1) {
    assert.equal((await guest.post(`/api/v1/rooms/${second}/join`, { password: 'wrong' })).status, 403);
  }
  assert.equal((await guest.post(`/api/v1/rooms/${second}/join`, { password: 'other' })).status, 200);
  await closeAll([], code);
  await closeAll([], second);
});

test('only players of a room can read its state', async () => {
  const { pilots, code } = await makeRoom(2);
  const outsider = await Pilot.create('Outsider');
  const read = async (pilot) => (await app.inject({ method: 'GET', url: `/api/v1/rooms/${code}`, headers: { cookie: pilot.cookie } }));
  assert.equal((await read(pilots[1])).statusCode, 200);
  const denied = await read(outsider);
  assert.deepEqual([denied.statusCode, JSON.parse(denied.body)], [404, { error: 'room-not-found' }]);
  await closeAll(pilots, code);
});

test('scores cannot be reset during a match', async () => {
  const { pilots, room, code } = await makeRoom(2);
  room.players.get(pilots[0].id).score = 7;
  pilots[0].send({ t: 'reset' });
  await until(() => room.players.get(pilots[0].id).score === 0, 'reset in the lobby');
  pilots[0].send({ t: 'start', gameplay: 'standard', settings: {} });
  await until(() => room.match, 'match');
  room.players.get(pilots[0].id).score = 7;
  pilots[0].send({ t: 'reset' });
  await wait(60);
  assert.equal(room.players.get(pilots[0].id).score, 7);
  await closeAll(pilots, code);
});

test('message floods are ignored without dropping normal use', async () => {
  const { pilots, room, code } = await makeRoom(2);
  const before = pilots[1].count('room');
  for (let i = 0; i < 600; i += 1) pilots[0].send({ t: 'settings', gameplay: 'standard', settings: {} });
  await wait(300);
  const received = pilots[1].count('room') - before;
  assert.ok(received < 200, `broadcasts stay bounded (${received})`);
  assert.equal(room.players.get(pilots[0].id).connected, true);
  await closeAll(pilots, code);
});

// --- M4: timed rooms keep their ready step ------------------------------------

test('a leaver during timed loading does not skip the ready step', async () => {
  const { pilots, room, code } = await startEndless(3, 'timed');
  pilots[0].send({ t: 'ready', roundId: room.match.roundId });
  pilots[1].send({ t: 'ready', roundId: room.match.roundId });
  await until(() => room.match.ready.size === 2, 'two ready');
  pilots[2].send({ t: 'leave' });
  await until(() => room.match.phase !== 'loading', 'left loading');
  assert.equal(room.match.phase, 'ready');
  await until(() => pilots[0].last('endlessLoaded'), 'loaded message');
  await closeAll(pilots, code);
});

test('a leaver does not block players who are ready for the next round', async () => {
  const { pilots, room, code } = await startEndless(3, 'standard');
  await readyAll({ pilots, room });
  await until(() => room.match.phase === 'playing', 'playing', 5000);
  for (const pilot of pilots) loseRound(pilot, room);
  await until(() => room.match.phase === 'finished', 'finished');
  pilots[0].send({ t: 'prepare' });
  pilots[1].send({ t: 'prepare' });
  await until(() => room.match.prepared.size === 2, 'two prepared');
  pilots[2].send({ t: 'leave' });
  await until(() => room.match?.roundNo === 2, 'next round');
  await closeAll(pilots, code);
});

test('a failed target returns the room to the lobby phase', async () => {
  const { pilots, room, code } = await makeRoom(2);
  failNext = true;
  pilots[0].send({ t: 'start', gameplay: 'arbitration', settings: {} });
  await until(() => pilots[0].last('error')?.code === 'target', 'error', 15000);
  assert.equal(room.phase, 'between_matches');
  failNext = false;
  await closeAll(pilots, code);
});

const fitted = (killmail) => killmail.victim.items.some((item) => item.flag !== 5);

test('the host room setting keeps empty hulls out of race rounds', async () => {
  const { pilots, room, code } = await makeRoom(2);
  assert.equal(room.settings.allowEmpty, true, 'empty hulls are allowed by default');
  upstreamEmpty = 'mixed';
  try {
    for (let round = 0; round < 4; round += 1) {
      resetUpstream();
      pilots[0].send({ t: 'start', gameplay: 'standard', settings: { allowEmpty: false } });
      await until(() => room.match?.target, 'target');
      assert.equal(room.settings.allowEmpty, false);
      assert.equal(pilots[1].last('room').room.settings.allowEmpty, false, 'the setting reaches everyone');
      assert.equal(fitted(room.match.target.killmail), true);
      pilots[0].send({ t: 'end' });
      await until(() => room.match === null, 'ended');
    }
    // Only empty hulls: the round fails instead of using one.
    upstreamEmpty = 'empty';
    resetUpstream();
    pilots[0].send({ t: 'start', gameplay: 'standard', settings: { allowEmpty: false } });
    await until(() => pilots[0].last('error')?.code === 'target', 'target error', 15000);
    assert.equal(room.phase, 'between_matches');
    // Allowed again: empty hulls are valid targets.
    resetUpstream();
    pilots[0].send({ t: 'start', gameplay: 'standard', settings: { allowEmpty: true } });
    await until(() => room.match?.target, 'empty target');
    assert.equal(fitted(room.match.target.killmail), false);
    // A non-boolean value cannot change the setting.
    pilots[0].send({ t: 'end' });
    await until(() => room.match === null, 'ended again');
    pilots[0].send({ t: 'settings', gameplay: 'standard', settings: { allowEmpty: 'no' } });
    await wait(60);
    assert.equal(room.settings.allowEmpty, true);
  } finally {
    upstreamEmpty = null;
    resetUpstream();
  }
  await closeAll(pilots, code);
});

test('only the host can change the empty hull setting', async () => {
  const { pilots, room, code } = await makeRoom(2);
  pilots[1].send({ t: 'settings', gameplay: 'standard', settings: { allowEmpty: false } });
  await wait(80);
  assert.equal(room.settings.allowEmpty, true);
  await closeAll(pilots, code);
});

test('arbitration never deals an empty hull when the room turned them off', async () => {
  const { pilots, room, code } = await makeRoom(2);
  upstreamEmpty = 'empty';
  try {
    resetUpstream();
    pilots[0].send({ t: 'start', gameplay: 'arbitration', settings: { allowEmpty: false } });
    await until(() => pilots[0].last('error')?.code === 'target', 'target error', 15000);
    assert.equal(room.match, null);
    resetUpstream();
    pilots[0].send({ t: 'start', gameplay: 'arbitration', settings: { allowEmpty: true } });
    await until(() => room.match?.target, 'empty hull allowed', 15000);
  } finally {
    upstreamEmpty = null;
    resetUpstream();
  }
  await closeAll(pilots, code);
});

const COUNTER_NAMES = ['won', 'lost', 'abandoned', 'won_guesses_sum', 'won_ms_sum'];

function difficultyNow(match, gameplay) {
  const row = db.prepare('SELECT * FROM kill_difficulty WHERE kill_id = ? AND gameplay = ?')
    .get(Number(match.target.killId), gameplay) || {};
  return Object.fromEntries(COUNTER_NAMES.map((name) => [name, Number(row[name]) || 0]));
}

const difficultyDelta = (before, after) => Object.fromEntries(COUNTER_NAMES.map((name) => [name, after[name] - before[name]]));

test('race rounds add anonymous difficulty counters when the round ends', async () => {
  const { pilots, room, code } = await playing(3, 'standard');
  const { target } = room.match;
  const before = difficultyNow(room.match, 'standard');
  const [wrong] = wrongShips(room);
  pilots[2].send({ t: 'raceGuess', roundId: room.match.roundId, shipId: wrong });
  await until(() => pilots[2].last('raceGuesses')?.guesses?.length === 1, 'first guess');
  pilots[2].send({ t: 'leave' });
  await until(() => room.match.results.some((result) => result.forfeit), 'forfeit');
  pilots[0].send({ t: 'raceGuess', roundId: room.match.roundId, shipId: wrong });
  pilots[0].send({ t: 'raceGuess', roundId: room.match.roundId, shipId: target.shipId });
  loseRound(pilots[1], room);
  await until(() => room.match.phase === 'finished', 'finished');
  assert.deepEqual(difficultyDelta(before, difficultyNow(room.match, 'standard')), {
    won: 1, lost: 1, abandoned: 1, won_guesses_sum: 2, won_ms_sum: 0,
  });
  await closeAll(pilots, code);
});

test('a race player who never guessed or gave up a timed round is counted accordingly', async () => {
  const standard = await playing(3, 'standard');
  const standardBefore = difficultyNow(standard.room.match, 'standard');
  standard.pilots[2].send({ t: 'leave' });
  await until(() => standard.room.match.results.some((result) => result.forfeit), 'forfeit');
  standard.pilots[0].send({ t: 'raceGuess', roundId: standard.room.match.roundId, shipId: standard.room.match.target.shipId });
  loseRound(standard.pilots[1], standard.room);
  await until(() => standard.room.match.phase === 'finished', 'finished');
  assert.deepEqual(difficultyDelta(standardBefore, difficultyNow(standard.room.match, 'standard')), {
    won: 1, lost: 1, abandoned: 0, won_guesses_sum: 1, won_ms_sum: 0,
  }, 'a leaver without a guess tells nothing');
  await closeAll(standard.pilots, standard.code);

  const timed = await playing(2, 'timed');
  const timedBefore = difficultyNow(timed.room.match, 'timed');
  timed.pilots[1].send({ t: 'raceResult', roundId: timed.room.match.roundId, status: 'lost' });
  await until(() => timed.room.match.results.length === 1, 'gave up');
  timed.pilots[0].send({ t: 'raceResult', roundId: timed.room.match.roundId, status: 'lost' });
  await until(() => timed.room.match.phase === 'finished', 'finished');
  assert.deepEqual(difficultyDelta(timedBefore, difficultyNow(timed.room.match, 'timed')), {
    won: 0, lost: 2, abandoned: 0, won_guesses_sum: 0, won_ms_sum: 0,
  });
  await closeAll(timed.pilots, timed.code);
});

test('an arbitration stint counts solvers and the rest as players, and only once guessing began', async () => {
  const quiet = await startArbitration(2);
  await publish(quiet);
  const quietMatch = quiet.room.match;
  const quietBefore = difficultyNow(quietMatch, 'arbitration');
  quiet.pilots[0].send({ t: 'end' });
  await until(() => quiet.room.match === null, 'ended');
  assert.deepEqual(difficultyNow(quietMatch, 'arbitration'), quietBefore, 'nobody guessed');
  await closeAll(quiet.pilots, quiet.code);

  const setup = await startArbitration(3);
  const { room, pilots } = setup;
  await publish(setup);
  const match = room.match;
  const before = difficultyNow(match, 'arbitration');
  pilots[1].send({ t: 'guess', text: answerText(match) });
  pilots[2].send({ t: 'guess', text: 'definitely wrong' });
  await until(() => room.match?.round === 2, 'round settled');
  pilots[0].send({ t: 'end' });
  await until(() => room.match === null, 'ended');
  assert.deepEqual(difficultyDelta(before, difficultyNow(match, 'arbitration')), {
    won: 1, lost: 1, abandoned: 0, won_guesses_sum: 0, won_ms_sum: 0,
  });
  await closeAll(pilots, setup.code);
});

test.after(async () => {
  globalThis.fetch = realFetch;
  await app.close();
  db.close();
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.rmSync(`${dbFile}${suffix}`, { force: true }); } catch {}
  }
});

test('a room plays each killmail once, in race rounds and in arbitration', async () => {
  const savedShips = config.catalogShips;
  const { pilots, room, code } = await makeRoom(2);
  config.catalogShips = [{ id: 587, groupID: 25 }];
  upstreamFixed = 3;
  try {
    resetUpstream();
    const seen = [];
    for (let round = 0; round < 3; round += 1) {
      pilots[0].send({ t: 'start', gameplay: 'standard', settings: {} });
      await until(() => room.match?.target, `target ${round}`);
      seen.push(room.match.target.killId);
      pilots[0].send({ t: 'end' });
      await until(() => room.match === null, `ended ${round}`);
    }
    assert.equal(new Set(seen).size, 3, `three different killmails: ${seen}`);
    // All three are used up: the hull is the same, the killmails are not.
    pilots[0].send({ t: 'start', gameplay: 'standard', settings: {} });
    await until(() => pilots[0].last('error')?.code === 'target', 'no fourth killmail', 15000);
    assert.equal(room.phase, 'between_matches');
    // Arbitration draws from the same room history.
    resetUpstream();
    upstreamFixed = 4;
    pilots[0].send({ t: 'start', gameplay: 'arbitration', settings: {} });
    await until(() => room.match?.target, 'arbitration target');
    assert.equal(seen.includes(room.match.target.killId), false, 'arbitration skips what the room played');
    assert.equal(room.usedKillIds.has(room.match.target.killId), true);
  } finally {
    upstreamFixed = 0;
    config.catalogShips = savedShips;
    resetUpstream();
  }
  await closeAll(pilots, code);
});

// A restart: sockets are gone, the snapshots are written, memory is empty.
async function restartService(pilots, codes) {
  for (const pilot of pilots) pilot.ws?.terminate();
  await wait(50);
  for (const room of ROOMS.values()) {
    clearTimeout(room.match?.startTimer);
    clearTimeout(room.match?.roundTimer);
    for (const player of room.players.values()) clearTimeout(player.reconnectTimer);
  }
  flushRooms();
  ROOMS.clear();
  // Rows of rooms other tests left behind are not part of this restart.
  for (const { code } of db.prepare('SELECT code FROM rooms').all()) {
    if (!codes.includes(code)) db.prepare('DELETE FROM rooms WHERE code = ?').run(code);
  }
}

function closeCodeOf(url, cookie) {
  const ws = new WebSocket(url, { headers: { Cookie: cookie } });
  return new Promise((resolve, reject) => {
    ws.once('close', (code, reason) => resolve({ code, reason: String(reason) }));
    ws.once('error', reject);
  });
}

test('rooms and seats come back after a restart as a lobby, behind the same password', async () => {
  const host = await Pilot.create('Host');
  const guest = await Pilot.create('Guest');
  const outsider = await Pilot.create('Outsider');
  const created = (await host.post('/api/v1/rooms', { password: 'secret' })).body;
  host.code = created.code;
  host.id = created.playerId;
  guest.code = created.code;
  guest.id = (await guest.post(`/api/v1/rooms/${created.code}/join`, { password: 'secret' })).body.playerId;
  await host.open();
  await guest.open();
  ROOMS.get(created.code).players.get(guest.id).score = 7;
  await restartService([host, guest], [created.code]);
  assert.equal(ROOMS.size, 0);
  const restored = restoreRooms();
  assert.equal(restored, 1);
  const room = ROOMS.get(created.code);
  assert.equal(room.phase, 'lobby');
  assert.equal(room.match, null);
  assert.equal(room.bigRound, null);
  assert.equal(room.ownerId, host.id);
  assert.equal(room.players.size, 2);
  assert.equal(room.players.get(guest.id).score, 7);
  assert.ok([...room.players.values()].every((player) => !player.connected && player.ws === null && player.spectator === false));
  // The password still counts: a stranger needs it, a seated player does not.
  assert.equal((await outsider.post(`/api/v1/rooms/${created.code}/join`, { password: 'wrong' })).status, 403);
  assert.equal((await outsider.post(`/api/v1/rooms/${created.code}/join`, { password: 'secret' })).status, 200);
  // Nothing private reaches a client.
  const view = await app.inject({ method: 'GET', url: `/api/v1/rooms/${created.code}`, headers: { cookie: host.cookie } });
  assert.equal(view.statusCode, 200);
  assert.doesNotMatch(view.body, /nameKey|passwordHash/);
  for (const player of room.players.values()) clearTimeout(player.reconnectTimer);
  ROOMS.delete(created.code);
});

test('a restored seat reconnects only for its own pilot', async () => {
  const host = await Pilot.create('Host');
  const other = await Pilot.create('Other');
  const created = (await host.post('/api/v1/rooms')).body;
  host.code = created.code;
  host.id = created.playerId;
  await restartService([], [created.code]);
  restoreRooms();
  const url = `ws://127.0.0.1:${port}/api/v1/rooms/${created.code}/ws?player=${host.id}&v=${PROTOCOL_VERSION}`;
  assert.deepEqual(await closeCodeOf(url, other.cookie), { code: 1008, reason: 'unauthorized' });
  await host.open();
  assert.ok(host.last('welcome'));
  assert.equal(host.last('welcome').selfId, host.id);
  assert.equal(ROOMS.get(created.code).players.get(host.id).connected, true);
  await closeAll([host], created.code);
});

test('a running match is not restored', async () => {
  const setup = await startArbitration(3);
  assert.equal(setup.room.phase, 'playing');
  const { code } = setup;
  await restartService(setup.pilots, [code]);
  restoreRooms();
  const room = ROOMS.get(code);
  assert.equal(room.phase, 'lobby');
  assert.equal(room.match, null);
  assert.equal(room.players.size, 3);
  for (const player of room.players.values()) clearTimeout(player.reconnectTimer);
  ROOMS.delete(code);
});

test('expired rooms and snapshots without sign-in keys are not restored', async () => {
  const host = await Pilot.create('Host');
  const fresh = (await host.post('/api/v1/rooms')).body;
  const old = (await host.post('/api/v1/rooms')).body;
  const legacy = (await host.post('/api/v1/rooms')).body;
  await restartService([], [fresh.code, old.code, legacy.code]);
  db.prepare('UPDATE rooms SET expires_at = ? WHERE code = ?').run(Date.now() - 1000, old.code);
  const row = db.prepare('SELECT state_json FROM rooms WHERE code = ?').get(legacy.code);
  const state = JSON.parse(row.state_json);
  state.players = state.players.map(({ nameKey, ...seat }) => seat);
  db.prepare('UPDATE rooms SET state_json = ? WHERE code = ?').run(JSON.stringify(state), legacy.code);
  db.prepare('INSERT OR REPLACE INTO rooms(code, state_json, updated_at, expires_at) VALUES (?, ?, ?, ?)')
    .run('BROKEN', '{not json', Date.now(), Date.now() + 60_000);
  const warnings = [];
  assert.equal(restoreRooms({ log: { warn: (line) => warnings.push(line) } }), 1);
  assert.deepEqual([...ROOMS.keys()], [fresh.code]);
  assert.equal(warnings.length, 1);
  assert.doesNotMatch(warnings[0], /BROKEN|Host/);
  for (const player of ROOMS.get(fresh.code).players.values()) clearTimeout(player.reconnectTimer);
  ROOMS.clear();
  db.prepare('DELETE FROM rooms WHERE code = ?').run('BROKEN');
});

test('a failing database write neither stops the room nor the later snapshots', async () => {
  const { pilots, room, code } = await makeRoom(2);
  flushRooms();
  const stored = () => JSON.parse(db.prepare('SELECT state_json FROM rooms WHERE code = ?').get(code).state_json).gameplay;
  const warnings = await withoutWrites(async () => {
    pilots[0].send({ t: 'settings', gameplay: 'timed' });
    await until(() => room.gameplay === 'timed', 'settings');
    await wait(400);
  });
  assert.equal(stored(), null, 'nothing was written');
  assert.ok(warnings.some((line) => /room snapshot not written/.test(line)));
  assert.equal(warnings.some((line) => line.includes(code) || line.includes('Pilot') || /\d{4,}/.test(line)), false, 'no room or player in the warning');
  pilots[0].send({ t: 'settings', gameplay: 'audit' });
  await until(() => stored() === 'audit', 'the next change is stored again');
  await closeAll(pilots, code);
});

test('one room that cannot be written does not keep the others from being saved', async () => {
  const bad = await makeRoom(1);
  const good = await makeRoom(1);
  flushRooms();
  bad.pilots[0].send({ t: 'settings', gameplay: 'timed' });
  await until(() => bad.room.gameplay === 'timed', 'first room');
  good.pilots[0].send({ t: 'settings', gameplay: 'timed' });
  await until(() => good.room.gameplay === 'timed', 'second room');
  bad.room.passwordHash = 1n; // cannot be serialized
  const quiet = console.warn;
  console.warn = () => {};
  try {
    flushRooms();
  } finally {
    console.warn = quiet;
    bad.room.passwordHash = '';
  }
  assert.equal(JSON.parse(db.prepare('SELECT state_json FROM rooms WHERE code = ?').get(good.code).state_json).gameplay, 'timed');
  await closeAll(bad.pilots, bad.code);
  await closeAll(good.pilots, good.code);
});
