/**
 * Item and hull images. Icons come first from the community icon service
 * (`<iconsBase>/<typeID>_<size>.png`) and, when that fails, from the official
 * EVE image service. Not every type has every
 * variation (blueprints have only `bp` and `bpc`, a few hulls no `render`), and
 * a request can fail for a moment. A failed image is given the other variations
 * and then a delayed retry before its own `onerror` handler runs.
 */
const TYPE_IMAGE = /(\/types\/\d+\/)(icon|render|bp|bpc)(?=\?|$)/;

/** What to try when a variation cannot be loaded, in order. */
const FALLBACKS = { icon: ['bp', 'bpc'], render: ['icon'] };

export const RETRY_DELAYS_MS = [1000, 4000];

const ICON_SERVICE = /^(.*)\/(\d+)_(32|64|128|256)\.png$/;

/**
 * The official address of an icon-service image, or null. `iconsBase` and
 * `imageBase` are the manifest addresses; in a Discord Activity the page sees
 * the proxied `/icons` and `/images` prefixes instead.
 */
function officialIcon(src, { iconsBase = '', imageBase = '' } = {}) {
  const match = ICON_SERVICE.exec(src || '');
  if (!match) return null;
  const [, prefix, id, size] = match;
  const trim = (value) => String(value || '').replace(/\/+$/, '');
  let official = '';
  if (iconsBase && imageBase && prefix === trim(iconsBase)) official = trim(imageBase);
  else if (prefix.endsWith('/icons')) official = `${prefix.slice(0, -'/icons'.length)}/images`;
  return official ? `${official}/types/${id}/icon?size=${size}` : null;
}

/** The addresses worth trying for an image that was asked for as `src`; none for other images. */
export function typeImageCandidates(src, bases = {}) {
  const official = officialIcon(src, bases);
  if (official) return [src, ...typeImageCandidates(official)];
  const variation = TYPE_IMAGE.exec(src || '')?.[2];
  if (!variation) return [];
  return [src, ...(FALLBACKS[variation] || []).map((other) => src.replace(TYPE_IMAGE, `$1${other}`))];
}

/**
 * Handle load errors of type images below `doc`. While there is something left to
 * try, the error does not reach the image, so it is neither removed nor marked
 * as missing.
 */
export function watchTypeImages(doc, { delays = RETRY_DELAYS_MS, wait = setTimeout, bases = () => ({}) } = {}) {
  const attempts = new WeakMap();
  doc.addEventListener('error', (event) => {
    const img = event.target;
    if (img?.tagName !== 'IMG') return;
    const src = img.getAttribute('src');
    let state = attempts.get(img);
    // Another address than the last one tried means the page reused the element.
    if (state?.src !== src) state = { src, candidates: typeImageCandidates(src, bases()), index: 0, round: 0 };
    if (!state.candidates.length) return;

    let delay = 0;
    state.index += 1;
    if (state.index === state.candidates.length) {
      if (state.round === delays.length) {
        attempts.delete(img);
        return;
      }
      delay = delays[state.round];
      state.round += 1;
      state.index = 0;
    }
    event.stopPropagation();
    attempts.set(img, state);

    const next = state.candidates[state.index];
    const load = () => {
      // Dropped or given another picture while waiting.
      if (!img.isConnected || img.getAttribute('src') !== src) return;
      state.src = next;
      img.setAttribute('src', next);
    };
    if (delay) wait(load, delay);
    else load();
  }, true);
}
