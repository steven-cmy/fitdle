import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
process.env.DATABASE_PATH = path.join(ROOT, '.cache', `audit-killmail-test-${process.pid}.sqlite`);
process.env.SESSION_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';

const { auditKillmail } = await import('../src/puzzle.mjs');
const { calculateDogmaFit } = await import('../../js/dogma.js');

// A Thanatos with no mutated modules (so no audit fallbacks) that carries three
// propulsion modules and a cloak: only one propulsion module may run, no cloak.
const refs = {
  groups: {},
  modules: {
    41249: { name: '50000MN Microwarpdrive I', groupID: 46, metaLevel: 0, propulsion: { size: 4, mwd: true } },
    12084: { name: '500MN Microwarpdrive II', groupID: 46, metaLevel: 5, propulsion: { size: 3, mwd: true } },
    41236: { name: '10000MN Afterburner I', groupID: 46, metaLevel: 0, propulsion: { size: 4, mwd: false } },
    11577: { name: 'Improved Cloaking Device II', groupID: 330, metaLevel: 5 },
    15812: { name: 'Republic Fleet Overdrive Injector', groupID: 98, metaLevel: 8 },
  },
};
const killmail = {
  killmail_id: 139535177,
  victim: {
    ship_type_id: 23911,
    items: [
      { flag: 21, item_type_id: 41249, quantity_destroyed: 1 },
      { flag: 22, item_type_id: 12084, quantity_destroyed: 1 },
      { flag: 23, item_type_id: 41236, quantity_destroyed: 1 },
      { flag: 31, item_type_id: 11577, quantity_destroyed: 1 },
      { flag: 14, item_type_id: 15812, quantity_destroyed: 1 },
    ],
  },
};

test('audit killmail keeps one propulsion module and drops the cloak even without fallbacks', async () => {
  const audit = auditKillmail(killmail, refs);
  assert.deepEqual(audit.victim.items.map((item) => item.item_type_id), [41249, 15812]);
  const attrs = await calculateDogmaFit({ id: 23911, attrs: {} }, audit);
  assert.ok(attrs.speed > 600 && attrs.speed < 800, `speed ${attrs.speed}`);
});
