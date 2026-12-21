// Only the editor borrows the app dock. Release its listeners when changing workspaces.
export function bindReaderLayout(editor: HTMLElement) {
  const events = new AbortController();
  const { signal } = events;
  const button = editor.querySelector<HTMLButtonElement>('[data-reading-view]')!;
  const ink = editor.querySelector<HTMLButtonElement>('[data-ink-toggle]')!;
  const options = editor.querySelector<HTMLElement>('#ink-options')!;
  const railHandle = editor.querySelector<HTMLElement>('[data-rail-handle]')!;
  const dockHandle = document.querySelector<HTMLElement>('.dock-handle')!;
  const reading = () => editor.hasAttribute('data-reading');
  const tabs = editor.querySelector<HTMLElement>('[data-editor-tabs]')!;
  const tabSize = new ResizeObserver(() => {
    tabs
      .querySelector('[aria-selected=true]')
      ?.parentElement?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  });
  tabSize.observe(tabs);
  signal.addEventListener('abort', () => tabSize.disconnect());
  tabs.addEventListener(
    'wheel',
    (event) => {
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.deltaX ||
        tabs.scrollWidth <= tabs.clientWidth
      )
        return;
      event.preventDefault();
      tabs.scrollLeft += event.deltaY * (getComputedStyle(tabs).direction === 'rtl' ? -1 : 1);
    },
    { passive: false, signal },
  );
  function palette(open: boolean) {
    options.hidden = !open;
    ink.setAttribute('aria-expanded', String(open));
  }
  // The handle, gap and panel behave as one target. A brief grace interval lets
  // the pointer cross the gap without reserving a transparent strip over the PDF.
  function reveal(handle: HTMLElement, panel: HTMLElement, enabled: () => boolean) {
    let timer = 0;
    const shown = () => handle.getAttribute('aria-expanded') === 'true';
    function set(open: boolean) {
      clearTimeout(timer);
      handle.setAttribute('aria-expanded', String(open));
    }
    function leave() {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (
          !panel.matches(':hover,:has(:focus-visible)') &&
          !handle.matches(':hover,:focus-visible') &&
          !(panel.contains(options) && !options.hidden)
        )
          set(false);
      }, 240);
    }
    for (const element of [handle, panel]) {
      element.addEventListener(
        'pointerenter',
        (event) => {
          if (enabled() && event.pointerType !== 'touch' && !event.buttons) set(true);
        },
        { signal },
      );
      element.addEventListener(
        'pointerleave',
        (event) => {
          if (event.pointerType !== 'touch') leave();
        },
        { signal },
      );
      element.addEventListener('focusout', leave, { signal });
    }
    handle.addEventListener(
      'click',
      (event) => {
        set(!(event instanceof PointerEvent && event.pointerType === 'touch' && shown()));
        if (!event.detail)
          panel.querySelector<HTMLElement>('a,button:enabled')?.focus({ preventScroll: true });
      },
      { signal },
    );
    handle.addEventListener(
      'focus',
      () => {
        if (handle.matches(':focus-visible')) set(true);
      },
      { signal },
    );
    document.addEventListener(
      'pointerdown',
      (event) => {
        if (event.target instanceof Node && !handle.contains(event.target) && !panel.contains(event.target))
          set(false);
      },
      { capture: true, signal },
    );
    signal.addEventListener('abort', () => set(false));
    return { shown, close: () => set(false) };
  }
  const rail = reveal(railHandle, editor.querySelector('.rail-content')!, reading);
  const dock = reveal(dockHandle, document.querySelector('.dock')!, () => true);
  ink.onmousedown = (event) => event.preventDefault();
  ink.onclick = () => palette(options.hidden);
  options.onkeydown = (event) => {
    if (
      event.key === 'Escape' ||
      (event.key === 'Enter' && event.target === options.querySelector('#pen-hex'))
    ) {
      event.preventDefault();
      event.stopPropagation();
      palette(false);
      ink.focus({ preventScroll: true });
    }
  };
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!options.hidden && event.target instanceof Element && !event.target.closest('.ink-controls'))
        palette(false);
    },
    { capture: true, signal },
  );
  editor.addEventListener(
    'focusin',
    (event) => {
      if (event.target instanceof Element && !event.target.closest('.ink-controls,.page-text-editor'))
        palette(false);
    },
    { signal },
  );
  function toggle() {
    const on = !reading();
    palette(false);
    rail.close();
    dock.close();
    editor.toggleAttribute('data-reading', on);
    button.setAttribute('aria-pressed', String(on));
    button.title = on ? 'Exit reading mode (Esc)' : 'Reading mode (F11)';
    // Keep the page and search input mounted so zoom, unsaved edits and selection survive.
    editor.dispatchEvent(new Event('readerviewchange'));
  }
  button.onclick = toggle;
  return {
    signal,
    toggle,
    showInk: () => palette(true),
    escape() {
      if (!options.hidden) {
        palette(false);
        return true;
      }
      if (dock.shown()) {
        dock.close();
        return true;
      }
      if (rail.shown()) {
        rail.close();
        return true;
      }
      if (reading()) {
        toggle();
        return true;
      }
      return false;
    },
    dispose: () => events.abort(),
  };
}
