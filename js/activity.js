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
 * Route third-party requests and images through the Discord proxy, then start
 * the handshake with the Discord client. Nothing waits for its answer: the
 * puzzle uses no Discord command.
 */
export async function startActivity(manifest, { load = loadSdk } = {}) {
  forgetOwnReferrer(document, location.origin);
  const { DiscordSDK, patchUrlMappings } = await load();
  // Images are set through src attributes, which are rewritten only on request.
  patchUrlMappings(activityUrlMappings(manifest), { patchSrcAttributes: true });
  const clientId = activityClientId(location.hostname);
  // The SDK would otherwise forward every console message to the Discord client.
  if (clientId) new DiscordSDK(clientId, { disableConsoleLogOverride: true });
}
