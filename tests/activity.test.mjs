/**
 * Discord Activity mode: detection, URL mappings through the vendored SDK, and
 * full page loads that keep Discord's parameters.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  activityClientId,
  activityHomeHref,
  activityUrlMappings,
  addMiniScreen,
  forgetOwnReferrer,
  isActivity,
  openExternalLinks,
  startActivity,
  startActivityLinks,
} from '../js/activity.js';
import { roomRouteUrl } from '../js/rooms.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const manifest = JSON.parse(read('data/manifest.json'));
const DISCORD_QUERY = 'instance_id=i-1&platform=desktop&frame_id=f-1&guild_id=2&channel_id=3';

test('only an address with frame_id is an Activity', () => {
  assert.equal(isActivity(`?${DISCORD_QUERY}`), true);
  for (const search of ['', '?claim=audit', '?kb=k1&instance_id=i-1', undefined]) {
    assert.equal(isActivity(search), false, String(search));
  }
});

test('URL mappings cover the third parties the page requests', () => {
  assert.deepEqual(activityUrlMappings(manifest), [
    { prefix: '/zkb', target: 'zkillboard.com' },
    { prefix: '/esi', target: 'esi.evetech.net' },
    { prefix: '/images', target: 'images.evetech.net' },
    { prefix: '/icons', target: 'icons.itworks.cc' },
    { prefix: '/sde', target: 'sde.evetech.net' },
  ]);
  assert.deepEqual(activityUrlMappings({}), []);
  // The portal setup in the documents must match the code.
  for (const file of ['AGENTS.md', 'README.md', 'README.zh-CN.md']) {
    for (const { prefix, target } of activityUrlMappings(manifest)) {
      assert.ok(read(file).includes(`\`${prefix}\``) && read(file).includes(`\`${target}\``), `${file} ${prefix}`);
    }
  }
  // No file of the site may be shadowed by a mapping.
  for (const { prefix } of activityUrlMappings(manifest)) {
    assert.equal(fs.existsSync(path.join(ROOT, 'dist', prefix)), false, prefix);
  }
});

test('the client id comes from the Activity host name only', () => {
  assert.equal(activityClientId('123456789012345678.discordsays.com'), '123456789012345678');
  for (const host of ['fitdle.test', '127.0.0.1', 'discordsays.com', '1.discordsays.com.example.test', '']) {
    assert.equal(activityClientId(host), '', host);
  }
});

test('full page loads keep the parameters Discord added', () => {
  const current = `https://1.discordsays.com/?${DISCORD_QUERY}&claim=audit&kb=k1&mode=practice`;
  const home = new URL(activityHomeHref(current, 'https://1.discordsays.com/'));
  assert.equal(home.pathname, '/');
  assert.deepEqual(Object.fromEntries(home.searchParams), Object.fromEntries(new URLSearchParams(DISCORD_QUERY)));
  // Outside an Activity the address is used as it is.
  assert.equal(activityHomeHref('https://fitdle.test/?claim=audit', 'https://fitdle.test/'), 'https://fitdle.test/');
  // The room route is derived from the current address and keeps them as well.
  const seated = new URL(roomRouteUrl(current, 'AB12CD'));
  assert.equal(seated.searchParams.get('frame_id'), 'f-1');
  assert.equal(new URL(roomRouteUrl(seated.href, '')).searchParams.get('instance_id'), 'i-1');
});

test('a referrer naming the page itself is dropped', () => {
  const doc = (referrer) => Object.create({ get referrer() { return referrer; } });
  const own = doc('https://1.discordsays.com/?frame_id=f-1');
  forgetOwnReferrer(own, 'https://1.discordsays.com');
  assert.equal(own.referrer, '');
  for (const referrer of ['https://discord.com/', '']) {
    const kept = doc(referrer);
    forgetOwnReferrer(kept, 'https://1.discordsays.com');
    assert.equal(kept.referrer, referrer);
  }
});

test('only links to other origins are handed to Discord', () => {
  const origin = 'https://1.discordsays.com';
  let click = null;
  const opened = [];
  const listeners = {};
  openExternalLinks({ addEventListener: (type, listener, capture) => {
    assert.equal(capture, true);
    listeners[type] = listener;
  } }, origin, (url) => opened.push(url));
  assert.deepEqual(Object.keys(listeners), ['click', 'auxclick']);
  click = listeners.click;
  const press = (href, type = 'click', button = 0) => {
    let prevented = false;
    listeners[type]({
      type,
      button,
      target: { closest: () => (href === null ? null : { href }) },
      preventDefault: () => { prevented = true; },
    });
    return prevented;
  };
  for (const href of ['https://zkillboard.com/kill/1/', 'http://example.test/']) {
    assert.equal(press(href), true, href);
  }
  for (const href of [`${origin}/terms.html?frame_id=f-1`, 'terms.html', '#en', 'mailto:a@example.test', null]) {
    assert.equal(press(href), false, String(href));
  }
  assert.deepEqual(opened, ['https://zkillboard.com/kill/1/', 'http://example.test/']);
  // The middle button opens the link too; the right button keeps its menu.
  assert.equal(press('https://example.test/middle', 'auxclick', 1), true);
  assert.equal(press('https://example.test/right', 'auxclick', 2), false);
  assert.equal(opened.at(-1), 'https://example.test/middle');
});

test('every link is a plain anchor the delegated listener can see', () => {
  for (const file of fs.readdirSync(path.join(ROOT, 'js'), { recursive: true }).filter((name) => name.endsWith('.js'))) {
    assert.doesNotMatch(read(`js/${file}`), /\bwindow\.open\b|(?<![\w.])open\(\s*['"`]http/, file);
  }
});

test('a page outside the app greets Discord for its links only', async () => {
  const host = '123456789012345678.discordsays.com';
  const created = [];
  const opened = [];
  let loads = 0;
  class DiscordSDK {
    constructor(clientId) {
      created.push(clientId);
      this.commands = { openExternalLink: async ({ url }) => { opened.push(url); } };
    }
  }
  const load = async () => {
    loads += 1;
    return { DiscordSDK, patchUrlMappings: () => assert.fail('no request is rewritten') };
  };
  const listeners = {};
  const globals = {
    location: { hostname: 'fitdle.test', origin: 'https://fitdle.test' },
    document: { referrer: '', addEventListener: (type, listener) => { listeners[type] = listener; } },
  };
  const before = Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  try {
    // A normal site that merely carries frame_id loads nothing.
    await startActivityLinks({ load });
    assert.equal(loads, 0);
    Object.assign(globals.location, { hostname: host, origin: `https://${host}` });
    await startActivityLinks({ load });
    assert.deepEqual(created, ['123456789012345678']);
    listeners.click({
      type: 'click',
      target: { closest: () => ({ href: 'https://example.test/repo/issues' }) },
      preventDefault: () => {},
    });
    assert.deepEqual(opened, ['https://example.test/repo/issues']);
  } finally {
    for (const [name, descriptor] of before) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  }
});

test('the vendored SDK rewrites requests and images, then greets the Discord client', async () => {
  const host = '123456789012345678.discordsays.com';
  const location = {
    protocol: 'https:', host, hostname: host, origin: `https://${host}`, search: `?${DISCORD_QUERY}`,
  };
  const requests = [];
  const messages = [];
  class Element {
    constructor(src) { this.src = src; this.tagName = 'IMG'; }
    hasAttribute() { return true; }
    getAttribute() { return this.src; }
    setAttribute(name, value) { this.src = value; }
    hasChildNodes() { return false; }
  }
  const images = [
    new Element(`${manifest.images.baseUrl}/types/587/render?size=512`),
    new Element('assets/brand/favicon.svg'),
  ];
  let observe = null;
  let click = null;
  const document = {
    referrer: 'https://discord.com/',
    querySelectorAll: () => images,
    addEventListener: (type, listener) => { if (type === 'click') click = listener; },
  };
  const globals = {
    location,
    document,
    window: {
      location,
      document,
      fetch: async (input) => { requests.push(String(input)); },
      parent: { postMessage: (data, origin) => messages.push({ data, origin }) },
      addEventListener: () => {},
    },
    HTMLElement: Element,
    MutationObserver: class {
      constructor(callback) { observe = callback; }
      observe() {}
    },
    XMLHttpRequest: class { open() {} },
  };
  const before = Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  try {
    await startActivity(manifest);
    const cases = [
      [`${manifest.zkillboard.baseUrl}/api/killID/1/`, '/zkb/api/killID/1/'],
      [`${manifest.esi.baseUrl}/characters/1?compatibility_date=2026-01-01`, '/esi/characters/1?compatibility_date=2026-01-01'],
      [`${manifest.sde.apiBase}/latest/types/34.json`, '/sde/tranquility/latest/types/34.json'],
      ['/api/v1/meta', '/api/v1/meta'],
    ];
    for (const [url] of cases) await window.fetch(url);
    assert.deepEqual(requests, cases.map(([, mapped]) => `https://${host}${mapped}`));
    assert.equal(images[0].src, `https://${host}/images/types/587/render?size=512`);
    assert.equal(images[1].src, 'assets/brand/favicon.svg');
    const later = new Element(`${manifest.images.baseUrl}/corporations/1000113/logo?size=128`);
    observe([{ type: 'childList', addedNodes: [later] }]);
    assert.equal(later.src, `https://${host}/images/corporations/1000113/logo?size=128`);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].origin, 'https://discord.com/');
    const [, handshake] = messages[0].data;
    assert.equal(handshake.client_id, '123456789012345678');
    assert.equal(handshake.frame_id, 'f-1');
    // A killmail link goes to the Discord client with its public address.
    const link = `${manifest.zkillboard.baseUrl}/kill/1/`;
    let prevented = false;
    click({
      type: 'click',
      target: { closest: () => ({ href: link }) },
      preventDefault: () => { prevented = true; },
    });
    assert.equal(prevented, true);
    assert.equal(messages.length, 2);
    const [, command] = messages[1].data;
    assert.equal(command.cmd, 'OPEN_EXTERNAL_LINK');
    assert.deepEqual(command.args, { url: link });
  } finally {
    for (const [name, descriptor] of before) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  }
});

function fakeElement() {
  const classes = new Set();
  const properties = {};
  return {
    attributes: {},
    children: [],
    properties,
    classes,
    textContent: '',
    style: { setProperty: (name, value) => { properties[name] = value; } },
    classList: { toggle: (name, on) => { if (on) classes.add(name); else classes.delete(name); } },
    setAttribute(name, value) { this.attributes[name] = value; },
    append(node) { this.children.push(node); },
  };
}

test('the small-window screen shows a running Timed clock in large digits', () => {
  let time = '';
  let tick = null;
  const doc = { createElement: fakeElement, body: { append: () => {} } };
  const screen = addMiniScreen(doc, () => time, (run) => { tick = run; });
  const [clock] = screen.children;
  assert.equal(clock.className, 'activity-mini-clock');
  tick();
  assert.equal(screen.classes.has('is-timing'), false);
  for (const next of ['00:00', '12:34', '1:02:03']) {
    time = next;
    tick();
    assert.equal(clock.textContent, next);
    assert.equal(clock.properties['--chars'], String(next.length));
    assert.equal(screen.classes.has('is-timing'), true);
  }
  // The clock stopped: the boot screen is back.
  time = '';
  tick();
  assert.equal(clock.textContent, '');
  assert.equal(screen.classes.has('is-timing'), false);
  // The page's own format, and only while its Timed clock runs.
  assert.match(read('js/main.js'), /return isTimed\(\) && state\.timerStarted && state\.status === 'playing' \? formatElapsed\(currentElapsed\(\)\) : '';/);
  const css = read('styles/photon.css');
  assert.match(css, /\.activity-mini\.is-timing > :not\(\.activity-mini-clock\) \{\s*display: none;/);
  assert.match(css, /\.activity-mini\.is-timing \.activity-mini-clock \{[^}]*var\(--chars\)/);
});

test('the small-window screen has no text and exists in Activity mode only', () => {
  const added = [];
  const doc = { createElement: fakeElement, body: { append: (node) => added.push(node) } };
  const screen = addMiniScreen(doc, undefined, () => {});
  assert.deepEqual(added, [screen]);
  assert.equal(screen.className, 'boot-screen activity-mini');
  assert.equal(screen.attributes['aria-hidden'], 'true');
  assert.equal(screen.innerHTML.replace(/<[^>]*>/g, '').trim(), '');
  assert.match(screen.innerHTML, /data-boot-logos/);
  assert.match(read('js/main.js'), /if \(ACTIVITY\) addMiniScreen\(document, runningClockText\)/);
  assert.equal(read('index.html').includes('activity-mini'), false);
  // Hidden unless the window is small.
  assert.match(read('styles/photon.css'), /\.activity-mini\.boot-screen \{\s*display: none;/);
});

test('the SDK is shipped and loaded in Activity mode only', () => {
  const main = read('js/main.js');
  assert.match(main, /if \(ACTIVITY\) await startActivity\(manifest\)/);
  // An Activity signs in only where the service switched it on; the website as before.
  assert.match(main, /if \(ACTIVITY\) return Boolean\(state\.meta\?\.features\?\.activityLogin\)/);
  assert.match(main, /return Boolean\(state\.meta\?\.features\?\.sso\)/);
  for (const file of fs.readdirSync(path.join(ROOT, 'js')).filter((name) => name.endsWith('.js'))) {
    assert.doesNotMatch(read(`js/${file}`), /(from|import)\s*['"][^'"]*discord-sdk/, file);
  }
  assert.equal(read('index.html').includes('discord'), false);
  assert.ok(fs.existsSync(path.join(ROOT, 'dist', 'vendor', 'discord-sdk', 'embedded-app-sdk.js')));
});
