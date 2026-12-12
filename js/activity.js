/**
 * Discord Activity mode. Discord frames the site behind its own proxy
 * (<application id>.discordsays.com) and adds a frame_id parameter. Only then is
 * the Discord SDK loaded; without the parameter nothing here changes the page.
 */
const VERSION = new URL(import.meta.url).search;

/** Path prefixes of the URL mappings set in the Discord developer portal. */
const MAPPED_SERVICES = [
  ['/zkb', (manifest) => manifest?.zkillboard?.baseUrl],
  ['/esi', (manifest) => manifest?.esi?.baseUrl],
  ['/images', (manifest) => manifest?.images?.baseUrl],
  ['/icons', (manifest) => manifest?.images?.iconsBase],
  ['/sde', (manifest) => manifest?.sde?.apiBase],
];

/** Query parameters of FITDLE itself; every other one belongs to whoever opened the page. */
const APP_PARAMS = ['mode', 'claim', 'rule', 'kb', 'room', 'share', 'gameplay', 'auth_error', 'n', 't', 'killmail', 'kill'];

export function isActivity(search = globalThis.location?.search) {
  return new URLSearchParams(search || '').has('frame_id');
}

/** The manifest keeps the public addresses; only requests are rewritten to these. */
export function activityUrlMappings(manifest) {
  return MAPPED_SERVICES.flatMap(([prefix, base]) => {
    const address = String(base(manifest) || '');
    return address ? [{ prefix, target: new URL(address).host }] : [];
  });
}

export function activityClientId(hostname) {
  return /^(\d+)\.discordsays\.com$/i.exec(String(hostname || ''))?.[1] || '';
}

/** `home` for a full page load, keeping the parameters Discord opened the frame with. */
export function activityHomeHref(current, home) {
  const from = new URL(current);
  if (!isActivity(from.search)) return home;
  for (const key of APP_PARAMS) from.searchParams.delete(key);
  const target = new URL(home, from);
  target.search = from.search;
  return target.href;
}

/**
 * The SDK posts its messages to the origin in document.referrer. After a page
 * load inside the frame that is this page, not Discord, and nothing would arrive;
 * an empty referrer makes the SDK address any parent origin.
 */
export function forgetOwnReferrer(doc, origin) {
  if (!doc.referrer || new URL(doc.referrer).origin !== origin) return;
  Object.defineProperty(doc, 'referrer', { configurable: true, get: () => '' });
}

const loadSdk = () => import(new URL(`../vendor/discord-sdk/embedded-app-sdk.js${VERSION}`, import.meta.url).href);

/**
 * Discord's frame neither opens tabs nor leaves the site, so a click on a link
 * to another origin is handed to `open`. Links of the site itself are left alone.
 * One listener covers every link, also those added later; the middle button
 * arrives as auxclick.
 */
export function openExternalLinks(doc, origin, open) {
  const handle = (event) => {
    if (event.type === 'auxclick' && event.button !== 1) return;
    const href = event.target?.closest?.('a[href]')?.href;
    if (!href) return;
    const url = new URL(href, origin);
    if (!/^https?:$/.test(url.protocol) || url.origin === origin) return;
    event.preventDefault();
    open(url.href);
  };
  for (const type of ['click', 'auxclick']) doc.addEventListener(type, handle, true);
}

const MINI_SCREEN = `
  <div class="boot-mark"><span class="boot-ring boot-ring-a"></span><span class="boot-core"></span></div>
  <div class="boot-logos" data-boot-logos></div>
  <div class="boot-bar"><span></span></div>`;

/**
 * Discord shrinks an Activity the user leaves into a small preview. A boot
 * screen without text covers the page while the window is that small; only the
 * stylesheet shows and hides it, so the page and its clocks run on underneath.
 * While `readClock` returns a time (a Timed clock is running), the screen shows
 * that time in large digits instead of the boot mark.
 */
export function addMiniScreen(doc, readClock = () => '', every = setInterval) {
  const screen = doc.createElement('div');
  screen.className = 'boot-screen activity-mini';
  screen.setAttribute('aria-hidden', 'true');
  screen.innerHTML = MINI_SCREEN;
  const clock = doc.createElement('strong');
  clock.className = 'activity-mini-clock';
  screen.append(clock);
  doc.body.append(screen);
  let shown = '';
  every(() => {
    const time = readClock();
    if (time === shown) return;
    shown = time;
    clock.textContent = time;
    // The stylesheet sizes the digits by their number.
    clock.style.setProperty('--chars', String(time.length));
    screen.classList.toggle('is-timing', time !== '');
  }, 100);
  return screen;
}

let activeSdk = null;

/** Start the handshake with the Discord client and hand it every external link. */
function connectDiscord(DiscordSDK) {
  const clientId = activityClientId(location.hostname);
  if (!clientId) return;
  // The SDK would otherwise forward every console message to the Discord client.
  const sdk = new DiscordSDK(clientId, { disableConsoleLogOverride: true });
  activeSdk = sdk;
  openExternalLinks(document, location.origin, (url) => {
    // The address is not logged: it may name the answer.
    sdk.commands.openExternalLink({ url }).catch(() => console.warn('Discord did not open the link'));
  });
}

/**
 * For the pages outside the app (terms, privacy). They request nothing from
 * third parties, so only their links need Discord.
 */
export async function startActivityLinks({ load = loadSdk } = {}) {
  if (!activityClientId(location.hostname)) return;
  forgetOwnReferrer(document, location.origin);
  const { DiscordSDK } = await load();
  connectDiscord(DiscordSDK);
}

/**
 * Route third-party requests and images through the Discord proxy, then start
 * the handshake with the Discord client. Nothing waits for its answer: the
 * puzzle needs no Discord command. External links are opened through Discord.
 */
export async function startActivity(manifest, { load = loadSdk } = {}) {
  forgetOwnReferrer(document, location.origin);
  const { DiscordSDK, patchUrlMappings } = await load();
  // Images are set through src attributes, which are rewritten only on request.
  patchUrlMappings(activityUrlMappings(manifest), { patchSrcAttributes: true });
  connectDiscord(DiscordSDK);
}

/** The deployer's verification button (ACTIVITY_DEBUG=1 on the service), loaded only on request. */
export async function mountActivityDebug() {
  if (!activeSdk) return;
  const { mountDebugButton } = await import(new URL(`./activity-debug-button.js${VERSION}`, import.meta.url).href);
  mountDebugButton(activeSdk);
}
