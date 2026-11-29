/**
 * Terms of Service and Privacy Policy pages and their footer links.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { LOCALES } from '../js/i18n.js';
import { ENGLISH_ONLY_NOTES, LEGAL_LANGS, LEGAL_PAGES, renderLegalPage } from '../scripts/legal-pages.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const OPTIONS = { siteUrl: 'https://fitdle.test/', issuesUrl: 'https://example.test/repo/issues' };

test('both documents exist in English and Chinese with every placeholder filled', () => {
  for (const page of LEGAL_PAGES) {
    const html = renderLegalPage(page, OPTIONS);
    for (const lang of LEGAL_LANGS) assert.ok(html.includes(`data-doc="${lang}"`), `${page} ${lang}`);
    assert.ok(html.includes(`rel="canonical" href="https://fitdle.test/${page}"`));
    assert.ok(html.includes('href="https://example.test/repo/issues"'));
    assert.doesNotMatch(html.split('<script>')[0], /\{(site|issues|notice)\}/);
    assert.doesNotMatch(html, /[\w.+-]+@[\w-]+\.\w+/);
    // Both languages have the same number of sections.
    const sections = html.split('<article ').slice(1).map((article) => article.split('<h2>').length);
    assert.equal(sections[0], sections[1], page);
  }
  assert.match(renderLegalPage('terms', OPTIONS), /Fenris Creations \(formerly CCP hf\. \/ CCP Games\)/);
  assert.deepEqual([...LEGAL_LANGS, ...Object.keys(ENGLISH_ONLY_NOTES)].sort(), [...LOCALES].sort());
});

/** Run the page's own script against a minimal document. */
function openPage({ stored = null, languages = ['en-US'], hash = '', search = '' } = {}) {
  const script = renderLegalPage('terms', OPTIONS).split('<script>')[1].split('</script>')[0];
  const element = (dataset = {}, href = '') => ({
    dataset, href, hidden: false, textContent: '',
    getAttribute() { return href; }, setAttribute() {}, removeAttribute() {},
  });
  const docs = LEGAL_LANGS.map((lang) => element({ doc: lang, title: lang }));
  const note = { ...element(), hidden: true };
  const frameLinks = [element({}, './'), element({}, 'privacy.html')];
  const document = {
    documentElement: {},
    querySelector: () => note,
    querySelectorAll: (selector) => {
      if (selector === '[data-doc]') return docs;
      return selector === '[data-lang]' ? [] : frameLinks;
    },
  };
  vm.runInNewContext(script, {
    document,
    location: { hash, search },
    localStorage: { getItem: () => stored },
    navigator: { languages },
    URLSearchParams,
    addEventListener() {},
    // The module cannot be imported here; the page only warns then.
    console: { warn() {} },
  });
  return {
    shown: docs.filter((doc) => !doc.hidden).map((doc) => doc.dataset.doc),
    note: note.hidden ? '' : note.textContent,
    links: frameLinks.map((link) => link.href),
  };
}

test('the page follows the app language and notes when only English is available', () => {
  assert.deepEqual(openPage().shown, ['en']);
  assert.equal(openPage().note, '');
  assert.deepEqual(openPage({ languages: ['zh-TW'] }).shown, ['zh']);
  const german = openPage({ stored: 'de', languages: ['zh-CN'] });
  assert.deepEqual(german.shown, ['en']);
  assert.equal(german.note, ENGLISH_ONLY_NOTES.de);
  const chosen = openPage({ stored: 'ja', hash: '#zh' });
  assert.deepEqual(chosen.shown, ['zh']);
  assert.equal(chosen.note, '');
});

test('inside an Activity the links of the page keep Discord parameters', () => {
  assert.deepEqual(openPage().links, ['./', 'privacy.html']);
  assert.deepEqual(openPage({ search: '?frame_id=f&guild_id=2' }).links, [
    './?frame_id=f&guild_id=2', 'privacy.html?frame_id=f&guild_id=2',
  ]);
});

test('only inside an Activity the page loads the link module, versioned by the build', () => {
  const script = renderLegalPage('terms', OPTIONS).split('<script>')[1].split('</script>')[0];
  assert.match(script, /if \(new URLSearchParams\(location\.search\)\.has\('frame_id'\)\) \{[^]*import\('\.\/js\/activity\.js'\)[^]*startActivityLinks\(\)/);
  for (const page of LEGAL_PAGES) {
    assert.match(read(`dist/${page}.html`), /import\('\.\/js\/activity\.js\?v=[\w.-]+'\)/, page);
  }
});

test('the build writes the pages and the footer links to them', () => {
  const main = read('js/main.js');
  for (const page of LEGAL_PAGES) {
    assert.ok(main.includes(`legalLinkHtml('${page}', t('footer.${page}'))`), page);
    assert.ok(fs.existsSync(path.join(ROOT, 'dist', `${page}.html`)), `${page}.html`);
  }
  assert.match(main, /activityHomeHref\(location\.href, href\)/);
});
