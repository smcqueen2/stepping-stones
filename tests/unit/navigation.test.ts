// @vitest-environment jsdom
import { installNavigation } from '../../src/lib/navigation';

let dispose: () => void;
beforeEach(() => {
  history.replaceState(null, '', '/');
  document.body.innerHTML = `<main id="top" tabindex="-1">
      <a href="about/">About</a><a href="history/">History</a>
      <a href="#report" data-open-dialog>Report</a><a href="#live" data-open-dialog>Readings</a>
    </main>
    <dialog id="report" class="app-dialog"><button data-close-dialog>Close report</button></dialog>
    <dialog id="live" class="app-dialog"><button data-close-dialog>Close readings</button></dialog>`;
  document.querySelectorAll('dialog').forEach(dialog => {
    dialog.showModal = vi.fn(() => { dialog.setAttribute('open', ''); });
    dialog.close = vi.fn(() => { dialog.removeAttribute('open'); dialog.dispatchEvent(new Event('close')); });
  });
});
afterEach(() => { dispose(); document.body.innerHTML = ''; });

function link(href: string) { return document.querySelector<HTMLAnchorElement>(`a[href="${href}"]`)!; }
function openDialog() { return document.querySelector<HTMLDialogElement>('dialog[open]'); }

it('opens a direct report link and clears the fragment when closed', () => {
  history.replaceState(null, '', '/?from=about#report');
  dispose = installNavigation();
  expect(openDialog()?.id).toBe('report');
  openDialog()!.querySelector('button')!.click();
  expect(openDialog()).toBeNull();
  expect(location.search).toBe('?from=about');
  expect(location.hash).toBe('');
});

it('returns to the original fragment when switching and closing a dialog', () => {
  history.replaceState(null, '', '#top');
  dispose = installNavigation();
  link('#report').click();
  expect(location.hash).toBe('#report');
  expect(openDialog()?.id).toBe('report');
  link('#live').click();
  expect(location.hash).toBe('#live');
  expect(openDialog()?.id).toBe('live');
  openDialog()!.querySelector('button')!.click();
  expect(location.hash).toBe('#top');
  expect(openDialog()).toBeNull();
});

it('closes the dialog when going back without rewriting the destination', () => {
  dispose = installNavigation();
  link('#report').click();
  history.replaceState(null, '', '/?from=visitor');
  window.dispatchEvent(new PopStateEvent('popstate'));
  expect(openDialog()).toBeNull();
  expect(location.pathname + location.search + location.hash).toBe('/?from=visitor');
});

it('leaves native page navigation and modified dialog clicks to the browser', () => {
  dispose = installNavigation();
  for (const [href, ctrlKey] of [['about/', false], ['history/', false], ['#report', true]] as const) {
    const event = new MouseEvent('click', { ctrlKey, bubbles: true, cancelable: true });
    let prevented: boolean | undefined;
    window.addEventListener('click', click => {
      prevented = click.defaultPrevented;
      click.preventDefault(); // jsdom cannot load a new document.
    }, { once: true });
    link(href).dispatchEvent(event);
    expect(prevented).toBe(false);
  }
  expect(openDialog()).toBeNull();
});
