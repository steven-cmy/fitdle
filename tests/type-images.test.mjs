import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RETRY_DELAYS_MS, typeImageCandidates, watchTypeImages } from '../js/type-images.js';

const BASE = 'https://images.evetech.net/types/691';

/** An image below a document with the one listener, and a clock run by hand. */
function setup(src) {
  let listener;
  const timers = [];
  watchTypeImages(
    { addEventListener: (type, handler, capture) => { assert.equal(type, 'error'); assert.equal(capture, true); listener = handler; } },
    { wait: (run, delay) => timers.push({ run, delay }) },
  );
  const img = {
    tagName: 'IMG', isConnected: true, src,
    getAttribute() { return this.src; },
    setAttribute(name, value) { assert.equal(name, 'src'); this.src = value; },
  };
  /** Fail the current load; true when the image's own handler still runs. */
  const fail = () => {
    let stopped = false;
    listener({ target: img, stopPropagation: () => { stopped = true; } });
    return !stopped;
  };
  return { img, timers, fail };
}

test('an icon falls back to bp and bpc, a render to the icon', () => {
  assert.deepEqual(typeImageCandidates(`${BASE}/icon?size=32`), [
    `${BASE}/icon?size=32`, `${BASE}/bp?size=32`, `${BASE}/bpc?size=32`,
  ]);
  assert.deepEqual(typeImageCandidates(`${BASE}/render?size=512`), [`${BASE}/render?size=512`, `${BASE}/icon?size=512`]);
});

test('the rewritten address of an Activity is handled alike', () => {
  const proxied = 'https://1.discordsays.com/images/types/691/icon?size=64';
  assert.equal(typeImageCandidates(proxied)[1], 'https://1.discordsays.com/images/types/691/bp?size=64');
});

test('other images keep their own error handling', () => {
  for (const src of ['https://images.evetech.net/characters/1/portrait?size=64', 'assets/logo.png', '', null]) {
    assert.deepEqual(typeImageCandidates(src), []);
    assert.equal(setup(src).fail(), true);
  }
});

test('variations come at once, retries wait, then the image gives up', () => {
  const { img, timers, fail } = setup(`${BASE}/icon?size=32`);
  const tried = [img.src];
  for (let round = 0; round <= RETRY_DELAYS_MS.length; round++) {
    for (let step = 0; step < 2; step++) {
      assert.equal(fail(), false);
      tried.push(img.src);
    }
    if (round === RETRY_DELAYS_MS.length) break;
    assert.equal(fail(), false);
    assert.equal(timers.length, round + 1);
    assert.equal(timers[round].delay, RETRY_DELAYS_MS[round]);
    timers[round].run();
    tried.push(img.src);
  }
  const cycle = typeImageCandidates(`${BASE}/icon?size=32`);
  assert.deepEqual(tried, [...cycle, ...cycle, ...cycle]);
  assert.equal(fail(), true);
  assert.equal(timers.length, RETRY_DELAYS_MS.length);
});

test('a removed or reused image is left alone after the wait', () => {
  for (const change of [(img) => { img.isConnected = false; }, (img) => { img.src = 'https://images.evetech.net/types/954/icon?size=32'; }]) {
    const { img, timers, fail } = setup(`${BASE}/render?size=32`);
    fail();
    fail();
    change(img);
    const before = img.src;
    timers[0].run();
    assert.equal(img.src, before);
  }
});

test('a new picture in the same element starts over', () => {
  const { img, fail } = setup(`${BASE}/icon?size=32`);
  fail();
  img.src = 'https://images.evetech.net/types/954/render?size=512';
  assert.equal(fail(), false);
  assert.equal(img.src, 'https://images.evetech.net/types/954/icon?size=512');
});

test('an icon-service image falls back to the official icon, then bp and bpc', () => {
  const bases = { iconsBase: 'https://icons.example.test', imageBase: 'https://images.example.test' };
  assert.deepEqual(typeImageCandidates('https://icons.example.test/691_64.png', bases), [
    'https://icons.example.test/691_64.png',
    'https://images.example.test/types/691/icon?size=64',
    'https://images.example.test/types/691/bp?size=64',
    'https://images.example.test/types/691/bpc?size=64',
  ]);
  // Activity: both services are reached through their proxy prefixes.
  assert.deepEqual(typeImageCandidates('https://1.discordsays.com/icons/691_32.png')[1], 'https://1.discordsays.com/images/types/691/icon?size=32');
  assert.deepEqual(typeImageCandidates('https://other.example.test/691_32.png'), []);
});
