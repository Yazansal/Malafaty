import { tr } from './i18n.js';
import { pointRotation } from './reader-view.js';

type Point = [number, number];
export type PdfTextBox = {
  text: string;
  lines: string[];
  color: string;
  size: number;
  rotation: number;
  width: number;
  rtl: boolean;
  fit: number;
};

// Match the annotation canvas's 1400-unit long edge. Zooming only changes the
// scale of the editor, never its line breaks, placement or printed text size.
const units = 1400;
const lineHeight = (size: number) => Math.ceil(size * 1.32);
const font = (size: number) => size + 'px Arial, sans-serif';
const measure = document.createElement('canvas').getContext('2d')!;

function textTransform(box: PdfTextBox, x: number, y: number, scale: number) {
  return new DOMMatrix()
    .translate(x, y)
    .rotate(-box.rotation)
    .scale(scale * box.fit);
}

export function textBoxPath(box: PdfTextBox, x: number, y: number, scale: number): Path2D {
  const bounds = new Path2D(),
    result = new Path2D();
  bounds.rect(-3, -3, box.width + 6, box.lines.length * lineHeight(box.size) + 6);
  result.addPath(bounds, textTransform(box, x, y, scale));
  return result;
}

export function paintPageText(
  ctx: CanvasRenderingContext2D,
  box: PdfTextBox,
  x: number,
  y: number,
  scale: number,
) {
  ctx.save();
  const m = textTransform(box, x, y, scale);
  ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
  ctx.fillStyle = box.color;
  ctx.font = font(box.size);
  ctx.direction = box.rtl ? 'rtl' : 'ltr';
  ctx.textAlign = box.rtl ? 'right' : 'left';
  ctx.textBaseline = 'middle';
  const step = lineHeight(box.size);
  box.lines.forEach((line, i) => ctx.fillText(line, box.rtl ? box.width : 0, (i + 0.5) * step));
  ctx.restore();
}

type EditOptions = {
  sheet: HTMLCanvasElement;
  rotation: number;
  point: Point;
  original?: PdfTextBox;
  size: number;
  color: string;
  onFinish: (point: Point, box?: PdfTextBox) => void;
};

