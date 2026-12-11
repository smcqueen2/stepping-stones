/** Keep the three interactive dialogs directly linkable from the crossing page. */
export function installNavigation(): () => void {
  const dialogs = Array.from(document.querySelectorAll<HTMLDialogElement>('dialog.app-dialog'));
  let active: HTMLDialogElement | undefined;

  function sync(): void {
    const target = dialogs.find(dialog => `#${dialog.id}` === location.hash);
    if (active !== target) {
      const previous = active;
      active = target;
      previous?.close();
    }
    if (target && !target.open) target.showModal();
  }

  function click(event: MouseEvent): void {
    if (!(event.target instanceof Element)) return;
    const target = event.target;
    const settings = document.querySelector<HTMLDetailsElement>('.scene-settings[open]');
    if (settings && !settings.contains(target)) settings.open = false;

    const link = target.closest<HTMLAnchorElement>('a[data-open-dialog]');
    if (link && !event.defaultPrevented && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && event.button === 0
      && dialogs.some(dialog => `#${dialog.id}` === link.hash)) {
      event.preventDefault();
      if (location.hash !== link.hash) {
        const returnHash = active ? history.state?.dialogReturnHash : location.hash;
        history.pushState({ dialogReturnHash: returnHash }, '', link.hash);
      }
      sync();
    }

    if (target.closest('[data-close-dialog]')) target.closest<HTMLDialogElement>('dialog')?.close();
    if (target instanceof HTMLDialogElement && target.open) {
      const box = target.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) target.close();
    }
  }

  function closed(event: Event): void {
    if (active !== event.target || active?.open) return;
    active = undefined;
    history.replaceState(null, '', `${location.pathname}${location.search}${history.state?.dialogReturnHash ?? ''}`);
  }

  function keydown(event: KeyboardEvent): void {
    const settings = document.querySelector<HTMLDetailsElement>('.scene-settings[open]');
    if (event.key === 'Escape' && settings) {
      settings.open = false;
      settings.querySelector('summary')?.focus();
    }
  }

  document.addEventListener('click', click);
  document.addEventListener('keydown', keydown);
  window.addEventListener('hashchange', sync);
  window.addEventListener('popstate', sync);
  dialogs.forEach(dialog => dialog.addEventListener('close', closed));
  sync();
  return () => {
    document.removeEventListener('click', click);
    document.removeEventListener('keydown', keydown);
    window.removeEventListener('hashchange', sync);
    window.removeEventListener('popstate', sync);
    dialogs.forEach(dialog => dialog.removeEventListener('close', closed));
    active?.close();
  };
}
