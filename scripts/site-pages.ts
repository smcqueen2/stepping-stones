import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { escapeHtml } from './html';
import { renderHistoryTimeline } from './history-markup';

const site = 'https://ogmore-stepping-stones.github.io';
const siteName = 'Ogmore Stepping Stones';
const shareImage = `${site}/images/ogmore-share.jpg`;
const shareImageAlt = 'Watercolour of Ogmore Castle and stepping stones across the River Ewenny, titled Ogmore Stepping Stones.';

const pages = [
  {
    path: '/',
    title: 'Ogmore Stepping Stones | River & Tide Conditions',
    description: 'Check river levels, estimated tide times and the crossing outlook at Ogmore Castle, and explore the history of the stepping stones.',
  },
  {
    path: '/history/',
    title: 'Ogmore Castle History | Ogmore Stepping Stones',
    description: 'Explore an illustrated timeline of Ogmore Castle, the River Ewenny crossing, Ewenny Priory and Merthyr Mawr, with historical sources.',
  },
  {
    path: '/about/',
    title: 'About the project | Ogmore Stepping Stones',
    description: 'Meet the free, open-source Ogmore Stepping Stones project and find out how river readings, tides and community reports inform the crossing outlook.',
  },
];

export const siteEntries = pages.map(page => resolve(`.${page.path}index.html`));

type Page = (typeof pages)[number];

function pageMetadata(page: Page): string {
  const url = site + page.path;
  const social = {
    'og:type': 'website',
    'og:site_name': siteName,
    'og:locale': 'en_GB',
    'og:title': page.title,
    'og:description': page.description,
    'og:url': url,
    'og:image': shareImage,
    'og:image:type': 'image/jpeg',
    'og:image:width': '1200',
    'og:image:height': '630',
    'og:image:alt': shareImageAlt,
  };
  return [
    `<title>${escapeHtml(page.title)}</title>`,
    `<meta name="description" content="${escapeHtml(page.description)}" />`,
    `<link rel="canonical" href="${url}" />`,
    ...Object.entries(social).map(([property, value]) => `<meta property="${property}" content="${escapeHtml(value)}" />`),
    '<meta name="twitter:card" content="summary_large_image" />',
    ...(page.path === '/' ? [`<script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org', '@type': 'WebSite', name: siteName, url,
    })}</script>`] : []),
  ].join('\n    ');
}

function pageHeader(page: Page): string {
  const home = page.path === '/';
  const prefix = home ? './' : '../';
  const current = (path: string) => path === page.path ? ' aria-current="page"' : '';
  const brand = `<a class="brand" href="${prefix}"${current('/')}>Ogmore <span>Stepping stones</span></a>`;
  return `<a class="skip-link" href="#top">Skip to content</a>
    <header class="site-header">
      <div class="header-inner">
        ${home ? `<h1 class="brand-heading">${brand}</h1>` : brand}
        <nav class="section-nav" aria-label="Crossing information">
          <span class="location-label">Ogmore-by-Sea · Wales</span>
          <a href="${prefix}history/"${current('/history/')}>History</a>
          <a href="${prefix}about/"${current('/about/')}>About</a>
          <button id="theme-toggle" class="theme-toggle" type="button" hidden>
            <span class="theme-toggle-icon" aria-hidden="true"></span>
            <span class="theme-toggle-label">Dark</span>
          </button>
        </nav>
      </div>
    </header>`;
}

export function sitePages(): Plugin {
  const sharedHead = new URL('../src/partials/head.html', import.meta.url);

  return {
    name: 'site-pages',
    transformIndexHtml: {
      order: 'pre',
      handler(html, context) {
        const page = pages[siteEntries.indexOf(resolve(context.filename))];
        if (!page) return html;
        const result = html.replace('<!-- site:head -->', () => `${pageMetadata(page)}\n${readFileSync(sharedHead, 'utf8').trimEnd()}`)
          .replace('<!-- site:header -->', () => pageHeader(page));
        return page.path === '/history/' ? result.replace('<!-- site:history -->', renderHistoryTimeline) : result;
      },
    },
    generateBundle() {
      const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map(page => `  <url><loc>${site}${page.path}</loc></url>`).join('\n')}
</urlset>
`;
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap });
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: `User-agent: *\nAllow: /\n\nSitemap: ${site}/sitemap.xml\n` });
    },
  };
}
