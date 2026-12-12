// Guided probe of the Discord Activity login plan. Runs the checks that need no hand on its own,
// asks for one action at a time for the rest, and uploads its result after every step.
const $ = (id) => document.getElementById(id);
const API = '/api/v1/activity-debug';
const WS_HOLD_S = Number(new URLSearchParams(location.search).get('hold')) || 180;
const mask = (value) => (value ? `...${String(value).slice(-4)}` : '-');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const store = {
  get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } },
};
const session = {
  get(key) { try { return sessionStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { sessionStorage.setItem(key, value); return true; } catch { return false; } },
};
const logLines = [];
const t0 = Date.now();
function log(message) {
  logLines.push(`${((Date.now() - t0) / 1000).toFixed(1)}s ${message}`);
  $('log').textContent = logLines.slice(-80).join('\n');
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

// ---- state, kept across a reload and across closing the Activity (localStorage) ----
let S = store.get('dbg-state') || { runId: crypto.randomUUID(), stage: 'idle', R: {} };
const R = () => S.R;
let storageOk = store.set('dbg-probe', 1);
let ws = null;
let authorizedUserId = ''; // never stored or uploaded
function save() { S.R.savedAt = new Date().toISOString(); store.set('dbg-state', S); $('raw').value = JSON.stringify(S.R); }
let sdk = null;
const clientId = /^(\d+)\.discordsays\.com$/i.exec(location.hostname)?.[1] || '';
function clientLabel() {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad|iOS/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'other';
  const browser = /Discord/.test(ua) ? 'Discord app' : /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /Firefox\//.test(ua) ? 'Firefox' : 'other';
  return `${sdk?.platform || 'no-sdk'} / ${os} / ${browser}`;
}
let uploading = Promise.resolve();
function upload() {
  save();
  uploading = uploading.then(() => post('/report', { runId: S.runId, label: clientLabel(), results: { ...S.R, verdicts: verdicts() } }));
}

// ---- handshake ----
const handshakeInfo = { framed: window.parent !== window, params: [...new URLSearchParams(location.search).keys()], referrerOrigin: '', referrerOverridden: false };
if (document.referrer) {
  handshakeInfo.referrerOrigin = new URL(document.referrer).origin === location.origin ? 'self' : 'other';
  if (handshakeInfo.referrerOrigin === 'self') {
    Object.defineProperty(document, 'referrer', { configurable: true, get: () => '' });
    handshakeInfo.referrerOverridden = true;
  }
}
const nav = performance.getEntriesByType('navigation')[0];
async function handshake(timeoutMs = 20000) {
  sdk = null;
  if (!clientId) return { ready: false, error: 'not inside Discord', waitMs: 0 };
  const started = performance.now();
  let error = '';
  try {
    if (globalThis.fitdleActivitySdk) {
      // Opened from the app: it already shook hands, a second handshake would not be answered.
      sdk = globalThis.fitdleActivitySdk;
    } else {
      const { DiscordSDK } = await import('/vendor/discord-sdk/embedded-app-sdk.js');
      sdk = new DiscordSDK(clientId, { disableConsoleLogOverride: true });
    }
    await Promise.race([sdk.ready(), new Promise((_, reject) => setTimeout(() => reject(new Error(`ready timeout ${timeoutMs / 1000}s`)), timeoutMs))]);
  } catch (e) { error = String(e?.message || e); }
  return { ready: !error, error, waitMs: Math.round(performance.now() - started) };
}
const sdkReady = () => Boolean(sdk) && boot.ready;
const boot = await handshake();
const urlParams = new URLSearchParams(location.search);
const launchNow = mask(urlParams.get('launch_id'));
(R().boots ||= []).push({ launch: launchNow, instanceParam: mask(urlParams.get('instance_id')), at: new Date().toISOString(), navigation: nav?.type || '-', ready: boot.ready, waitMs: boot.waitMs, error: boot.error, ...handshakeInfo });
$('env').textContent = `SDK ${boot.ready ? `ready (${boot.waitMs} ms)` : `no (${boot.error})`} · ${clientLabel()} · instance ${mask(sdk?.instanceId)} channel ${mask(sdk?.channelId)} · navigation ${nav?.type} · storage ${storageOk ? 'ok' : 'blocked'}`;

// ---- stage handling after a reload or a reopen ----
if (S.stage === 'reload-pending' && nav?.type === 'reload') {
  const after = { launch: launchNow, ready: boot.ready, waitMs: boot.waitMs, error: boot.error, valueKept: session.get('dbg-value') === R().valueWritten && Boolean(R().valueWritten), paramsKept: handshakeInfo.params.includes('frame_id') };
  if (!boot.ready && clientId) {
    // One more try on a fresh SDK object, in case the first was just late.
    await sleep(2000);
    const again = await handshake(10000);
    after.secondTry = { ready: again.ready, error: again.error };
    boot.ready = again.ready;
  }
  R().reload = after;
  S.stage = 'reopen';
  upload();
} else if (S.stage === 'reopen-pending') {
  R().reopen = { launch: launchNow, sessionValueEmpty: session.get('dbg-value') === null, navigation: nav?.type, ready: boot.ready };
  if (sdkReady()) {
    const found = await post('/instance', { instanceId: sdk.instanceId, channelId: sdk.channelId });
    R().reopen.instanceMask = found.body?.instanceMask || null;
    R().reopen.instanceSame = R().instanceMask ? R().instanceMask === found.body?.instanceMask : null;
  }
  S.stage = 'done';
  upload();
} else if (!['idle', 'done', 'reopen', 'ext-ask', 'reload'].includes(S.stage)) {
  R().interrupted = S.stage;
  S.stage = 'idle';
}

// ---- the checks ----
async function instanceQuery(when) {
  const entry = { when };
  if (!sdkReady()) { entry.skipped = 'no SDK'; (R().p6 ||= []).push(entry); return; }
  const reply = await post('/instance', { instanceId: sdk.instanceId, channelId: sdk.channelId, userId: authorizedUserId || undefined });
  entry.http = reply.status;
  entry.result = reply.body;
  if (when === 'after authorize') {
    const before = R().p6?.find((e) => e.when === 'before authorize');
    entry.listedBeforeAuthorize = before?.result?.usersMasked ? before.result.usersMasked.includes(R().userMask) : null;
  }
  if (reply.body?.instanceMask) { R().instanceMask = reply.body.instanceMask; R().channelMask = reply.body.channelMask; }
  (R().p6 ||= []).push(entry);
}
async function authorizeStep(run) {
  const entry = { run };
  if (!sdkReady()) { entry.skipped = 'no SDK'; (R().p1 ||= []).push(entry); return; }
  const started = performance.now();
  try {
    const { code } = await sdk.commands.authorize({ client_id: clientId, response_type: 'code', state: '', prompt: 'none', scope: ['identify'] });
    entry.ms = Math.round(performance.now() - started);
    const exchange = await post('/exchange', { code });
    entry.exchange = { status: exchange.status, error: exchange.body?.error, step: exchange.body?.step, discordStatus: exchange.body?.status };
    if (exchange.body?.userId) { authorizedUserId = exchange.body.userId; entry.user = mask(authorizedUserId); R().userMask = entry.user; }
  } catch (e) { entry.ms = Math.round(performance.now() - started); Object.assign(entry, errorText(e)); }
  (R().p1 ||= []).push(entry);
}
function errorText(e) {
  let detail = '';
  try { detail = JSON.stringify(e, Object.getOwnPropertyNames(e || {})).slice(0, 300); } catch { /* not serialisable */ }
  return { error: String(e?.message || e), errorCode: e?.code ?? e?.name ?? null, errorDetail: detail.replace(/\d{15,}/g, '[id]') };
}
// A first-time grant: the app must be removed from Discord's authorized apps beforehand.
async function authorizeFirst() {
  const entry = { at: new Date().toISOString() };
  const started = performance.now();
  try {
    const { code } = await sdk.commands.authorize({ client_id: clientId, response_type: 'code', state: '', prompt: 'none', scope: ['identify'] });
    entry.ms = Math.round(performance.now() - started);
    const exchange = await post('/exchange', { code });
    entry.exchange = { status: exchange.status };
  } catch (e) { entry.ms = Math.round(performance.now() - started); Object.assign(entry, errorText(e)); }
  R().p1first = entry;
  S.first = 'asked'; upload(); render();
}
async function echoStep() {
  const token = probe();
  const headers = { authorization: `Bearer ${token}`, 'x-fitdle-probe': 'yes' };
  const get = await api(`/echo?probe=${token}`, { headers });
  const send = await post('/echo', { probe: token }, headers);
  const pick = (r) => ({ http: r.status, headerPresent: r.body?.headerPresent, headerMatchesProbe: r.body?.headerMatchesProbe, bodyProbeReceived: r.body?.bodyProbeReceived, customHeader: r.body?.headerNames?.includes('x-fitdle-probe'), error: r.error });
  R().p4 = { get: pick(get), post: pick(send), headerNames: get.body?.headerNames };
}
let wsTimer = null;
function startWs() {
  const entry = { startedAt: new Date().toISOString(), ticks: 0, rtt: [], elapsedS: 0 };
  R().p5 = entry;
  const token = probe();
  const opened = performance.now();
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${API}/ws`);
  let pings = 0;
  const sentAt = new Map();
  let pinger = null;
  const finish = () => {
    clearInterval(pinger); clearInterval(wsTimer);
    entry.elapsedS = Math.round((performance.now() - opened) / 1000);
    entry.held180 = entry.elapsedS >= WS_HOLD_S && !entry.closed;
    if (S.stage === 'wait180') { S.stage = 'external'; upload(); render(); }
  };
  ws.onopen = () => { entry.openMs = Math.round(performance.now() - opened); ws.send(JSON.stringify({ t: 'auth', token })); };
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.t === 'ok') {
      entry.authOkMs = Math.round(performance.now() - opened);
      pinger = setInterval(() => { pings += 1; sentAt.set(pings, performance.now()); ws.send(JSON.stringify({ t: 'ping', n: pings })); }, 20000);
    }
    if (message.t === 'tick') entry.ticks += 1;
    if (message.t === 'pong') entry.rtt.push(Math.round(performance.now() - sentAt.get(message.n)));
  };
  ws.onerror = () => { entry.error = true; };
  ws.onclose = (event) => {
    if (entry.heldUntilClosedByPage) return; // the page ended a finished test itself
    entry.closed = { code: event.code, reason: event.reason, afterS: Math.round((performance.now() - opened) / 1000) };
    finish();
  };
  wsTimer = setInterval(() => {
    entry.elapsedS = Math.round((performance.now() - opened) / 1000);
    if (entry.elapsedS >= WS_HOLD_S && ws.readyState === WebSocket.OPEN) { entry.heldUntilClosedByPage = true; ws.close(1000, 'enough'); finish(); }
    render();
  }, 1000);
}
async function runAuto() {
  S.stage = 'auto'; R().startedAt = new Date().toISOString(); render();
  for (const key of ['p1', 'p2', 'p4', 'p5', 'p6', 'reload', 'reopen', 'valueWritten', 'interrupted']) delete R()[key];
  await instanceQuery('before authorize'); render();
  await authorizeStep(1); render();
  await authorizeStep(2); render();
  await instanceQuery('after authorize'); render();
  await echoStep(); render();
  R().launchAtStart = launchNow;
  R().valueWritten = `v-${Date.now()}`;
  session.set('dbg-value', R().valueWritten);
  startWs();
  S.stage = 'wait180'; upload(); render();
}

// external link, polled from here
let polling = null;
async function startExternal() {
  const link = await post('/link', {});
  if (!link.body?.loginUrl) { R().p2 = { error: `link ${link.status}` }; upload(); return; }
  const entry = { startedAt: new Date().toISOString(), events: [], polls: 0, maxGapMs: 0, slowGaps: 0 };
  R().p2 = entry;
  S.stage = 'ext-waiting'; save(); render();
  const started = performance.now();
  try {
    entry.opened = sdkReady() ? await sdk.commands.openExternalLink({ url: link.body.loginUrl }) : (window.open(link.body.loginUrl, '_blank'), 'window.open');
    if (entry.opened === undefined) entry.opened = 'undefined';
  } catch (e) { entry.openError = String(e?.message || e); }
  entry.openMs = Math.round(performance.now() - started);
  let last = performance.now();
  clearInterval(polling);
  polling = setInterval(async () => {
    const now = performance.now();
    const gap = Math.round(now - last);
    last = now;
    entry.maxGapMs = Math.max(entry.maxGapMs, gap);
    if (gap > 4500) { entry.slowGaps += 1; entry.events.push(`gap ${gap}ms`); }
    const reply = await api(`/link/${link.body.linkId}`, { headers: { authorization: `Bearer ${link.body.pollSecret}` } });
    entry.polls += 1;
    if (reply.body?.status === 'done' && !entry.doneSeen) {
      entry.doneSeen = true;
      entry.delayAfterDoneMs = reply.body.doneAt ? Date.now() - reply.body.doneAt : null;
      clearInterval(polling);
      S.stage = 'ext-ask';
      upload(); render();
    }
    render();
  }, 2000);
}
for (const type of ['visibilitychange', 'pagehide', 'pageshow', 'freeze', 'resume']) {
  (type === 'visibilitychange' ? document : window).addEventListener(type, () => {
    const text = `${type}${type === 'visibilitychange' ? ` ${document.visibilityState}` : ''}`;
    log(text);
    if (S.stage === 'ext-waiting' && R().p2?.events) { R().p2.events.push(`${((Date.now() - t0) / 1000).toFixed(0)}s ${text}`); if (R().p2.events.length > 30) R().p2.events.shift(); }
  });
}
// A page reloaded while waiting for the external login has lost its poll.
if (S.stage === 'ext-waiting') { if (R().p2) R().p2.reloadedWhileAway = true; S.stage = 'external'; }

// ---- verdicts ----
function verdicts() {
  const r = R();
  const v = {};
  const none = { v: '没测', note: '' };
  const p1 = r.p1?.filter((e) => !e.skipped);
  v[1] = !p1?.length ? { ...none, note: 'SDK 不可用' } : p1[0].exchange?.status === 200
    ? { v: '通过', note: `已授权账号：两次 authorize 都成功（${p1[0].ms} / ${p1[1]?.ms ?? '-'} ms），耗时不能说明弹没弹框` }
    : { v: '不通过', note: p1[0].error ? `${p1[0].error} ${p1[0].errorDetail || ''}` : `换令牌 ${JSON.stringify(p1[0].exchange)}` };
  const first = r.p1first;
  v['1b'] = !first ? { ...none, note: '要用没授权过的账号，或先在 Discord 里撤销授权' }
    : first.exchange?.status === 200 ? { v: '通过', note: `首次授权成功，${first.dialog === undefined ? '弹没弹框还没回答' : first.dialog ? '弹了授权框' : '没弹框'}，${first.ms} ms` }
      : { v: '不通过', note: `首次授权失败：${first.error || JSON.stringify(first.exchange)} ${first.errorDetail || ''}` };
  const p2 = r.p2;
  v[2] = !p2 ? none : p2.openError ? { v: '不通过', note: p2.openError } : { v: '通过', note: `opened=${JSON.stringify(p2.opened)}，用时 ${p2.openMs} ms，离开确认框${r.leaveConfirm === undefined ? '没回答' : r.leaveConfirm ? '弹了' : '没弹'}${r.where ? `，手机：${r.where}` : ''}` };
  v[3] = !p2?.doneSeen ? { ...none, note: p2 ? '没等到完成' : '' } : (p2.delayAfterDoneMs ?? 0) <= 4000 && !p2.slowGaps && !p2.reloadedWhileAway
    ? { v: '通过', note: `回来后 ${p2.delayAfterDoneMs} ms 内收到完成` }
    : { v: '不通过', note: `延迟 ${p2.delayAfterDoneMs} ms，轮询中断 ${p2.slowGaps} 次，页面被重载 ${Boolean(p2.reloadedWhileAway)}` };
  const p4 = r.p4;
  v[4] = !p4 ? none : p4.get.headerMatchesProbe && p4.post.headerMatchesProbe ? { v: '通过', note: '头原样到达' } : { v: '不通过', note: `GET ${JSON.stringify(p4.get)} POST ${JSON.stringify(p4.post)}` };
  const p5 = r.p5;
  v[5] = !p5 ? none : p5.held180 || (p5.heldUntilClosedByPage && !p5.closed && p5.elapsedS >= WS_HOLD_S) ? { v: '通过', note: `${p5.elapsedS} s，tick ${p5.ticks}，rtt ${p5.rtt.join('/')}` }
    : p5.closed ? { v: '不通过', note: `${p5.elapsedS || p5.closed.afterS} s 后关闭 ${p5.closed.code} ${p5.closed.reason}` } : { ...none, note: '还没跑完' };
  const after = r.p6?.find((e) => e.when === 'after authorize');
  const before = r.p6?.find((e) => e.when === 'before authorize');
  v[6] = !after || after.skipped ? { ...none, note: 'SDK 不可用' } : after.result?.found && after.result.channelMatchesSdk && after.result.userListed
    ? { v: '通过', note: `服务端 users：授权前 ${before?.result?.userCount ?? '?'} 人，授权后 ${after.result.userCount} 人，授权前用户已在列表 ${after.listedBeforeAuthorize ?? '?'}${r.secondSame != null ? `，第二个人 instance ${r.secondSame ? '相同' : '不同'}` : ''}${r.reopen?.instanceSame != null ? `，重开后 instance ${r.reopen.instanceSame ? '相同' : '变了'}` : ''}` }
    : { v: '不通过', note: JSON.stringify(after.result || { http: after.http }) };
  v[7] = !r.reload ? none : r.reload.valueKept
    ? { v: '通过', note: `重载后值还在${r.reopen ? `；关闭重开后${r.reopen.sessionValueEmpty ? '为空' : '仍在'}` : '；关闭重开没测'}` }
    : { v: '不通过', note: '重载后值丢了，令牌不能放 sessionStorage' };
  const sameLaunch = (a, b) => (a && b ? (a === b ? '相同' : '变了') : '没测');
  v[9] = !r.reload ? none : { v: '记录', note: `launch_id：重载后 ${sameLaunch(r.launchAtStart, r.reload.launch)}，关闭重开后 ${sameLaunch(r.launchAtStart, r.reopen?.launch)}` };
  v[8] = !r.reload ? none : r.reload.ready || r.reload.secondTry?.ready ? { v: '通过', note: `重载后握手 ${r.reload.waitMs} ms` } : { v: '不通过', note: `重载后握手失败：${r.reload.error}` };
  return v;
}
const NAMES = { 1: '授权（authorize）', 2: '打开外部链接', 3: '切出去再回来', 4: '代理转发 Authorization 头', 5: 'WebSocket 保持 3 分钟', 6: '活动实例接口', 7: 'sessionStorage', 8: '整页重载后握手', 9: 'launch_id 变化', '1b': '首次授权（没授权过的账号）' };

// ---- screen ----
function render() {
  const prompt = $('prompt');
  const button = (id, text) => `<button id="${id}">${text}</button>`;
  const e = R().p5;
  const stage = S.stage;
  if (stage === 'idle' || stage === 'done') {
    prompt.innerHTML = stage === 'done' ? '<b>测试完成</b>，结果已上传。' : `点“开始测试”。接下来每一步页面会告诉你要做什么。${R().interrupted ? `<br><span class="bad">上次在“${R().interrupted}”被打断。</span>` : ''}`;
    prompt.innerHTML += `<br>${button('start', stage === 'done' ? '重新测试' : '开始测试')}`;
    $('start').onclick = runAuto;
  } else if (stage === 'auto') {
    prompt.textContent = '自动检查中，请稍候……（如果弹出授权框，请点同意）';
  } else if (stage === 'wait180') {
    const left = Math.max(0, WS_HOLD_S - (e?.elapsedS || 0));
    prompt.innerHTML = `后台连接测试进行中，还剩 <b>${left}</b> 秒。<br>请先不要切出活动、也不要重新加载，等它走完。${storageOk ? '' : '<br><span class="bad">localStorage 不可用，关闭重开无法自动检测。</span>'}`;
  } else if (stage === 'external') {
    prompt.innerHTML = `${R().p5 && !R().p5.held180 && R().p5.closed ? '<span class="bad">连接测试中途断开了。</span><br>' : ''}下一步：点按钮，会打开外部网页。在那个页面里<b>等约 30 秒</b>，点 Finish，再回到 Discord。<br>${button('ext', '打开外部页面')}`;
    $('ext').onclick = startExternal;
  } else if (stage === 'ext-waiting') {
    prompt.innerHTML = `等外部页面点 Finish……已轮询 ${R().p2?.polls || 0} 次。点完回到这里，页面会自动继续。${R().p2?.openError ? `<br><span class="bad">打开失败：${R().p2.openError}</span>` : ''}`;
  } else if (stage === 'ext-ask') {
    if (R().leaveConfirm === undefined) {
      prompt.innerHTML = `刚才点“打开外部页面”时，Discord 有没有弹出“离开 Discord”之类的确认框？<br>${button('c1', '弹了')}${button('c2', '没弹')}`;
      $('c1').onclick = () => { R().leaveConfirm = true; if (sdk?.platform !== 'mobile') S.stage = 'reload'; upload(); render(); };
      $('c2').onclick = () => { R().leaveConfirm = false; if (sdk?.platform !== 'mobile') S.stage = 'reload'; upload(); render(); };
    } else {
      prompt.innerHTML = `外部页面是在哪里打开的？<br>${button('w1', '系统浏览器')}${button('w2', '应用内浏览器')}${button('w3', '没反应')}`;
      for (const [id, text] of [['w1', '系统浏览器'], ['w2', '应用内浏览器'], ['w3', '没反应']]) $(id).onclick = () => { R().where = text; S.stage = 'reload'; upload(); render(); };
    }
  } else if (stage === 'reload') {
    prompt.innerHTML = `下一步：点按钮整页重新加载，页面会自动继续并记录结果。<br>${button('reload', '重新加载')}`;
    $('reload').onclick = () => { S.stage = 'reload-pending'; save(); location.reload(); };
  } else if (stage === 'reopen') {
    const res = R().reload;
    prompt.innerHTML = `重载后的握手：<b class="${res?.ready || res?.secondTry?.ready ? 'ok' : 'bad'}">${res?.ready ? '成功' : res?.secondTry?.ready ? '第二次成功' : '失败'}</b>，sessionStorage 值${res?.valueKept ? '还在' : '丢了'}。<br>最后一步：<b>完全退出活动</b>，再从语音频道重新打开，页面会自动检测。也可以先跳过。<br>${button('closeopen', '我现在去退出并重开')}${button('skip', '跳过，看结果')}`;
    $('closeopen').onclick = () => { S.stage = 'reopen-pending'; upload(); prompt.textContent = '现在退出活动，再重新打开。'; };
    $('skip').onclick = () => { S.stage = 'done'; upload(); render(); };
  } else if (stage === 'reopen-pending') {
    prompt.textContent = '现在退出活动，再重新打开。';
  }
  const rows = Object.entries(verdicts());
  const first = $('first');
  if (!['auto', 'wait180', 'ext-waiting', 'reload-pending', 'reopen-pending'].includes(stage) && sdkReady()) {
    if (S.first === 'instr') first.innerHTML = '先去 Discord：用户设置 → 已授权的应用，撤销 FITDLE（本页保持打开）。撤销后点：<button id="firstgo">现在测首次授权</button>';
    else if (S.first === 'asked') first.innerHTML = '刚才有弹出授权框吗？<button id="d1">弹了</button><button id="d2">没弹</button>';
    else first.innerHTML = '<button id="firstbtn">单独测首次授权</button> <span class="dim">需要没授权过的账号，或先撤销授权</span>';
    if ($('firstbtn')) $('firstbtn').onclick = () => { S.first = 'instr'; render(); };
    if ($('firstgo')) $('firstgo').onclick = () => { authorizeFirst(); };
    for (const [id, value] of [['d1', true], ['d2', false]]) if ($(id)) $(id).onclick = () => { R().p1first.dialog = value; S.first = undefined; upload(); render(); };
  } else first.innerHTML = '';
  $('results').innerHTML = `<table><tr><th>点</th><th>结果</th><th>说明</th></tr>${rows.map(([k, x]) => `<tr><td>${k} ${NAMES[k]}</td><td class="${x.v === '通过' ? 'ok' : x.v === '不通过' ? 'bad' : 'dim'}">${x.v}</td><td>${x.note.replace(/</g, '&lt;')}</td></tr>`).join('')}</table>`;
  $('copytext').value = `FITDLE 活动验证 ${clientLabel()} 步骤:${S.stage}\n${rows.map(([k, x]) => `${k} ${NAMES[k]}: ${x.v} ${x.note}`).join('\n')}`;
  save();
}
$('copy').onclick = async () => {
  $('copytext').select();
  try { await navigator.clipboard.writeText($('copytext').value); $('copied').textContent = '已复制'; } catch { $('copied').textContent = document.execCommand?.('copy') ? '已复制' : '请长按文字手动复制'; }
};

// second account: only the instance and channel, compared with the first account's run
$('second').onclick = async () => {
  if (!sdkReady()) { $('secondOut').textContent = 'SDK 不可用'; return; }
  const reply = await post('/instance', { instanceId: sdk.instanceId, channelId: sdk.channelId });
  const result = { role: 'second', instanceMask: reply.body?.instanceMask, channelMask: reply.body?.channelMask, found: reply.body?.found, usersMasked: reply.body?.usersMasked };
  await post('/report', { runId: `second-${crypto.randomUUID()}`, label: `${clientLabel()} (second account)`, results: result });
  $('secondOut').textContent = `已上传：instance ${result.instanceMask}，频道 ${result.channelMask}`;
};

// First account's final check against the second account's upload.
async function compareSecond() {
  const list = await api('/reports');
  const second = (list.body || []).filter((x) => x.results?.role === 'second' && x.results.channelMask === R().channelMask);
  if (second.length && R().instanceMask) { R().secondSame = second.some((x) => x.results.instanceMask === R().instanceMask); upload(); }
}
setInterval(() => { if (['wait180', 'external', 'reload', 'reopen', 'done'].includes(S.stage)) compareSecond(); }, 15000);

if (!clientId) $('env').textContent += '\n（不在 Discord 里：SDK 相关项会显示“没测”）';
render();
log('ready');
