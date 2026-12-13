/**
 * Sign-in inside a Discord Activity. Loaded only in an Activity (and only on
 * request), so the website never runs any of it.
 *
 * The Activity cannot hold a cookie and cannot show the EVE page itself, so:
 *  1. Discord authorizes the page (`authorize`) and the service learns who is
 *     pressing the button;
 *  2. the player opens a page of the site in the browser and signs in with EVE
 *     there (Discord asks before it opens the link);
 *  3. meanwhile the Activity asks the service whether that finished and receives
 *     a token, which every later request carries.
 */
import { activityClientId, activityIds, activityReady, discordSdk } from './activity.js';

const POLL_MS = 2000;
// The service forgets an unfinished request after ten minutes.
const WAIT_MS = 10 * 60 * 1000;

export class SignInError extends Error {
  /** kind: reopen | denied | unavailable | rate-limited | expired | cancelled */
  constructor(kind) {
    super(kind);
    this.kind = kind;
  }
}

/**
 * Step 1: ask Discord who we are and register the sign-in request at the service.
 * Returns { linkId, pollSecret, loginUrl }.
 */
export async function prepareSignIn({
  api, sdk = discordSdk(), clientId = activityClientId(globalThis.location?.hostname), instanceId = activityIds().instance, ready = activityReady,
}) {
  if (!sdk || !clientId || !instanceId) throw new SignInError('reopen');
  try {
    await ready({ sdk });
  } catch {
    // After a page reload Discord does not answer the handshake again.
    throw new SignInError('reopen');
  }
  let code;
  try {
    ({ code } = await sdk.commands.authorize({
      client_id: clientId,
      response_type: 'code',
      state: '',
      prompt: 'none',
      scope: ['identify'],
    }));
  } catch {
    throw new SignInError('denied');
  }
  if (!code) throw new SignInError('denied');
  try {
    return await api.activityLink(code, instanceId);
  } catch (error) {
    if (error?.status === 429) throw new SignInError('rate-limited');
    if (error?.status === 401) throw new SignInError('denied');
    throw new SignInError('unavailable');
  }
}

/** Step 2: Discord shows its own "leave Discord" confirmation before it opens the page. */
export function openSignInPage({ sdk = discordSdk(), loginUrl }) {
  // The answer may take as long as the player takes to confirm: do not wait for it.
  return sdk.commands.openExternalLink({ url: loginUrl });
}

/** Resolves after `ms`, or sooner when the Activity comes back to the front. */
function sleepUntilVisible(ms, { doc = globalThis.document, signal } = {}) {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      doc?.removeEventListener?.('visibilitychange', onVisible);
      signal?.removeEventListener?.('abort', done);
      resolve();
    };
    const onVisible = () => { if (doc?.visibilityState === 'visible') done(); };
    const timer = setTimeout(done, ms);
    doc?.addEventListener?.('visibilitychange', onVisible);
    signal?.addEventListener?.('abort', done);
  });
}

/**
 * Step 3: poll until the browser finished the sign-in. The poll is repeated at
 * once when the Activity returns to the front, because a hidden page may have
 * been throttled. Returns the token.
 */
export async function waitForSignIn({
  api, link, signal, pollMs = POLL_MS, timeoutMs = WAIT_MS, sleep = sleepUntilVisible, now = Date.now,
}) {
  const until = now() + timeoutMs;
  while (now() < until) {
    if (signal?.aborted) throw new SignInError('cancelled');
    try {
      const result = await api.activityPoll(link.linkId, link.pollSecret);
      if (result?.status === 'done' && result.token) return result.token;
    } catch (error) {
      // A refused poll means the request is gone; a busy or unreachable service is tried again.
      if (error?.status === 404) throw new SignInError('expired');
    }
    await sleep(pollMs, { signal });
  }
  throw new SignInError('expired');
}

const MESSAGE_FOR = {
  reopen: 'activity.reopen',
  denied: 'activity.denied',
  unavailable: 'activity.unavailable',
  'rate-limited': 'activity.unavailable',
  expired: 'activity.expired',
};

/**
 * The sign-in dialog. `onSignedIn(token)` runs once with the token; the caller
 * stores it and reloads the page. Returns a function that closes the dialog.
 */
export function showActivitySignIn({ api, t, esc, onSignedIn, doc = document }) {
  doc.getElementById('activity-login')?.remove();
  const overlay = doc.createElement('div');
  overlay.id = 'activity-login';
  overlay.className = 'room-overlay';
  overlay.innerHTML = `<div class="room-surface auth-gate" role="dialog" aria-modal="true">
    <div class="mp-kicker">FITDLE // ONLINE</div>
    <h2>${esc(t('activity.title'))}</h2>
    <p data-activity-text></p>
    <p class="muted" data-activity-hint hidden></p>
    <div class="room-actions" data-activity-actions></div>
  </div>`;
  doc.body.append(overlay);
  const text = overlay.querySelector('[data-activity-text]');
  const hint = overlay.querySelector('[data-activity-hint]');
  const actions = overlay.querySelector('[data-activity-actions]');
  let controller = null;

  const close = () => {
    controller?.abort();
    overlay.remove();
  };
  const button = (label, onClick, kind = 'primary') => {
    const element = doc.createElement('button');
    element.type = 'button';
    element.className = `button ${kind}`;
    element.textContent = t(label);
    element.addEventListener('click', onClick);
    return element;
  };
  const show = (message, buttons = [], note = '') => {
    text.textContent = message;
    hint.textContent = note;
    hint.hidden = !note;
    actions.replaceChildren(...buttons);
    buttons[0]?.focus();
  };
  const fail = (error) => {
    const kind = error?.kind || 'unavailable';
    if (kind === 'cancelled') return;
    // A reload cannot be undone from the page: only a new launch of the Activity helps.
    const buttons = kind === 'reopen'
      ? [button('activity.cancel', close, 'ghost')]
      : [button('activity.retry', start), button('activity.cancel', close, 'ghost')];
    show(t(MESSAGE_FOR[kind] || 'activity.unavailable'), buttons);
  };

  async function start() {
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;
    show(t('activity.authorizing'), [button('activity.cancel', close, 'ghost')]);
    let link;
    try {
      link = await prepareSignIn({ api });
    } catch (error) {
      if (!signal.aborted) fail(error);
      return;
    }
    if (signal.aborted) return;
    const open = () => {
      show(t('activity.waiting'), [button('activity.cancel', close, 'ghost')]);
      Promise.resolve(openSignInPage({ loginUrl: link.loginUrl })).catch(() => {
        if (!signal.aborted) fail(new SignInError('unavailable'));
      });
      waitForSignIn({ api, link, signal }).then((token) => {
        if (signal.aborted) return;
        overlay.remove();
        onSignedIn(token);
      }, (error) => {
        if (!signal.aborted) fail(error);
      });
    };
    show('', [button('activity.openBrowser', open), button('activity.cancel', close, 'ghost')], t('activity.openHint'));
  }

  void start();
  return close;
}
