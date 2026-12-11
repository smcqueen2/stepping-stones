/** Enhance the static chapters with the scroll-following timeline and chapter jumps. */
export function mountHistoryTimeline(root: HTMLElement) {
  const rail = root.querySelector<HTMLElement>('.history-rail')!;
  const dates = rail.querySelector<HTMLElement>('nav')!;
  const articles = Array.from(root.querySelectorAll<HTMLElement>('.history-chapter'));
  const dateButtons = Array.from(dates.querySelectorAll<HTMLButtonElement>('[data-history-index]'));
  const backToTop = root.querySelector<HTMLButtonElement>('.history-back-to-top')!;
  rail.hidden = false;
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
    if (disposed || document.hidden) return;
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
    if (frame === undefined && !disposed && !document.hidden) frame = window.requestAnimationFrame(update);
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
      document.getElementById('history-title')?.focus({ preventScroll: true });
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
  markCurrent(0);
  schedule();
  return () => {
    disposed = true;
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    window.removeEventListener('scroll', schedule);
    window.removeEventListener('resize', schedule);
    document.removeEventListener('visibilitychange', schedule);
    root.removeEventListener('click', click);
    root.removeEventListener('keydown', keydown);
    root.removeEventListener('toggle', schedule, true);
    rail.hidden = true;
    backToTop.hidden = true;
  };
}
