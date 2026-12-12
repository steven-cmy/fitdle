// Experiment: probes the points of the Discord Activity login plan that only a real client can answer.
const $ = (id) => document.getElementById(id);
const API = '/api/v1/activity-debug';
const R = { notes: {} };
const logLines = [];
const t0 = Date.now();
const at = () => ((Date.now() - t0) / 1000).toFixed(1);
const mask = (value) => (value ? `...${String(value).slice(-4)}` : '-');
const show = (id, value) => { $(id).textContent = typeof value === 'string' ? value : JSON.stringify(value, null, 1); };
const refresh = () => { $('summary').value = JSON.stringify(R); };
function log(message) {
  logLines.push(`${at()}s ${message}`);
  $('log').textContent = logLines.slice(-60).join('\n');
}
const api = async (path, init = {}) => {
  const started = performance.now();
  try {
    const response = await fetch(`${API}${path}`, init);
    const body = await response.json().catch(() => null);
    return { status: response.status, body, ms: Math.round(performance.now() - started) };
  } catch (error) {
    return { status: 0, body: null, error: String(error?.message || error), ms: Math.round(performance.now() - started) };
  }
};
const post = (path, body, headers = {}) => api(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const probe = () => `fitdle-debug-${crypto.randomUUID().replaceAll('-', '')}`;

// Discord's SDK answers to the origin in document.referrer; after a reload inside the frame that is this page.
const handshakeInfo = { framed: window.parent !== window, params: [...new URLSearchParams(location.search).keys()], referrerOrigin: '', referrerOverridden: false };
if (document.referrer) {
  handshakeInfo.referrerOrigin = new URL(document.referrer).origin === location.origin ? 'self' : 'other';
  if (handshakeInfo.referrerOrigin === 'self') {
    Object.defineProperty(document, 'referrer', { configurable: true, get: () => '' });
    handshakeInfo.referrerOverridden = true;
  }
}

const clientId = /^(\d+)\.discordsays\.com$/i.exec(location.hostname)?.[1] || '';
let sdk = null;
let sdkError = '';
let sdkWaitMs = 0;
let lateReadyMs = 0;
let authorizedUserId = '';
const nav = performance.getEntriesByType('navigation')[0];
function renderEnv() {
  R.env = {
    sdk: Boolean(sdk) && !sdkError, sdkError, waitMs: sdkWaitMs, lateReadyMs, platform: sdk?.platform || '-', instance: mask(sdk?.instanceId),
    channel: mask(sdk?.channelId), guild: mask(sdk?.guildId), navigation: nav?.type || '-', ...handshakeInfo,
  };
  $('env').textContent = `SDK: ${R.env.sdk ? `ready after ${lateReadyMs || sdkWaitMs} ms` : `no (${sdkError || 'not inside Discord'})`}  platform: ${R.env.platform}\ninstance ${R.env.instance}  channel ${R.env.channel}  guild ${R.env.guild}\nhost ${location.host}\nframed ${handshakeInfo.framed}  referrer ${handshakeInfo.referrerOrigin || 'none'}${handshakeInfo.referrerOverridden ? ' (cleared)' : ''}  params ${handshakeInfo.params.join(',') || 'none'}  navigation ${R.env.navigation}`;
  refresh();
}
async function handshake() {
  sdk = null; sdkError = ''; sdkWaitMs = 0; lateReadyMs = 0;
  if (!clientId) return;
  const started = performance.now();
  try {
    const { DiscordSDK } = await import('/vendor/discord-sdk/embedded-app-sdk.js');
    sdk = new DiscordSDK(clientId, { disableConsoleLogOverride: true });
    const ready = sdk.ready();
    // Not given up for good: a late answer still turns the SDK on.
    ready.then(() => { if (sdkError) { sdkError = ''; lateReadyMs = Math.round(performance.now() - started); renderEnv(); } }, () => {});
    await Promise.race([ready, new Promise((_, reject) => setTimeout(() => reject(new Error('ready timeout 20s')), 20000))]);
  } catch (error) {
    sdkError = String(error?.message || error);
  }
  sdkWaitMs = Math.round(performance.now() - started);
}
await handshake();
renderEnv();
$('rehandshake').onclick = async () => { $('env').textContent = '握手中…'; await handshake(); renderEnv(); };
const needSdk = (id) => { if (sdk && !sdkError) return true; show(id, 'SDK 不可用（不在 Discord 里，或握手失败）'); return false; };

// 1
let authorizeRuns = 0;
$('b1').onclick = async () => {
  if (!needSdk('o1')) return;
  authorizeRuns += 1;
  const started = performance.now();
  const entry = { run: authorizeRuns };
  try {
    const { code } = await sdk.commands.authorize({ client_id: clientId, response_type: 'code', state: '', prompt: 'none', scope: ['identify'] });
    entry.ms = Math.round(performance.now() - started);
    entry.codeLength = code?.length || 0;
    const exchange = await post('/exchange', { code });
    entry.exchange = { status: exchange.status, error: exchange.body?.error, step: exchange.body?.step, discordStatus: exchange.body?.status };
    if (exchange.body?.userId) { authorizedUserId = exchange.body.userId; entry.user = mask(authorizedUserId); }
  } catch (error) {
    entry.ms = Math.round(performance.now() - started);
    entry.error = String(error?.message || error);
  }
  (R.p1 ||= []).push(entry);
  show('o1', R.p1); refresh();
};

// 2 and 3
let polling = null;
$('b2').onclick = async () => {
  const link = await post('/link', {});
  if (!link.body?.loginUrl) { show('o2', { error: 'link', status: link.status }); return; }
  const entry = { startedAt: at(), events: [], ticks: [] };
  R.p2 = entry;
  let reloaded = false;
  try { sessionStorage.setItem('dbg-p2', String(Date.now())); } catch { /* storage may be blocked */ }
  if (needSdk('o2')) {
    const started = performance.now();
    try {
      const result = await sdk.commands.openExternalLink({ url: link.body.loginUrl });
      entry.opened = result === undefined ? 'undefined' : result;
    } catch (error) { entry.openError = String(error?.message || error); }
    entry.openMs = Math.round(performance.now() - started);
  } else {
    window.open(link.body.loginUrl, '_blank');
    entry.opened = 'window.open (local)';
  }
  clearInterval(polling);
  let last = performance.now();
  entry.maxGapMs = 0; entry.slowGaps = 0; entry.polls = 0;
  polling = setInterval(async () => {
    const now = performance.now();
    const gap = Math.round(now - last);
    last = now;
    entry.maxGapMs = Math.max(entry.maxGapMs, gap);
    if (gap > 4500) { entry.slowGaps += 1; entry.events.push(`${at()}s gap ${gap}ms`); }
    const reply = await api(`/link/${link.body.linkId}`, { headers: { authorization: `Bearer ${link.body.pollSecret}` } });
    entry.polls += 1;
    entry.lastStatus = reply.body?.status || `http ${reply.status}`;
    entry.serverPolls = reply.body?.polls;
    if (reply.body?.status === 'done' && !entry.doneAt) {
      entry.doneAt = at();
      entry.delayAfterDoneMs = reply.body.doneAt ? Date.now() - reply.body.doneAt : null;
      clearInterval(polling);
    }
    show('o2', entry); refresh();
  }, 2000);
  show('o2', entry); refresh();
};
for (const type of ['visibilitychange', 'pagehide', 'pageshow', 'freeze', 'resume', 'focus', 'blur']) {
  const target = type === 'visibilitychange' ? document : window;
  target.addEventListener(type, () => {
    const text = `${type}${type === 'visibilitychange' ? ` ${document.visibilityState}` : ''}`;
    log(text);
    if (R.p2?.events) { R.p2.events.push(`${at()}s ${text}`); if (R.p2.events.length > 40) R.p2.events.shift(); refresh(); }
  });
}

// 4
$('b4').onclick = async () => {
  const token = probe();
  const get = await api(`/echo?probe=${token}`, { headers: { authorization: `Bearer ${token}`, 'x-fitdle-probe': 'yes' } });
  const send = await post('/echo', { probe: token }, { authorization: `Bearer ${token}`, 'x-fitdle-probe': 'yes' });
  const summary = (reply) => ({ http: reply.status, headerPresent: reply.body?.headerPresent, headerMatchesProbe: reply.body?.headerMatchesProbe,
    bodyProbeReceived: reply.body?.bodyProbeReceived, customHeader: reply.body?.headerNames?.includes('x-fitdle-probe'), cookie: reply.body?.cookiePresent, error: reply.error });
  R.p4 = { get: summary(get), post: summary(send), headerNames: get.body?.headerNames };
  show('o4', R.p4); refresh();
};

// 5
let socket = null;
$('b5').onclick = () => {
  if (socket) socket.close();
  const token = probe();
  const entry = { startedAt: at(), ticks: 0, rtt: [] };
  R.p5 = entry;
  const opened = performance.now();
  socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${API}/ws`);
  let pings = 0;
  let pinger = null;
  const sentAt = new Map();
  socket.onopen = () => { entry.openMs = Math.round(performance.now() - opened); socket.send(JSON.stringify({ t: 'auth', token })); };
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.t === 'ok') {
      entry.authOkMs = Math.round(performance.now() - opened);
      pinger = setInterval(() => { pings += 1; sentAt.set(pings, performance.now()); socket.send(JSON.stringify({ t: 'ping', n: pings })); }, 20000);
    }
    if (message.t === 'tick') entry.ticks += 1;
    if (message.t === 'pong') { entry.rtt.push(Math.round(performance.now() - sentAt.get(message.n))); }
    entry.elapsedS = Math.round((performance.now() - opened) / 1000);
    entry.held180 = entry.elapsedS >= 180 && !entry.closed;
    show('o5', entry); refresh();
  };
  const tick = setInterval(() => { entry.elapsedS = Math.round((performance.now() - opened) / 1000); entry.held180 = entry.elapsedS >= 180 && !entry.closed; show('o5', entry); refresh(); }, 5000);
  socket.onerror = () => { entry.error = true; };
  socket.onclose = (event) => {
    clearInterval(pinger); clearInterval(tick);
    entry.closed = { code: event.code, reason: event.reason, afterS: Math.round((performance.now() - opened) / 1000) };
    entry.held180 = entry.closed.afterS >= 180;
    show('o5', entry); refresh();
  };
};

// 6
$('b6').onclick = async () => {
  if (!needSdk('o6')) return;
  const entry = { at: at(), authorizedBefore: Boolean(authorizedUserId) };
  try {
    const result = await sdk.commands.getInstanceConnectedParticipants();
    entry.participants = result?.participants?.length ?? null;
    entry.participantIds = (result?.participants || []).map((p) => String(p.id));
  } catch (error) { entry.participantsError = String(error?.message || error); }
  const reply = await post('/instance', { instanceId: sdk.instanceId, channelId: sdk.channelId, userId: authorizedUserId || undefined, participantIds: entry.participantIds });
  delete entry.participantIds;
  entry.http = reply.status;
  entry.result = reply.body;
  (R.p6 ||= []).push(entry);
  show('o6', R.p6); refresh();
};

// 7
function storage(action) {
  try { return action(); } catch (error) { return `blocked: ${error?.name}`; }
}
function render7() {
  const boots = storage(() => { const n = Number(sessionStorage.getItem('dbg-boots') || 0) + 1; sessionStorage.setItem('dbg-boots', String(n)); return n; });
  R.p7 = { value: storage(() => sessionStorage.getItem('dbg-value')), bootsInThisStorage: boots, navigation: nav?.type || '-', pendingLinkMark: storage(() => sessionStorage.getItem('dbg-p2')) };
  show('o7', R.p7); refresh();
}
render7();
$('b7a').onclick = () => { storage(() => sessionStorage.setItem('dbg-value', `v-${new Date().toISOString().slice(11, 19)}`)); show('o7', { ...R.p7, written: storage(() => sessionStorage.getItem('dbg-value')) }); };
$('b7b').onclick = () => location.reload();

// notes and upload
for (const select of document.querySelectorAll('[data-note]')) select.onchange = () => { R.notes[select.dataset.note] = select.value; refresh(); };
$('upload').onclick = async () => {
  const label = $('label').value;
  if (!label) { $('uploaded').textContent = '先选客户端'; return; }
  const reply = await post('/report', { label, results: R });
  $('uploaded').textContent = reply.status === 200 ? '已上传' : `失败 ${reply.status}`;
};
log('ready');
