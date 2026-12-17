import { chooseArtwork, loadArtwork } from './pdf-tools-ui.js';
import { pdfCursor } from './pdf-cursors.js';
import { localize, tr } from './i18n.js';

type MarkPoint = [number, number];
export type Glyph = [number, [MarkPoint, MarkPoint, MarkPoint, MarkPoint], string];
export type ArtworkMark = { url: string; width: number; height: number };
const distance = (a: MarkPoint, b: MarkPoint) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// Keep text in document order. Only the transparent word boxes are positioned,
// so a browser selection can span lines and the visible type stays PDFium's.
const wordGlyphs = new WeakMap<Element, Glyph[]>();
const measure = document.createElement('canvas').getContext('2d')!;
measure.font = '100px Arial, sans-serif';
export function textLayer(glyphs: Glyph[], rotation: number, ratio: number): HTMLElement {
  const layer = document.createElement('div');
  layer.className = 'pdf-text';
  layer.translate = false;
  layer.dir = 'ltr';
  if (rotation % 180) {
    layer.style.width = 100 * ratio + '%';
    layer.style.height = 100 / ratio + '%';
  }
  const translate =
    rotation === 90
      ? 'translateY(-100%)'
      : rotation === 180
        ? 'translate(-100%,-100%)'
        : rotation === 270
          ? 'translateX(-100%)'
          : '';
  layer.style.transform = 'rotate(' + rotation + 'deg) ' + translate;
  let letters: Glyph[] = [];
  let line = -1,
    word = '',
    left = 1,
    top = 1,
    right = 0,
    bottom = 0;
  const flush = (separator: string) => {
    if (!word) return;
    const span = document.createElement('span');
    span.dir = 'auto';
    span.textContent = word + separator;
    const width = measure.measureText(word).width / 100;
    const height = Math.max(0.0001, bottom - top);
    span.style.left = left * 100 + '%';
    span.style.top = top * 100 + '%';
    span.style.fontSize = height * 100 + 'cqh';
    span.style.transform = 'scaleX(' + ((right - left) * ratio) / (height * (width || 1)) + ')';
    layer.append(span);
    wordGlyphs.set(span, letters);
    letters = [];
    word = '';
    left = top = 1;
    right = bottom = 0;
  };
  for (const glyph of glyphs) {
    const [row, quad, value] = glyph;
    if (!value) continue;
    if (row !== line || value.startsWith(' ') || word.length >= 128)
      flush(row !== line ? '\n' : value.startsWith(' ') ? ' ' : '');
    word += value.trimStart();
    line = row;
    letters.push(glyph);
    for (const [x, y] of quad) {
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  flush('');
  return layer;
}

export function markMatches(layer: HTMLElement, query: string): void {
  const text = (layer.textContent || '').toLowerCase();
  const needle = query.trim().toLowerCase();
  let start = needle ? text.indexOf(needle) : -1,
    offset = 0;
  for (const span of layer.children) {
    const end = offset + (span.textContent || '').length;
    while (start >= 0 && start + needle.length <= offset) start = text.indexOf(needle, start + needle.length);
    span.toggleAttribute('data-match', start >= 0 && start < end);
    offset = end;
  }
}

// In the whitespace beyond a line, the webview can return a caret in an
// unrelated word. Clamp that endpoint to the nearest rendered text box.
function textCaret(layer: HTMLElement, x: number, y: number): Range | null {
  let best = Infinity,
    box: DOMRect | undefined,
    nearest: Element | undefined;
  for (const span of layer.children) {
    const rect = span.getBoundingClientRect();
    const dx = Math.max(0, rect.left - x, x - rect.right),
      dy = Math.max(0, rect.top - y, y - rect.bottom);
    const distance = dx * dx + dy * dy;
    if (distance < best) {
      best = distance;
      box = rect;
      nearest = span;
    }
    if (!distance) break;
  }
  if (!box || !nearest) return null;
  // At small zoom a fractional pixel inside the box can still land before the
  // final glyph. Use the exact DOM endpoint for drags beyond either end.
  const axis = new DOMMatrixReadOnly(getComputedStyle(layer).transform);
  const advance = (x - (box.left + box.right) / 2) * axis.a + (y - (box.top + box.bottom) / 2) * axis.b;
  const extent = Math.abs(axis.a) * box.width + Math.abs(axis.b) * box.height;
  if (Math.abs(advance) * 2 >= extent && nearest.firstChild) {
    const end = advance > 0 !== (getComputedStyle(nearest).direction === 'rtl');
    const range = document.createRange();
    range.setStart(nearest.firstChild, end ? nearest.textContent?.trimEnd().length || 0 : 0);
    range.collapse(true);
    return range;
  }
  const clamp = (v: number, start: number, end: number) => Math.max(start + 0.5, Math.min(end - 0.5, v));
  const caret = document.caretRangeFromPoint(clamp(x, box.left, box.right), clamp(y, box.top, box.bottom));
  return caret && layer.contains(caret.startContainer) ? caret : null;
}
export function bindTextSelection(scroller: HTMLElement): void {
  let start: MouseEvent | undefined;
  scroller.addEventListener('mousedown', (event) => {
    start =
      event.button === 0 && event.detail === 1 && !event.shiftKey && scroller.dataset.editorTool === 'select'
        ? event
        : undefined;
  });
  scroller.addEventListener('mouseup', (event) => {
    const origin = start;
    start = undefined;
    if (!origin || Math.hypot(origin.clientX - event.clientX, origin.clientY - event.clientY) < 4) return;
    if (!(origin.target instanceof Element) || !(event.target instanceof Element)) return;
    const layer = origin.target.closest<HTMLElement>('.pdf-text');
    if (!layer || !layer.contains(event.target)) return;
    if (origin.target !== layer && event.target !== layer && !window.getSelection()?.isCollapsed) return;
    const from = textCaret(layer, origin.clientX, origin.clientY),
      to = textCaret(layer, event.clientX, event.clientY);
    if (from && to)
      window
        .getSelection()
        ?.setBaseAndExtent(from.startContainer, from.startOffset, to.startContainer, to.startOffset);
  });
}

// A selection may start or end inside a word. OCR returns whole word boxes,
// while PDFium supplies the exact geometry of each selected character.
export function selectedQuads(layer: HTMLElement, range: Range): MarkPoint[][] {
  const result: Glyph[] = [];
  for (const span of layer.children) {
    const letters = wordGlyphs.get(span);
    if (!letters || !range.intersectsNode(span)) continue;
    const start = range.startContainer === span.firstChild ? range.startOffset : 0;
    const end = range.endContainer === span.firstChild ? range.endOffset : Infinity;
    let offset = 0;
    for (const glyph of letters) {
      const next = offset + glyph[2].trimStart().length;
      if (next > start && offset < end) result.push(glyph);
      offset = next;
    }
  }
  return groupQuads(result);
}

export function findTextQuads(glyphs: Glyph[], start: MarkPoint, end: MarkPoint): MarkPoint[][] {
  function closest(point: MarkPoint): number {
    let best = 0.037,
      index = -1;
    for (const [i, [, q]] of glyphs.entries()) {
      const x = q.map((p) => p[0]),
        y = q.map((p) => p[1]);
      const d = Math.hypot(
        Math.max(Math.min(...x) - point[0], point[0] - Math.max(...x), 0),
        Math.max(Math.min(...y) - point[1], point[1] - Math.max(...y), 0),
      );
      if (d < best) {
        best = d;
        index = i;
      }
      if (best === 0) break;
    }
    return index;
  }
  const first = closest(start),
    last = closest(end);
  if (first < 0 || last < 0) return [];
  return groupQuads(glyphs.slice(Math.min(first, last), Math.max(first, last) + 1));
}

function groupQuads(glyphs: Glyph[]): MarkPoint[][] {
  const groups: Glyph[][] = [];
  for (const glyph of glyphs) {
    const group = groups.at(-1),
      previous = group?.at(-1);
    if (
      previous &&
      group!.length < 512 &&
      previous[0] === glyph[0] &&
      distance(previous[1][0], glyph[1][0]) < 0.055
    )
      group!.push(glyph);
    else groups.push([glyph]);
    if (groups.length >= 5000) break;
  }
  return groups.map((group) => {
    const q = group[0][1];
    const [dx, dy] = [q[1][0] - q[0][0], q[1][1] - q[0][1]];
    const length = Math.hypot(dx, dy);
    if (!length || group.length === 1) return q;
    const u: MarkPoint = [dx / length, dy / length],
      v: MarkPoint = [-u[1], u[0]];
    const vertices = group.flatMap(([, quad]) => quad);
    const along = vertices.map((p) => p[0] * u[0] + p[1] * u[1]),
      across = vertices.map((p) => p[0] * v[0] + p[1] * v[1]);
    const clamp = (n: number) => Math.max(0, Math.min(1, n));
    const point = (a: number, b: number): MarkPoint => [
      clamp(a * u[0] + b * v[0]),
      clamp(a * u[1] + b * v[1]),
    ];
    const l = Math.min(...along),
      r = Math.max(...along),
      t = Math.min(...across),
      b = Math.max(...across);
    return [point(l, t), point(r, t), point(l, b), point(r, b)];
  });
}

export function inkStroke(
  points: MarkPoint[],
  smart: boolean,
  width: number,
  height: number,
): { tool: 'draw' | 'line' | 'rectangle' | 'oval'; points: MarkPoint[] } {
  const unit = Math.max(width, height);
  const physical = (p: MarkPoint): MarkPoint => [(p[0] * width) / unit, (p[1] * height) / unit];
  const sampled = [points[0]];
  for (const point of points.slice(1))
    if (distance(physical(sampled.at(-1)!), physical(point)) >= 0.0008) sampled.push(point);
  if (!smart || sampled.length < 7) return { tool: 'draw', points: sampled };
  const model = sampled.map(physical),
    [x, y] = model[0],
    [endX, endY] = model.at(-1)!;
  const delta = distance(model[0], model.at(-1)!);
  const total = model.slice(1).reduce((size, point, index) => size + distance(point, model[index]), 0);
  if (delta > 0.035 && total / delta < 1.13) {
    const offset = Math.max(
      ...model.map((p) => Math.abs((endY - y) * (p[0] - x) - (endX - x) * (p[1] - y)) / delta),
    );
    if (offset < delta * 0.05) return { tool: 'line', points: [sampled[0], sampled.at(-1)!] };
  }
  const xs = sampled.map((p) => p[0]),
    ys = sampled.map((p) => p[1]);
  const left = Math.min(...xs),
    right = Math.max(...xs),
    top = Math.min(...ys),
    bottom = Math.max(...ys);
  const w = right - left,
    h = bottom - top;
  if (w < 0.035 || h < 0.025 || delta > total * 0.1) return { tool: 'draw', points: sampled };
  const normalized = sampled.map((p) => [(p[0] - left) / w, (p[1] - top) / h] as MarkPoint);
  const edge = normalized.reduce((sum, [x, y]) => sum + Math.min(x, y, 1 - x, 1 - y), 0) / normalized.length;
  const radial =
    normalized.reduce((sum, [x, y]) => sum + Math.abs(Math.hypot(x - 0.5, y - 0.5) - 0.5), 0) /
    normalized.length;
  const corners = [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ] as MarkPoint[];
  const rectangle =
    edge < 0.061 && corners.every((corner) => normalized.some((point) => distance(point, corner) < 0.18));
  const quadrants = new Set(normalized.map(([x, y]) => (x > 0.5 ? 1 : 0) + (y > 0.5 ? 2 : 0)));
  if (!rectangle && (radial > 0.075 || quadrants.size < 4)) return { tool: 'draw', points: sampled };
  return {
    tool: rectangle ? 'rectangle' : 'oval',
    points: [
      [left, top],
      [right, bottom],
    ],
  };
}

export function signaturePanel(onPlace: (image: ArtworkMark) => void): void {
  const dialog = document.createElement('dialog');
  dialog.className = 'app-dialog signature-dialog';
  dialog.innerHTML =
    '<h2>Sign PDF</h2><p>Create a signature, then click the page to place it.</p>' +
    '<label><span>Signature method</span><select class="field"><option value="draw">Draw</option><option value="type">Type</option>' +
    '<option value="upload">Upload image</option><option value="photo">Scan a photo</option></select></label>' +
    '<div data-sign-draw><canvas width="840" height="240" aria-label="Draw signature"></canvas>' +
    '<button type="button" data-sign-clear class="inline-button">Clear</button></div>' +
    '<label data-sign-type hidden><span>Name</span><input class="field" maxlength="100" dir="auto"></label>' +
    '<div data-sign-photo hidden><button type="button" class="inline-button" data-sign-choose>Choose Image</button>' +
    '<p data-sign-help hidden>Choose a photo of a signature on light paper, or take a picture with your camera.</p>' +
    '<input type="file" accept="image/*" capture="environment" data-sign-camera hidden aria-label="Take a photo">' +
    '<button type="button" class="inline-button" data-sign-capture hidden>Take a photo</button>' +
    '<video playsinline muted hidden></video><img alt="" hidden></div>' +
    '<p role="status" data-sign-status></p><div class="dialog-buttons"><button type="button" data-sign-cancel>Cancel</button>' +
    '<button type="button" class="primary" data-sign-place>Place Signature</button></div>';
  const query = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const canvas = query<HTMLCanvasElement>('canvas'),
    ctx = canvas.getContext('2d')!;
  canvas.style.cursor = pdfCursor('pen');
  const method = query<HTMLSelectElement>('select'),
    name = query<HTMLInputElement>('[data-sign-type] input');
  const placed = query<HTMLButtonElement>('[data-sign-place]'),
    status = query('[data-sign-status]');
  const photo = query<HTMLImageElement>('img'),
    video = query<HTMLVideoElement>('video');
  let pressed = false,
    drawn = false,
    art: ArtworkMark | undefined;
  let cameraStream: MediaStream | undefined;
  const capture = query<HTMLButtonElement>('[data-sign-capture]');
  function stopCamera() {
    cameraStream?.getTracks().forEach((track) => track.stop());
    cameraStream = undefined;
    video.srcObject = null;
    video.hidden = true;
    capture.textContent = tr('Take a photo');
  }
  function refresh() {
    query('[data-sign-draw]').hidden = method.value !== 'draw';
    query('[data-sign-type]').hidden = method.value !== 'type';
    query('[data-sign-photo]').hidden = !['upload', 'photo'].includes(method.value);
    query('[data-sign-help]').hidden = method.value !== 'photo';
    query('[data-sign-capture]').hidden = method.value !== 'photo';
    placed.disabled = method.value === 'draw' ? !drawn : method.value === 'type' ? !name.value.trim() : !art;
  }
  const coords = (event: PointerEvent): MarkPoint => {
    const bounds = canvas.getBoundingClientRect();
    return [
      ((event.clientX - bounds.left) * canvas.width) / bounds.width,
      ((event.clientY - bounds.top) * canvas.height) / bounds.height,
    ];
  };
  let last: MarkPoint = [0, 0];
  canvas.onpointerdown = (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    pressed = true;
    last = coords(event);
    canvas.setPointerCapture(event.pointerId);
  };
  canvas.onpointermove = (event) => {
    if (!pressed) return;
    const next = coords(event);
    ctx.strokeStyle = '#161c2a';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(...last);
    ctx.lineTo(...next);
    ctx.stroke();
    last = next;
    drawn = true;
    refresh();
  };
  canvas.onpointerup =
    canvas.onpointercancel =
    canvas.onlostpointercapture =
      () => {
        pressed = false;
      };
  query('[data-sign-clear]').onclick = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    drawn = false;
    refresh();
  };
  const setArtwork = (result: ArtworkMark | undefined) => {
    if (result) {
      art = result;
      photo.src = result.url;
      photo.hidden = false;
    }
    refresh();
  };
  const report = (error: unknown) => {
    status.textContent = String(error);
  };
  query('[data-sign-choose]').onclick = () =>
    void chooseArtwork(method.value === 'photo')
      .then(setArtwork)
      .catch(report);
  const camera = query<HTMLInputElement>('[data-sign-camera]');
  capture.onclick = () =>
    void (async () => {
      if (!cameraStream) {
        if (!navigator.mediaDevices?.getUserMedia) {
          camera.click();
          return;
        }
        try {
          cameraStream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: 'environment' },
            audio: false,
          });
          if (!dialog.open || method.value !== 'photo') {
            stopCamera();
            return;
          }
          video.srcObject = cameraStream;
          await video.play();
          video.hidden = false;
          capture.textContent = tr('Capture image');
        } catch {
          stopCamera();
          if (dialog.open && method.value === 'photo') {
            status.textContent = tr('Camera unavailable. Choose an existing photo.');
            camera.click();
          }
        }
        return;
      }
      if (!video.videoWidth) return;
      const frame = document.createElement('canvas');
      frame.width = video.videoWidth;
      frame.height = video.videoHeight;
      frame.getContext('2d')!.drawImage(video, 0, 0);
      stopCamera();
      setArtwork(await loadArtwork(frame.toDataURL('image/png'), true));
    })().catch(report);
  camera.onchange = () => {
    const file = camera.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    void loadArtwork(url, true)
      .then(setArtwork)
      .catch(report)
      .finally(() => URL.revokeObjectURL(url));
  };
  query('[data-sign-cancel]').onclick = () => dialog.close();
  method.onchange = () => {
    stopCamera();
    art = undefined;
    photo.hidden = true;
    status.textContent = '';
    refresh();
  };
  name.oninput = refresh;
  placed.onclick = () =>
    void (async () => {
      placed.disabled = true;
      status.textContent = '';
      let result = art;
      if (method.value === 'draw') result = await loadArtwork(canvas.toDataURL('image/png'), true);
      if (method.value === 'type') {
        const typed = document.createElement('canvas');
        typed.width = 1200;
        typed.height = 165;
        const drawing = typed.getContext('2d')!;
        drawing.fillStyle = '#161c2a';
        drawing.font = 'italic 94px "Segoe Script","URW Chancery L",cursive';
        drawing.direction = /[\u0590-\u08ff]/u.test(name.value) ? 'rtl' : 'ltr';
        drawing.textAlign = 'center';
        drawing.fillText(name.value.trim(), 600, 116, 1160);
        result = await loadArtwork(typed.toDataURL('image/png'), true);
      }
      if (result) {
        onPlace(result);
        dialog.close();
      }
    })().catch((error) => {
      report(error);
      refresh();
    });
  dialog.addEventListener(
    'close',
    () => {
      stopCamera();
      dialog.remove();
    },
    { once: true },
  );
  document.body.append(dialog);
  localize(dialog);
  refresh();
  dialog.showModal();
  status.setAttribute('aria-label', tr('Signature status'));
}
