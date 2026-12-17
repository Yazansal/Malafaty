export function moved<T>(items: readonly T[], from: number, to: number): T[] {
  const result = items.slice();
  const [item] = result.splice(from, 1);
  result.splice(to, 0, item);
  return result;
}

// Pointer capture keeps dragging inside the webview, including when desktop file drop is enabled.
export function bindPageOrder(list: HTMLElement, onMove: (from: number, to: number) => void): void {
  let drag:
    | {
        pointer: number;
        from: number;
        to: number;
        x: number;
        y: number;
        active: boolean;
        item: HTMLElement;
        handle: HTMLElement;
      }
    | undefined;
  let frame = 0,
    lastX = 0,
    lastY = 0;
  const scroller = list.closest<HTMLElement>('[data-reader-pages],main');

  function dropTarget(): void {
    if (!drag?.active) return;
    const bounds = list.getBoundingClientRect();
    if (lastX < bounds.left || lastX > bounds.right || lastY < bounds.top || lastY > bounds.bottom) {
      drag.to = drag.from;
      list.querySelector('[data-drop-position]')?.removeAttribute('data-drop-position');
      return;
    }
    const target = document.elementFromPoint(lastX, lastY)?.closest<HTMLElement>('[data-order-index]');
    if (!target || !list.contains(target)) return;
    const to = Number(target.dataset.orderIndex);
    drag.to = to;
    list.querySelector('[data-drop-position]')?.removeAttribute('data-drop-position');
    if (to !== drag.from) target.dataset.dropPosition = to > drag.from ? 'after' : 'before';
  }
  function scroll(): void {
    frame = 0;
    if (!drag?.active || !scroller) return;
    const box = scroller.getBoundingClientRect();
    if (lastX < box.left || lastX > box.right || lastY < box.top - 36 || lastY > box.bottom + 36) return;
    const delta = lastY > box.bottom - 34 ? 12 : lastY < box.top + 34 ? -12 : 0;
    if (!delta) return;
    const top = scroller.scrollTop;
    scroller.scrollTop += delta;
    if (scroller.scrollTop !== top) {
      dropTarget();
      frame = requestAnimationFrame(scroll);
    }
  }
  function end(event: PointerEvent, commit: boolean): void {
    if (!drag || drag.pointer !== event.pointerId) return;
    const { from, to, active, handle, item, pointer } = drag;
    drag = undefined;
    cancelAnimationFrame(frame);
    frame = 0;
    delete item.dataset.dragging;
    list.querySelector('[data-drop-position]')?.removeAttribute('data-drop-position');
    if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
    if (commit && active && from !== to) onMove(from, to);
  }
  list.onpointerdown = (event) => {
    const handle = (event.target as Element).closest<HTMLElement>('[data-page-grip]');
    const item = handle?.closest<HTMLElement>('[data-order-index]');
    if (!handle || !item || !event.isPrimary || event.button !== 0) return;
    const from = Number(item.dataset.orderIndex);
    drag = {
      pointer: event.pointerId,
      from,
      to: from,
      x: event.clientX,
      y: event.clientY,
      active: false,
      item,
      handle,
    };
    handle.setPointerCapture(event.pointerId);
  };
  list.onpointermove = (event) => {
    if (!drag || drag.pointer !== event.pointerId) return;
    lastX = event.clientX;
    lastY = event.clientY;
    if (!drag.active && Math.hypot(lastX - drag.x, lastY - drag.y) < 5) return;
    drag.active = true;
    drag.item.dataset.dragging = '';
    dropTarget();
    if (!frame) frame = requestAnimationFrame(scroll);
  };
  list.onpointerup = (event) => {
    lastX = event.clientX;
    lastY = event.clientY;
    dropTarget();
    end(event, true);
  };
  list.onpointercancel = list.onlostpointercapture = (event) => end(event, false);
  list.onkeydown = (event) => {
    const item = (event.target as Element)
      .closest<HTMLElement>('[data-page-grip]')
      ?.closest<HTMLElement>('[data-order-index]');
    if (!item) return;
    const rtl = getComputedStyle(list).direction === 'rtl';
    const step =
      event.key === 'ArrowUp' || event.key === (rtl ? 'ArrowRight' : 'ArrowLeft')
        ? -1
        : event.key === 'ArrowDown' || event.key === (rtl ? 'ArrowLeft' : 'ArrowRight')
          ? 1
          : 0;
    if (!step) return;
    event.preventDefault();
    const from = Number(item.dataset.orderIndex),
      to = from + step;
    if (to < 0 || to >= list.children.length) return;
    onMove(from, to);
    list.querySelector<HTMLElement>(`[data-order-index="${to}"] [data-page-grip]`)?.focus();
  };
}
