import { artworkNotes as paintingNotes, milestones, sources as sourceCatalog } from '../../docs/design/historical-timeline/timeline-content.json';
import '../history.css';

const paintings: Record<string, string> = {
  dunes: new URL('../../docs/design/historical-timeline/assets/dunes.webp', import.meta.url).href,
  'early-fort': new URL('../../docs/design/historical-timeline/assets/early-fort.webp', import.meta.url).href,
  'stone-castle': new URL('../../docs/design/historical-timeline/reconstruction/ogmore-castle-stepping-stones-view-v3.webp', import.meta.url).href,
  'damaged-castle': new URL('../../docs/design/historical-timeline/reconstruction/ogmore-castle-revolt-aftermath-v1.webp', import.meta.url).href,
  priory: new URL('../../docs/design/historical-timeline/assets/priory.webp', import.meta.url).href,
  'present-castle': new URL('../../docs/design/historical-timeline/assets/present-castle.webp', import.meta.url).href,
  'candleston-v1': new URL('../../docs/design/historical-timeline/assets/candleston-v1.webp', import.meta.url).href,
  'st-teilo-v1': new URL('../../docs/design/historical-timeline/assets/st-teilo-v1.webp', import.meta.url).href,
  'entrance-v1': new URL('../../docs/design/historical-timeline/assets/entrance-v1.webp', import.meta.url).href,
  'courthouse-v1': new URL('../../docs/design/historical-timeline/assets/courthouse-v1.webp', import.meta.url).href,
  'inner-ward-v1': new URL('../../docs/design/historical-timeline/assets/inner-ward-v1.webp', import.meta.url).href,
  'lancaster-hall-v1': new URL('../../docs/design/historical-timeline/assets/lancaster-hall-v1.webp', import.meta.url).href,
  'merthyr-mawr-house-v1': new URL('../../docs/design/historical-timeline/assets/merthyr-mawr-house-v1.webp', import.meta.url).href,
  'warren-survey-v1': new URL('../../docs/design/historical-timeline/assets/warren-survey-v1.webp', import.meta.url).href,
  'warren-dune-slack-v1': new URL('../../docs/design/historical-timeline/assets/warren-dune-slack-v1.webp', import.meta.url).href,
};
const sources: Record<string, { name: string; url: string }> = sourceCatalog;
const artworkNotes: Record<string, { text: string; sources: string[] }> = paintingNotes;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function sourceLinks(keys: string[]) {
  const list = element('ul', 'history-sources');
  keys.forEach(key => {
    const source = sources[key];
    const item = element('li');
    const link = element('a', '', source.name);
    link.href = source.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    item.append(link);
    list.append(item);
  });
  return list;
}

