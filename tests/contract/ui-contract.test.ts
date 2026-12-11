import { existsSync } from 'node:fs';
import { build } from 'vite';

const site = 'https://ogmore-stepping-stones.github.io';
let assets: Map<string, string>;
let files: Set<string>;

beforeAll(async () => {
  const result = await build({ logLevel: 'silent', build: { write: false } });
  if (!('output' in result)) throw new Error('Expected one production bundle');
  files = new Set(result.output.map(file => file.fileName));
  assets = new Map(result.output.flatMap(file =>
    file.type === 'asset' && typeof file.source === 'string' ? [[file.fileName, file.source]] : []));
}, 20_000);

describe('published page contract', () => {
  it('builds uniquely described pages with canonical URLs and a complete share preview', () => {
    const titles = new Set<string>();
    const descriptions = new Set<string>();
    for (const path of ['/', '/history/', '/about/']) {
      const html = assets.get(`${path.slice(1)}index.html`)!;
      expect(html).toContain(`<link rel="canonical" href="${site}${path}"`);
      expect(html).toContain(`<meta property="og:url" content="${site}${path}"`);
      expect(html).toContain(`<meta property="og:image" content="${site}/images/ogmore-share.jpg"`);
      expect(html).toContain('<meta property="og:image:alt" content="Watercolour of Ogmore Castle');
      expect(html).toContain('<meta name="twitter:card" content="summary_large_image"');
      expect(html.match(/<h1\b/g)).toHaveLength(1);
      titles.add(html.match(/<title>([^<]+)<\/title>/)![1]);
      descriptions.add(html.match(/<meta name="description" content="([^"]+)"/)![1]);
    }
    expect(titles.size).toBe(3);
    expect(descriptions.size).toBe(3);
    expect(existsSync('public/images/ogmore-share.jpg')).toBe(true);
    const home = assets.get('index.html')!;
    expect(home).toMatch(/<h1[^>]*><a[^>]*>Ogmore <span>Stepping stones/);
    const website = home.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)![1];
    expect(JSON.parse(website)).toMatchObject({ '@type': 'WebSite', name: 'Ogmore Stepping Stones', url: site + '/' });
  });

  it('lists only the canonical content pages in the sitemap and exposes it in robots.txt', () => {
    expect([...assets.get('sitemap.xml')!.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]))
      .toEqual(['/', '/history/', '/about/'].map(path => site + path));
    expect(assets.get('robots.txt')).toContain(`Allow: /\n\nSitemap: ${site}/sitemap.xml`);
  });

  it('includes all history chapters and their optimized illustrations in the static build', () => {
    const html = assets.get('history/index.html')!;
    const chapters = [...html.matchAll(/id="history-period-([^"]+)"/g)].map(match => match[1]);
    const artwork = [...html.matchAll(/<img class="history-painting" src="\.\.\/([^"]+)"/g)].map(match => match[1]);
    expect(chapters).toHaveLength(15);
    expect(chapters.at(-1)).toBe('crossing');
    expect(artwork).toHaveLength(chapters.length);
    expect(artwork.every(file => files.has(file))).toBe(true);
    expect(html).toContain('href="../about/"');
    expect(html).not.toContain('Loading the illustrated timeline');
    expect(assets.get('about/index.html')).toContain('href="../history/"');
  });

  it('keeps readings, forecast and reporting addressable from the crossing page', () => {
    const html = assets.get('index.html')!;
    for (const id of ['live', 'forecast', 'report']) {
      expect(html).toContain(`<dialog id="${id}"`);
      expect(html).toContain(`href="#${id}"`);
    }
    expect(html).toContain('href="./history/"');
    expect(html).toContain('href="./about/"');
    expect(html).toContain('id="observation-form"');
    expect(html).toContain('id="report-condition" name="condition" type="range"');
    expect(html).toContain('id="community-count"');
    expect(html).not.toContain('datetime-local');
    expect(html).toContain('id="observation-submit"');
  });
});
