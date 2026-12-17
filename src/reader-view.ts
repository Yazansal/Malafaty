// Geometry and input handling shared by the two PDF panes.
export function pointRotation([x, y]: [number, number], degrees: number): [number, number] {
  switch (degrees) {
    case 90:
      return [1 - y, x];
    case 180:
      return [1 - x, 1 - y];
    case 270:
      return [y, 1 - x];
    default:
      return [x, y];
  }
}
export function pageAt(list: HTMLElement, position: number): number {
  const surfaces = list.children;
  const at = (index: number) => surfaces[index] as HTMLElement;
  let first = 0,
    last = surfaces.length - 1;
  while (first < last) {
    const middle = Math.floor((first + last) / 2);
    if (at(middle).offsetTop + at(middle).offsetHeight <= position) first = middle + 1;
    else last = middle;
  }
  return first;
}
export function readingIndex(list: HTMLElement, viewport: HTMLElement): number {
  const top = viewport.scrollTop;
  if (top > 0 && top + viewport.clientHeight >= viewport.scrollHeight - 1) return list.childElementCount - 1;
  return pageAt(list, top + viewport.clientHeight / 2);
}
export function sheetTop(viewport: HTMLElement, sheet: HTMLElement): number {
  const inset = viewport.hasAttribute('data-paged')
    ? Math.max(10, (viewport.clientHeight - sheet.offsetHeight) / 2)
    : 10;
  return sheet.offsetTop - inset;
}
export function bindReaderInput(
  viewport: HTMLElement,
  navigate: (delta: number) => void,
  magnify: (step: number) => void,
  locked: () => boolean,
): void {
  let last = 0,
    direction = 0,
    distance = 0,
    turned = false;
  viewport.addEventListener(
    'wheel',
    (event) => {
      if (!event.deltaY) return;
      const sign = Math.sign(event.deltaY);
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        if (!locked()) magnify(-sign);
        return;
      }
      if (
        !viewport.hasAttribute('data-paged') ||
        event.shiftKey ||
        Math.abs(event.deltaX) > Math.abs(event.deltaY)
      )
        return;
      event.preventDefault();
      if (locked()) return;
      // Wheel notches are discrete. Coalesce the momentum events of a touchpad swipe.
      const now = event.timeStamp;
      const pixels = Math.abs(event.deltaY);
      const notch = event.deltaMode !== 0 || pixels === 100 || pixels === 120;
      if (now - last > 145 || direction !== sign) {
        turned = false;
        distance = 0;
      }
      last = now;
      direction = sign;
      distance += pixels;
      if (notch || (!turned && distance >= 14)) {
        turned = true;
        navigate(sign);
      }
    },
    { passive: false },
  );
  viewport.addEventListener('keydown', (event) => {
    if (event.target instanceof HTMLTextAreaElement) return;
    if (event.ctrlKey || event.metaKey || event.altKey || locked()) return;
    const paged = viewport.hasAttribute('data-paged');
    if (
      event.key === 'PageUp' ||
      event.key === 'PageDown' ||
      (paged && ['ArrowDown', 'ArrowUp', ' '].includes(event.key))
    ) {
      event.preventDefault();
      navigate(
        event.key === 'PageUp' || event.key === 'ArrowUp' || (event.key === ' ' && event.shiftKey) ? -1 : 1,
      );
    }
  });
}