/** A continuous, normally scrolling story with a floating reading-progress timeline. */
export function mountHistoryTimeline(host: HTMLElement) {
  const page = host.closest<HTMLElement>('[data-page-view]');
  const root = element('section', 'history-timeline');
  root.setAttribute('aria-label', 'Illustrated history of Ogmore, the Ewenny and Merthyr Mawr');
  const chapters = element('div', 'history-chapters');
  const articles = milestones.map((milestone, index) => {
    const isFinale = milestone.id === 'crossing';
    const article = element('article', 'history-chapter');
    if (isFinale) article.classList.add('history-chapter--finale');
    article.id = `history-period-${milestone.id}`;
    const headingId = `history-chapter-${milestone.id}`;
    article.setAttribute('aria-labelledby', headingId);
    const scene = element('div', 'history-scene');
    const painting = element('img', 'history-painting');
    painting.src = paintings[milestone.image];
    painting.alt = milestone.artLabel;
    const reconstruction = milestone.image === 'stone-castle' || milestone.image === 'damaged-castle';
    painting.width = milestone.image === 'damaged-castle' ? 1671 : reconstruction ? 1672 : 1024;
    painting.height = reconstruction ? 941 : 576;
    painting.decoding = 'async';
    painting.loading = index === 0 ? 'eager' : 'lazy';
    const caption = element('div', 'history-caption');
    const title = element('h2', '', milestone.title);
    title.id = headingId;
    title.tabIndex = -1;
    if (!isFinale) caption.append(element('p', 'history-category', milestone.category));
    caption.append(
      element('p', 'history-period', milestone.date),
      title,
      element('p', 'history-summary', milestone.summary),
    );
    const label = element('p', 'history-art-label', milestone.artLabel);
    if (isFinale) {
      const outlook = element('a', 'history-crossing-link', 'Check today’s crossing outlook →');
      outlook.href = '#top';
      outlook.dataset.openPage = '';
      caption.append(outlook);
      scene.append(painting, label, caption);
    } else {
      caption.append(sourceLinks(milestone.sources.slice(0, 2)));
      scene.append(painting, caption, label);
    }
    const notes = element('details', 'history-notes');
    notes.append(element('summary', '', isFinale ? 'About the crossing & sources' : 'More about this period & sources'));
    const noteCopy = element('div', 'history-note-copy');
    noteCopy.append(
      element('p', '', milestone.context),
      element('p', 'history-date-note', milestone.dateNote),
      sourceLinks(milestone.sources),
    );
    const artworkNote = artworkNotes[milestone.image];
    if (artworkNote) {
      const credit = element('div', 'history-art-credit');
      credit.append(element('h3', '', 'About the illustration'), element('p', '', artworkNote.text));
      if (artworkNote.sources.length) credit.append(sourceLinks(artworkNote.sources));
      noteCopy.append(credit);
    }
    notes.append(noteCopy);
    article.append(scene, notes);
    chapters.append(article);
    return article;
  });

  const rail = element('aside', 'history-rail');
  const dates = element('nav', 'history-rail-navigation');
  dates.setAttribute('aria-label', 'History timeline');
  dates.append(element('p', 'history-rail-heading', 'Through time'));
  const dateList = element('ol', 'history-rail-list');
  const dateButtons = milestones.map((milestone, index) => {
    const item = element('li');
    const button = element('button');
    button.type = 'button';
    button.dataset.historyIndex = String(index);
    button.setAttribute('aria-label', `${milestone.date}: ${milestone.title}`);
    button.setAttribute('aria-controls', articles[index].id);
    button.append(element('span', 'history-rail-date', milestone.shortDate), element('span', 'history-rail-dot'));
    item.append(button);
    dateList.append(item);
    return button;
  });
  dateList.style.setProperty('--history-period-count', String(dateButtons.length));
  dates.append(dateList);
  rail.append(dates);
  const backToTop = element('button', 'history-back-to-top');
  backToTop.type = 'button';
  backToTop.hidden = true;
  backToTop.setAttribute('aria-label', 'Back to top of history');
  backToTop.title = 'Back to top';
  backToTop.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m6 12 6-6 6 6M12 6v12"/></svg>';
  root.append(rail, backToTop, chapters);
  host.replaceChildren(root);
  let current = -1;
  let frame: number | undefined;
  let disposed = false;

  function markCurrent(index: number) {
    if (index !== current) {
      current = index;
      dateButtons.forEach((button, i) => {
        if (i === index) button.setAttribute('aria-current', 'location');
        else button.removeAttribute('aria-current');
        button.dataset.past = String(i < index);
      });
    }
    // On very short screens the rail scrolls independently, keeping the current date visible.
    if (dates.scrollHeight > dates.clientHeight) {
      const button = dateButtons[index];
      if (button.offsetTop < dates.scrollTop) dates.scrollTop = button.offsetTop;
      else if (button.offsetTop + button.offsetHeight > dates.scrollTop + dates.clientHeight) {
        dates.scrollTop = button.offsetTop + button.offsetHeight - dates.clientHeight;
      }
    }
  }

  function update() {
    frame = undefined;
    if (disposed || document.hidden || page?.hidden) return;
    backToTop.hidden = window.scrollY < 300;
    const line = Math.min(window.innerHeight * .38, 280);
    const tops = articles.map(article => article.getBoundingClientRect().top);
    let index = 0;
    tops.forEach((top, i) => { if (top <= line) index = i; });
    if (window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 1) {
      index = articles.length - 1;
    }
    markCurrent(index);
    const next = tops[index + 1];
    const fraction = next === undefined ? 0 : Math.max(0, Math.min(1, (line - tops[index]) / (next - tops[index])));
    root.style.setProperty('--history-progress', String((index + fraction) / (articles.length - 1)));
  }
  function schedule() {
    if (frame === undefined && !disposed && !document.hidden && !page?.hidden) frame = window.requestAnimationFrame(update);
  }
  function select(index: number) {
    if (!Number.isInteger(index) || index < 0 || index >= articles.length) return;
    markCurrent(index);
    articles[index].scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
    articles[index].querySelector('h2')?.focus({ preventScroll: true });
    schedule();
  }
  function click(event: MouseEvent) {
    if ((event.target as Element).closest('.history-back-to-top')) {
      window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
      page?.querySelector('h1')?.focus({ preventScroll: true });
      return;
    }
    const button = (event.target as Element).closest<HTMLButtonElement>('button[data-history-index]');
    if (button) select(Number(button.dataset.historyIndex));
  }
  function keydown(event: KeyboardEvent) {
    const target = event.target;
    if (!(target instanceof HTMLButtonElement) || target.dataset.historyIndex === undefined || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const i = Number(target.dataset.historyIndex);
    const index = event.key === 'ArrowDown' ? Math.min(i + 1, dateButtons.length - 1)
      : event.key === 'ArrowUp' ? Math.max(i - 1, 0) : event.key === 'Home' ? 0
      : event.key === 'End' ? dateButtons.length - 1 : undefined;
    if (index === undefined) return;
    event.preventDefault();
    // Moving within the timeline keeps keyboard focus in the timeline; Enter/Space jumps to the chapter.
    dateButtons[index].focus();
  }
  root.addEventListener('click', click);
  root.addEventListener('keydown', keydown);
  root.addEventListener('toggle', schedule, true);
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule);
  document.addEventListener('visibilitychange', schedule);
  const visibility = new MutationObserver(schedule);
  if (page) visibility.observe(page, { attributes: true, attributeFilter: ['hidden'] });
  markCurrent(0);
  schedule();
  return () => {
    disposed = true;
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    visibility.disconnect();
    window.removeEventListener('scroll', schedule);
    window.removeEventListener('resize', schedule);
    document.removeEventListener('visibilitychange', schedule);
    root.removeEventListener('click', click);
    root.removeEventListener('keydown', keydown);
    root.removeEventListener('toggle', schedule, true);
    root.remove();
  };
}