export function editPageText({ sheet, rotation, point, original, size, color, onFinish }: EditOptions) {
  const surface = sheet.parentElement!;
  const authored = original?.rotation ?? rotation;
  const turn = (rotation - authored + 360) % 360;
  const [width, height] = turn % 180 ? [sheet.height, sheet.width] : [sheet.width, sheet.height];
  const [px, py] = pointRotation(point, authored);
  const form = document.createElement('form');
  form.className = 'page-text-editor';
  form.onsubmit = (event) => event.preventDefault();
  const input = document.createElement('textarea');
  input.name = 'annotation';
  input.rows = 1;
  input.wrap = 'hard';
  input.maxLength = 500;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.placeholder = tr('Type here');
  input.setAttribute('aria-label', tr('Text to add'));
  input.setAttribute('aria-description', tr('Enter to finish, Shift+Enter for a new line, Escape to cancel'));
  input.value = original?.text || '';
  form.append(input);
  surface.append(form);

  let origin = point,
    textWidth = 0,
    rtl = false,
    closed = false,
    fit = 1;
  function layout() {
    const zoom = Math.max(surface.clientWidth, surface.clientHeight) / units;
    if (!zoom || closed) return;
    const text = input.value;
    const first = text.match(/\p{L}/u)?.[0];
    rtl = first ? /[\u0590-\u08ff]/u.test(first) : (original?.rtl ?? document.dir === 'rtl');
    input.dir = rtl ? 'rtl' : 'ltr';
    input.style.color = color;
    input.style.font = measure.font = font(size);
    input.style.lineHeight = lineHeight(size) + 'px';
    // Keep the writing edge at the click. Only shift inward when near a page edge.
    const anchor = px * width + (original?.rtl ? original.width * original.fit : 0);
    const room = rtl ? anchor : width - anchor;
    const limit = Math.max(1, Math.min(width - 16, Math.max(room - 8, width * 0.32)));
    const longest = Math.max(...text.split('\n').map((line) => measure.measureText(line).width));
    textWidth = Math.min(limit, Math.ceil(longest) + 2);
    const fieldWidth = Math.min(
      limit,
      Math.max(Math.min(room - 8, 190), textWidth + 6, text ? size : size * 5),
    );
    input.style.padding = '0';
    input.style.width = fieldWidth + 'px';
    input.style.height = '0px';
    const fieldHeight = input.scrollHeight;
    input.style.height = fieldHeight + 'px';
    // A long multiline paste must fit on the sheet, including when exported.
    fit = Math.min(1, Math.max(1, height - 16) / fieldHeight);
    const left = Math.max(
      8,
      Math.min(width - fieldWidth * fit - 8, rtl ? anchor - fieldWidth * fit : anchor),
    );
    const top = Math.max(
      8,
      Math.min(height - fieldHeight * fit - 8, py * height - (original ? 0 : lineHeight(size) / 2)),
    );
    const [x, y] = pointRotation([left / width, top / height], turn);
    form.style.left = x * 100 + '%';
    form.style.top = y * 100 + '%';
    origin = pointRotation(
      [(left + (rtl ? (fieldWidth - textWidth) * fit : 0)) / width, top / height],
      (360 - authored) % 360,
    );

    // Give the outline a comfortable click area even at Fit Page. Padding is
    // outside the text and never contributes to the saved annotation.
    const scale = zoom * fit,
      pxUnit = 1 / scale;
    form.style.transform = 'rotate(' + turn + 'deg) scale(' + scale + ')';
    form.style.setProperty('--screen-px', pxUnit + 'px');
    const extra = Math.max(6 * pxUnit, 112 * pxUnit - fieldWidth);
    const vertical = Math.max(5 * pxUnit, (26 * pxUnit - fieldHeight) / 2);
    const pad = (desired: number, available: number) =>
      Math.max(0, Math.min(desired, available / fit - 2 * pxUnit));
    const l = pad(rtl ? extra : 6 * pxUnit, left),
      r = pad(rtl ? 6 * pxUnit : extra, width - left - fieldWidth * fit);
    const t = pad(vertical, top),
      b = pad(vertical, height - top - fieldHeight * fit);
    input.style.padding = [t, r, b, l].map((n) => n + 'px').join(' ');
    input.style.transform = 'translate(' + -l + 'px,' + -t + 'px)';
    input.scrollTop = input.scrollLeft = 0;
  }
  const observer = new ResizeObserver(layout);
  observer.observe(surface);
  function finish(cancel = false) {
    if (closed) return;
    closed = true;
    observer.disconnect();
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('focusin', outside, true);
    const text = input.value;
    const unchanged = text === original?.text && size === original.size && color === original.color;
    // wrap=hard exposes the browser's actual soft breaks, including mixed RTL text.
    const lines = String(new FormData(form).get(input.name)).split(/\r?\n/);
    form.remove();
    if (cancel || unchanged) onFinish(point, original);
    else if (!text.trim()) onFinish(point);
    else onFinish(origin, { text, lines, color, size, width: textWidth, rotation: authored, rtl, fit });
  }
  function outside(event: Event) {
    const target = event.target;
    if (
      !(target instanceof Element) ||
      form.contains(target) ||
      target.closest('.ink-controls,[data-rail-handle]')
    )
      return;
    // A click on the sheet completes the current box without leaving another empty one.
    if (event.type === 'pointerdown' && target === sheet) event.stopPropagation();
    finish();
  }
  input.oninput = layout;
  input.onkeydown = (event) => {
    if (event.isComposing) return;
    if (event.key === 'Escape' || (event.key === 'Enter' && !event.shiftKey)) {
      event.preventDefault();
      finish(event.key === 'Escape');
      surface.closest<HTMLElement>('[data-reader-scroll]')?.focus({ preventScroll: true });
    }
  };
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('focusin', outside, true);
  layout();
  input.focus({ preventScroll: true });
  if (original) input.select();
  return {
    sheet,
    finish,
    format(nextSize: number, nextColor: string) {
      size = nextSize;
      color = nextColor;
      layout();
      input.focus({ preventScroll: true });
    },
  };
}
