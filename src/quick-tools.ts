import { icon } from './icons.js';
import { tr } from './i18n.js';
import { editorTools, type EditorTool } from './pdf-canvas.js';

const tools = [
  ['text', 'Add Text', 'add_text'],
  ['highlight', 'Highlighter', 'ink_highlighter'],
  ['draw', 'Pencil', 'draw'],
  ['eraser', 'Eraser', 'erase_annotation'],
  ['redact', 'Redact', 'redact'],
] as const;

const colors = [
  ['Red', '#dc3340'],
  ['Orange', '#ffa762'],
  ['Yellow', '#f5ce42'],
  ['Green', '#66d09a'],
  ['Teal', '#27b8b1'],
  ['Blue', '#5eb8fa'],
  ['Indigo', '#4338ca'],
  ['Purple', '#b697fb'],
  ['Pink', '#f47dc1'],
  ['Black', '#15171f'],
];

type EditorActions = {
  prepare: (peer: boolean) => boolean;
  mode: () => EditorTool;
  setTool: (mode: EditorTool) => void;
  color: () => string;
  chooseColor: (value: string) => void;
  getWidth: () => number;
  setWidth: (width: number) => void;
  textSize: HTMLSelectElement;
};

// The wheel lives outside the scroller so zoom, rotation and page recycling
// never transform it. The reader still owns all tool and annotation state.
export function bindQuickTools(
  editor: HTMLElement,
  viewport: HTMLElement,
  signal: AbortSignal,
  actions: EditorActions,
) {
  const wheel = document.createElement('div');
  wheel.className = 'quick-wheel';
  wheel.dir = 'ltr';
  wheel.setAttribute('role', 'group');
  wheel.setAttribute('aria-label', tr('Quick tools'));
  wheel.inert = true;
  wheel.innerHTML =
    '<svg class="qw-arc" viewBox="0 0 284 181" aria-hidden="true"><path d="M68 146 A74 74 0 0 1 216 146" fill="none" stroke="var(--panel)" stroke-width="48" stroke-linecap="round"/></svg>' +
    '<span class="qw-name" dir="auto"></span>';
  const name = wheel.querySelector<HTMLElement>('.qw-name')!;
  const button = (title: string, glyph?: string) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.title = tr(title);
    b.setAttribute('aria-label', b.title);
    if (glyph) b.innerHTML = icon(glyph);
    return b;
  };
  function slot(child: HTMLElement, degrees: number, radius: number, delay: number) {
    const angle = (degrees * Math.PI) / 180;
    const box = document.createElement('div');
    box.className = 'qw-slot';
    box.style.setProperty('--x', Math.sin(angle) * radius + 'px');
    box.style.setProperty('--y', -Math.cos(angle) * radius + 'px');
    box.style.setProperty('--delay', delay + 'ms');
    box.append(child);
    wheel.append(box);
  }
  const toolButtons = tools.map(([mode, title, glyph], index) => {
    const b = button(title, glyph);
    b.dataset.quickTool = mode;
    b.className = 'qw-tool';
    b.onpointerenter = () => (name.textContent = b.title);
    b.onpointerleave = () => (name.textContent = currentName());
    // Preserve selected PDF text until the shared highlight action runs.
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = () => {
      actions.setTool(mode);
      if (mode === 'eraser' || mode === 'redact') close();
      else sync();
    };
    slot(b, index * 45 - 90, 74, 15 + Math.abs(index - 2) * 24);
    return b;
  });
  const currentName = () =>
    tr(tools.find(([mode]) => mode === actions.mode())?.[1] ?? editorTools[actions.mode()]);
  const custom = document.createElement('label');
  custom.className = 'qw-color qw-custom';
  custom.title = tr('Custom color');
  const picker = document.createElement('input');
  picker.type = 'color';
  picker.setAttribute('aria-label', custom.title);
  picker.oninput = () => choose(picker.value);
  custom.append(picker);
  slot(custom, -90, 122, 165);
  const swatches = colors.map(([title, color], index) => {
    const b = button(title);
    b.className = 'qw-color';
    b.style.setProperty('--swatch', color);
    b.onclick = () => choose(color);
    slot(b, (index + 1) * 18 - 90, 122, 75 + Math.abs(index - 4) * 18);
    return b;
  });
  const handle = button('Move quick tools', 'editor_move');
  handle.className = 'qw-handle';
  const bar = document.createElement('div');
  bar.className = 'qw-bar';
  const caption = document.createElement('span');
  const minus = button('Decrease size', 'remove'),
    plus = button('Increase size', 'add');
  const range = document.createElement('input');
  range.type = 'range';
  range.step = '1';
  const value = document.createElement('output'),
    sample = document.createElement('i');
  bar.append(caption, minus, range, plus, value, sample);
  wheel.append(handle, bar);
  document.body.append(wheel);
  signal.addEventListener('abort', () => wheel.remove());

  function sync() {
    const mode = actions.mode(),
      color = actions.color();
    name.textContent = currentName();
    toolButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.quickTool === mode)));
    swatches.forEach((b, i) => b.setAttribute('aria-pressed', String(colors[i][1] === color)));
    picker.value = color;
    custom.classList.toggle('chosen', !colors.some(([, hex]) => hex === color));
    wheel.style.setProperty('--chosen', color);
    const text = mode === 'text';
    caption.textContent = tr(text ? 'Text size' : 'Thickness');
    range.setAttribute('aria-label', caption.textContent);
    range.min = text ? '0' : '1';
    range.max = text ? String(actions.textSize.options.length - 1) : '32';
    range.valueAsNumber = text ? actions.textSize.selectedIndex : actions.getWidth();
    value.value = text ? actions.textSize.value : range.value;
    range.setAttribute('aria-valuetext', value.value);
    minus.disabled = range.value === range.min;
    plus.disabled = range.value === range.max;
    sample.textContent = text ? 'A' : '';
    sample.style.setProperty('--diameter', Math.max(3, Math.min(22, Number(value.value))) + 'px');
  }
  function ensureDrawingTool() {
    if (!['text', 'highlight', 'draw', 'line', 'rectangle', 'oval', 'arrow'].includes(actions.mode()))
      actions.setTool('draw');
  }
  function choose(color: string) {
    ensureDrawingTool();
    actions.chooseColor(color);
    sync();
  }
  function resize() {
    ensureDrawingTool();
    if (actions.mode() === 'text') {
      actions.textSize.selectedIndex = range.valueAsNumber;
      actions.textSize.dispatchEvent(new Event('change'));
    } else actions.setWidth(range.valueAsNumber);
    sync();
  }
  range.oninput = resize;
  minus.onclick = () => {
    range.stepDown();
    resize();
  };
  plus.onclick = () => {
    range.stepUp();
    resize();
  };

  // Keep the 284 x 230 menu inside the editing pane, including narrow splits.
  function place(x: number, y: number) {
    const bounds = viewport.getBoundingClientRect();
    const scale = Math.min(1, (bounds.width - 8) / 284, (bounds.height - 8) / 230);
    const left = Math.max(bounds.left + 4, Math.min(x - 142 * scale, bounds.right - 284 * scale - 4));
    const top = Math.max(bounds.top + 4, Math.min(y - 146 * scale, bounds.bottom - 230 * scale - 4));
    wheel.style.left = left + 'px';
    wheel.style.top = top + 'px';
    wheel.style.transform = 'scale(' + scale + ')';
  }
  let drag: { x: number; y: number } | undefined;
  handle.onpointerdown = (e) => {
    if (e.button !== 0) return;
    const box = handle.getBoundingClientRect();
    drag = { x: e.clientX - box.left - box.width / 2, y: e.clientY - box.top - box.height / 2 };
    handle.setPointerCapture(e.pointerId);
  };
  handle.onpointermove = (e) => {
    if (drag) place(e.clientX - drag.x, e.clientY - drag.y);
  };
  handle.onlostpointercapture = () => (drag = undefined);
  handle.onkeydown = (e) => {
    if (!e.key.startsWith('Arrow')) return;
    e.preventDefault();
    const box = handle.getBoundingClientRect();
    const dx = e.key === 'ArrowLeft' ? -16 : e.key === 'ArrowRight' ? 16 : 0;
    const dy = e.key === 'ArrowUp' ? -16 : e.key === 'ArrowDown' ? 16 : 0;
    place(box.left + box.width / 2 + dx, box.top + box.height / 2 + dy);
  };

  function close() {
    if (wheel.inert) return false;
    if (wheel.contains(document.activeElement)) viewport.focus({ preventScroll: true });
    wheel.inert = true;
    wheel.classList.remove('open');
    return true;
  }
  wheel.oncontextmenu = (e) => e.preventDefault();
  let openedTop = 0,
    openedLeft = 0;
  editor.addEventListener(
    'contextmenu',
    (e) => {
      if (!(e.target instanceof Element) || e.target.closest('textarea,input,[contenteditable]')) return;
      const page = e.target.closest<HTMLElement>('.reader-page');
      if (!page) return;
      e.preventDefault();
      if (!actions.prepare(page.hasAttribute('data-peer-page'))) return;
      openedTop = viewport.scrollTop;
      openedLeft = viewport.scrollLeft;
      sync();
      place(e.clientX, e.clientY);
      wheel.inert = false;
      wheel.classList.add('open');
    },
    { signal },
  );
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (e.target instanceof Node && !wheel.contains(e.target)) close();
    },
    { capture: true, signal },
  );
  document.addEventListener(
    'focusin',
    (e) => {
      if (e.target instanceof Node && !wheel.contains(e.target) && e.target !== viewport) close();
    },
    { signal },
  );
  // Switching panes restores the document's offset before dispatching its scroll event.
  viewport.addEventListener(
    'scroll',
    () => {
      if (viewport.scrollTop !== openedTop || viewport.scrollLeft !== openedLeft) close();
    },
    { signal },
  );
  window.addEventListener('resize', close, { signal });
  editor.addEventListener('readerviewchange', close, { signal });
  return { close };
}
