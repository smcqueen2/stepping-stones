/** Inspect time-ordered chart points with a pointer or the keyboard. */
export function bindChartInspector(inspector: HTMLElement, { count, width, position, initial, read }: {
  count: number;
  width: number;
  position: (index: number) => number;
  initial: number;
  read: (index: number) => string;
}) {
  inspector.classList.add('chart-inspector');
  inspector.tabIndex = 0;
  inspector.setAttribute('role', 'slider');
  inspector.setAttribute('aria-description', 'Use the arrow keys to inspect the readings.');
  inspector.setAttribute('aria-valuemin', '1');
  inspector.setAttribute('aria-valuemax', String(count));
  let selected = -1;

  function select(index: number) {
    if (selected === index) return;
    selected = index;
    inspector.setAttribute('aria-valuenow', String(index + 1));
    inspector.setAttribute('aria-valuetext', read(index));
  }

  function selectAtPointer(event: PointerEvent) {
    const bounds = inspector.getBoundingClientRect();
    if (!bounds.width) return;
    const target = (event.clientX - bounds.left) / bounds.width * width;
    let low = 0;
    let high = count - 1;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (position(middle) < target) low = middle + 1;
      else high = middle;
    }
    const previous = low - 1;
    select(previous >= 0 && target - position(previous) <= position(low) - target ? previous : low);
  }

  inspector.addEventListener('pointermove', selectAtPointer);
  inspector.addEventListener('pointerdown', selectAtPointer);
  inspector.addEventListener('keydown', event => {
    let next: number;
    switch (event.key) {
      case 'ArrowLeft': case 'ArrowDown': next = selected - 1; break;
      case 'ArrowRight': case 'ArrowUp': next = selected + 1; break;
      case 'Home': next = 0; break;
      case 'End': next = count - 1; break;
      default: return;
    }
    event.preventDefault();
    select(Math.max(0, Math.min(next, count - 1)));
  });
  select(initial);
}
