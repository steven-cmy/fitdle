/**
 * What crawlers get: text without JavaScript, structured data, robots.txt and
 * sitemap.xml.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { LOCALES, MESSAGES } from '../js/i18n.js';
import { renderLegalPage } from '../scripts/legal-pages.mjs';
import { ORIGIN_SENTINEL, renderRuntimeOrigin } from '../scripts/render-runtime-origin.mjs';
import { robotsTxt, sitemapXml, structuredData } from '../scripts/seo.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('the page explains the game without JavaScript and the app replaces that text', () => {
  const html = read('index.html');
  const app = html.slice(html.indexOf('<div id="app">'), html.indexOf('</main>'));
  const intro = app.slice(app.indexOf('<main class="site-intro">'));
  for (const text of ['EVE Online', 'Wordle', 'killmail', 'Standard', 'Fitting Audit', 'Timed', 'Arbitration']) {
    assert.ok(intro.includes(text), text);
  }
  for (const text of ['猜船', '击毁报告', '标准', '装配审计', '计时', '仲裁复核']) assert.ok(intro.includes(text), text);
  // Hidden only while scripts run, and then only until the app takes over #app.
  assert.match(html, /classList\.add\('js'\)/);
  assert.match(read('styles/app.css'), /\.js \.site-intro,\s*html:not\(\.js\) \.boot-screen \{\s*display: none;/);
  assert.match(read('js/main.js'), /const app = \$\('#app'\);[\s\S]{0,300}app\.innerHTML = `/);
});

test('title and description are the same for search and previews', () => {
  const html = read('index.html');
  const title = /<title>([^<]+)<\/title>/.exec(html)[1];
  const description = /<meta name="description" content="([^"]+)">/.exec(html)[1];
  assert.match(title, /EVE Online/);
  assert.ok(description.length <= 160, `${description.length} characters`);
  for (const key of ['og:title', 'twitter:title']) assert.ok(html.includes(`"${key}" content="${title}"`), key);
  for (const key of ['og:description', 'twitter:description']) assert.ok(html.includes(`"${key}" content="${description}"`), key);
  // Search engines that run scripts read the title the app sets.
  assert.equal(MESSAGES.en['app.title'], title);
  for (const locale of LOCALES) assert.match(MESSAGES[locale]['app.title'], /^FITDLE — .*EVE Online/, locale);
});

test('structured data, robots.txt and sitemap.xml use the site address', () => {
  const script = structuredData(read('index.html'), { siteUrl: 'https://fitdle.test/', repoUrl: 'https://example.test/repo' });
  const data = JSON.parse(/^<script type="application\/ld\+json">(.+)<\/script>$/.exec(script)[1]);
  const game = data['@graph'].find((entry) => entry['@type'].includes('VideoGame'));
  assert.equal(game.url, 'https://fitdle.test/');
  assert.equal(game.inLanguage.length, LOCALES.length);
  assert.ok(read('index.html').includes(`content="${game.description}"`));
  assert.match(robotsTxt('https://fitdle.test/'), /^User-agent: \*\nAllow: \/\n\nSitemap: https:\/\/fitdle\.test\/sitemap\.xml\n$/);
  assert.deepEqual(
    [...sitemapXml('https://fitdle.test/').matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => url),
    ['https://fitdle.test/', 'https://fitdle.test/terms', 'https://fitdle.test/privacy'],
  );
});

test('the container start writes its address into robots.txt and sitemap.xml', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fitdle-seo-'));
  try {
    fs.writeFileSync(path.join(root, 'robots.txt'), robotsTxt(ORIGIN_SENTINEL));
    fs.writeFileSync(path.join(root, 'sitemap.xml'), sitemapXml(ORIGIN_SENTINEL));
    fs.writeFileSync(path.join(root, 'other.txt'), ORIGIN_SENTINEL);
    const { changed } = await renderRuntimeOrigin({ root, origin: 'https://fitdle.test' });
    assert.equal(changed, 2);
    assert.equal(fs.readFileSync(path.join(root, 'robots.txt'), 'utf8'), robotsTxt('https://fitdle.test'));
    assert.equal(fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8'), sitemapXml('https://fitdle.test'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a copy of another deployment names that one as canonical', () => {
  const html = renderLegalPage('terms', {
    siteUrl: 'https://copy.test/app', canonicalUrl: 'https://fitdle.test', issuesUrl: 'https://example.test/issues',
  });
  assert.ok(html.includes('rel="canonical" href="https://fitdle.test/terms"'));
  assert.ok(html.includes('https://copy.test/app'));
  assert.match(read('.github/workflows/ci.yml'), /CANONICAL_ORIGIN:/);
});

test('the built page has every placeholder filled', () => {
  const html = read('dist/index.html');
  assert.doesNotMatch(html, /__(SITE_URL|CANONICAL_URL|STRUCTURED_DATA|IMAGE_BASE)__/);
  const canonical = /<link rel="canonical" href="([^"]+)">/.exec(html)[1];
  const data = JSON.parse(/<script type="application\/ld\+json">(.+?)<\/script>/.exec(html)[1]);
  assert.ok(data['@graph'].every((entry) => entry.url === canonical));
});
