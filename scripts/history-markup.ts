import { artworkNotes, milestones, sources } from '../docs/design/historical-timeline/timeline-content.json';
import { escapeHtml } from './html';

const contentPath = '/docs/design/historical-timeline';
const reconstructions: Record<string, { file: string; width: number }> = {
  'stone-castle': { file: 'ogmore-castle-stepping-stones-view-v3.webp', width: 1672 },
  'damaged-castle': { file: 'ogmore-castle-revolt-aftermath-v1.webp', width: 1671 },
};

function sourceLinks(keys: string[]): string {
  return `<ul class="history-sources">${keys.map(key => {
    const source = sources[key as keyof typeof sources];
    return `<li><a href="${escapeHtml(source.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(source.name)}</a></li>`;
  }).join('')}</ul>`;
}

function chapter(milestone: (typeof milestones)[number], index: number): string {
  const finale = milestone.id === 'crossing';
  const reconstruction = reconstructions[milestone.image];
  const image = reconstruction ? `reconstruction/${reconstruction.file}` : `assets/${milestone.image}.webp`;
  const artLabel = escapeHtml(milestone.artLabel);
  const note = artworkNotes[milestone.image as keyof typeof artworkNotes];
  const label = `<p class="history-art-label">${artLabel}</p>`;
  const id = escapeHtml(milestone.id);
  return `<article class="history-chapter${finale ? ' history-chapter--finale' : ''}" id="history-period-${id}" aria-labelledby="history-chapter-${id}">
    <div class="history-scene">
      <img class="history-painting" src="${contentPath}/${image}" alt="${artLabel}" width="${reconstruction?.width ?? 1024}" height="${reconstruction ? 941 : 576}" decoding="async" loading="${index ? 'lazy' : 'eager'}">
      ${finale ? label : ''}
      <div class="history-caption">
        ${finale ? '' : `<p class="history-category">${escapeHtml(milestone.category)}</p>`}
        <p class="history-period">${escapeHtml(milestone.date)}</p>
        <h2 id="history-chapter-${id}" tabindex="-1">${escapeHtml(milestone.title)}</h2>
        <p class="history-summary">${escapeHtml(milestone.summary)}</p>
        ${finale ? '<a class="history-crossing-link" href="../">Check today’s crossing outlook →</a>' : sourceLinks(milestone.sources.slice(0, 2))}
      </div>
      ${finale ? '' : label}
    </div>
    <details class="history-notes">
      <summary>${finale ? 'About the crossing &amp; sources' : 'More about this period &amp; sources'}</summary>
      <div class="history-note-copy">
        <p>${escapeHtml(milestone.context)}</p>
        <p class="history-date-note">${escapeHtml(milestone.dateNote)}</p>
        ${sourceLinks(milestone.sources)}
        ${note ? `<div class="history-art-credit">
          <h3>About the illustration</h3>
          <p>${escapeHtml(note.text)}</p>
          ${note.sources.length ? sourceLinks(note.sources) : ''}
        </div>` : ''}
      </div>
    </details>
  </article>`;
}

export function renderHistoryTimeline(): string {
  const dates = milestones.map((milestone, index) => `<li>
    <button type="button" data-history-index="${index}" aria-label="${escapeHtml(`${milestone.date}: ${milestone.title}`)}" aria-controls="history-period-${escapeHtml(milestone.id)}">
      <span class="history-rail-date">${escapeHtml(milestone.shortDate)}</span><span class="history-rail-dot"></span>
    </button>
  </li>`);

  return `<section class="history-timeline" aria-label="Illustrated history of Ogmore, the Ewenny and Merthyr Mawr">
    <aside class="history-rail" hidden>
      <nav class="history-rail-navigation" aria-label="History timeline">
        <p class="history-rail-heading">Through time</p>
        <ol class="history-rail-list" style="--history-period-count: ${dates.length}">${dates.join('\n')}</ol>
      </nav>
    </aside>
    <button type="button" class="history-back-to-top" aria-label="Back to top of history" title="Back to top" hidden>
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m6 12 6-6 6 6M12 6v12"/></svg>
    </button>
    <div class="history-chapters">${milestones.map(chapter).join('\n')}</div>
  </section>`;
}
