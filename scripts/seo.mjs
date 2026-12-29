/**
 * What search engines read besides the page itself: structured data for
 * index.html, robots.txt and sitemap.xml.
 *
 * Addresses may contain the runtime origin placeholder, so these stay plain
 * strings that render-runtime-origin.mjs can rewrite at container start.
 */
import { LOCALES } from '../js/i18n.js';
import { LEGAL_PAGES } from './legal-pages.mjs';

const trim = (url) => String(url).replace(/\/+$/, '');

/** The page's own description, so the two never differ. */
function metaDescription(html) {
  const found = /<meta name="description" content="([^"]+)">/.exec(html)?.[1];
  if (!found) throw new Error('index.html has no description');
  return found.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

/** JSON-LD script element for index.html. */
export function structuredData(html, { siteUrl, repoUrl = '' }) {
  const home = `${trim(siteUrl)}/`;
  const description = metaDescription(html);
  const languages = LOCALES.map((locale) => (locale === 'zh' ? 'zh-CN' : locale));
  const data = {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', '@id': `${home}#website`, url: home, name: 'FITDLE', description, inLanguage: languages },
      {
        '@type': ['VideoGame', 'WebApplication'],
        '@id': `${home}#game`,
        url: home,
        name: 'FITDLE',
        alternateName: 'Fitting Identification, Testimony & Damage Ledger Evaluation',
        description,
        image: `${home}assets/share/og.png`,
        genre: ['Puzzle', 'Guessing game'],
        applicationCategory: 'GameApplication',
        operatingSystem: 'Any',
        gamePlatform: 'Web browser',
        browserRequirements: 'Requires JavaScript',
        playMode: ['SinglePlayer', 'MultiPlayer'],
        inLanguage: languages,
        isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        about: { '@type': 'VideoGame', name: 'EVE Online' },
        ...(repoUrl ? { sameAs: [repoUrl] } : {}),
      },
    ],
  };
  // "<" must not end the script element early.
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

export function robotsTxt(siteUrl) {
  return `User-agent: *\nAllow: /\n\nSitemap: ${trim(siteUrl)}/sitemap.xml\n`;
}

export function sitemapXml(siteUrl) {
  const urls = ['', ...LEGAL_PAGES].map((page) => `  <url><loc>${trim(siteUrl)}/${page}</loc></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>
`;
}
