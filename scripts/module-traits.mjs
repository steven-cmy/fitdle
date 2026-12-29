/**
 * Module traits the clue weights need, read from SDE ids and attributes only.
 * Names are localized and change with the interface language, so they never
 * decide a weight; `sizeFromName` exists only to report gaps in these tables.
 */

/** Module sizes; Small and modules without a size have none. */
export const MEDIUM = 2;
export const LARGE = 3;
export const CAPITAL = 4; // Capital and X-Large

const RIG_SIZE_ATTRIBUTE = 1547; // rigSize: 1 small .. 4 capital

// Market groups that hold a single size.
const SIZE_BY_MARKET_GROUP = new Map([
  ...[383, 602, 606, 610, 690, 693, 696, 700, 704, 1050, 1054, 1058, 1061, 2743]
    .map((id) => [id, MEDIUM]),
  ...[381, 601, 608, 611, 697, 705, 1051, 1055, 1057, 1062, 2744]
    .map((id) => [id, LARGE]),
  ...[
    // Modules and launchers
    600, 612, 777, 778, 910, 1052, 1056, 1063, 2241, 2242, 2243, 2244, 2245, 2246, 2250, 2251,
    // Charges
    502, 503, 504, 1004, 1006, 1007, 1193, 1194, 1287, 1317,
    2252, 2253, 2254, 2255, 2256, 2257, 2258, 2259, 2260, 2261, 2692, 3851,
  ].map((id) => [id, CAPITAL]),
]);

// Types without a market group (mutated modules) or in one of mixed sizes.
const SIZE_BY_TYPE = new Map([
  ...[
    47773, 47785, 47804, 47817, 47828, 47836, 47844, 48423, 48435, 60479, 84438, 84439, 84440, 84441, 97668,
    12199, 26890, 28772, // mobile warp disruptors
    62590, 62591, // industrial cores
    23709, 23717, 28205, 28207, 33704, 33710, // logistic drones
    33915, 88711, // micro jump drives
    62622, 62624, // compressors
    85085, // breacher pod launcher
  ].map((id) => [id, MEDIUM]),
  ...[
    47777, 47789, 47808, 47820, 47838, 47846, 48439, 84434, 84435, 84436, 84437, 97657,
    12200, 26888, 28770, // mobile warp disruptors
    58945, 58950, // industrial cores
    4383, 88710, // micro jump drives
    62625, 62626, 62628, 62630, 62631, // compressors
  ].map((id) => [id, LARGE]),
  ...[
    47793, 47840, 56307, 56308, 56309, 56310, 56311, 56312, 97648,
    40714, 40715, 40716, 40717, 40718, // emergency hull energizers
    28583, 42890, // industrial cores
    4252, 24644, 81949, // tractor beams
    83465, 83485, 88712, // micro jump drives
    62632, 62633, 62634, 62635, 62636, // compressors
  ].map((id) => [id, CAPITAL]),
]);

/** Size of a module or charge, or null. `attributes` maps attribute id to value. */
export function moduleSize({ id, marketGroupID }, attributes = {}) {
  const rig = Number(attributes[RIG_SIZE_ATTRIBUTE]) || 0;
  const size = rig || SIZE_BY_TYPE.get(Number(id)) || SIZE_BY_MARKET_GROUP.get(Number(marketGroupID)) || 0;
  return size >= MEDIUM ? Math.min(size, CAPITAL) : null;
}

// Turret names carry no usable size, structure items never appear on a ship.
const UNSIZED_GROUPS = new Set([53, 55, 74, 1546, 1976]);

/** The size an English name claims; only to notice modules missing in the tables. */
export function sizeFromName({ groupID, names }) {
  if (UNSIZED_GROUPS.has(Number(groupID))) return null;
  const name = String(names?.en || '');
  if (/\b(capital|x-large|xl)\b/i.test(name)) return CAPITAL;
  if (/\blarge\b/i.test(name)) return LARGE;
  return /\bmedium\b/i.test(name) ? MEDIUM : null;
}

const PROPULSION_GROUP = 46;
const THRUST_ATTRIBUTE = 567; // speedBoostFactor: ten times more per hull size
const SIGNATURE_ATTRIBUTE = 554; // only microwarpdrives raise the signature
// Mutated propulsion modules have no thrust attribute.
const MUTATED_PROPULSION = new Map([
  [47740, { size: 1, mwd: true }],
  [47408, { size: 2, mwd: true }],
  [47745, { size: 3, mwd: true }],
  [56306, { size: 4, mwd: true }],
  [47749, { size: 1, mwd: false }],
  [47753, { size: 2, mwd: false }],
  [47757, { size: 3, mwd: false }],
  [56305, { size: 4, mwd: false }],
]);

/** Hull size (1 frigate .. 4 capital) and kind of a propulsion module, or null. */
export function modulePropulsion({ id, groupID }, attributes = {}) {
  if (Number(groupID) !== PROPULSION_GROUP) return null;
  const thrust = Number(attributes[THRUST_ATTRIBUTE]) || 0;
  if (!thrust) return MUTATED_PROPULSION.get(Number(id)) || null;
  return {
    size: Math.max(1, Math.round(Math.log10(thrust / 1.5e6)) + 1),
    mwd: attributes[SIGNATURE_ATTRIBUTE] != null,
  };
}

const ASSAULT_DAMAGE_CONTROL_EFFECT = 7012;
export function isAssaultDamageControl(effects = []) {
  return effects.some((effect) => Number(effect?.effectID) === ASSAULT_DAMAGE_CONTROL_EFFECT);
}

// Groups whose generic "damage resistance bonus" attributes act on one layer.
export const SHIELD_RESIST_GROUPS = new Set([77, 295, 774, 1700]);
export const ARMOR_RESIST_GROUPS = new Set([98, 326, 328, 773, 1150, 1699]);
