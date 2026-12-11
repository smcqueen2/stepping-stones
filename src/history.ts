import './style.css';
import './history.css';
import { mountHistoryTimeline } from './lib/history-timeline';

const timeline = document.querySelector<HTMLElement>('.history-timeline');
if (timeline) {
  const dispose = mountHistoryTimeline(timeline);
  import.meta.hot?.dispose(dispose);
}
