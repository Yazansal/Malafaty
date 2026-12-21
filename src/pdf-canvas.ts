// Annotation points use the unrotated page's unit square. Painting and hit
// testing must use the same geometry, including when exporting a rotated page.
import { paintPageText, textBoxPath, type PdfTextBox } from './pdf-text.js';

export type Point = [number, number];
export const editorTools = {
  select: 'Select',
  line: 'Line',
  pan: 'Pan',
  highlight: 'Highlight',
  text: 'Add Text',
  image: 'Add Image',
  draw: 'Draw',
  sign: 'Sign',
  redact: 'Redact',
  underline: 'Underline',
  strikeout: 'Strikeout',
  rectangle: 'Rectangle',
  oval: 'Oval',
  arrow: 'Arrow',
  eraser: 'Erase Annotation',
} as const;
export type EditorTool = keyof typeof editorTools;
export type Mark = {
  tool: Exclude<EditorTool, 'select' | 'pan' | 'eraser'> | 'watermark';
  points: Point[];
  text?: string;
  color?: string;
  // Fraction of the page's longer edge, shared by the canvas and PDF exporter.
  strokeWidth?: number;
  size?: number;
  image?: HTMLImageElement;
  quads?: Point[][];
  opacity?: number;
  angle?: number;
  box?: PdfTextBox;
};
export const defaultStrokeWidth = 4 / 1400;
export const highlightColors = [
  { name: 'Yellow', value: '#f5ce42' },
  { name: 'Green', value: '#66d09a' },
  { name: 'Blue', value: '#5eb8fa' },
  { name: 'Pink', value: '#f47dc1' },
  { name: 'Orange', value: '#ffa762' },
  { name: 'Purple', value: '#b697fb' },
];
export type Page = {
  id?: number;
  number: number;
  rotation: number;
  width?: number;
  height?: number;
  source?: string;
  marks?: Mark[];
};

function artworkSize(mark: Mark, w: number, h: number): [number, number] {
  const image = mark.image!,
    aspect = image.naturalWidth / image.naturalHeight;
  const width = Math.min(
    w * (mark.tool === 'watermark' ? 0.62 : mark.tool === 'sign' ? 0.32 : 0.42),
    h * (mark.tool === 'sign' ? 0.18 : 0.42) * aspect,
  );
  return [width, width / aspect];
}
export function markPath(mark: Mark, w: number, h: number): Path2D {
  const path = new Path2D();
  const [x, y] = mark.points[0].map((n, i) => n * (i ? h : w));
  const [endX, endY] = mark.points.at(-1)!.map((n, i) => n * (i ? h : w));
  const dx = endX - x,
    dy = endY - y;
  if (mark.quads) {
    for (const [tl, tr, bl, br] of mark.quads) {
      path.moveTo(tl[0] * w, tl[1] * h);
      path.lineTo(tr[0] * w, tr[1] * h);
      path.lineTo(br[0] * w, br[1] * h);
      path.lineTo(bl[0] * w, bl[1] * h);
      path.closePath();
    }
  } else if (mark.image) {
    const [iw, ih] = artworkSize(mark, w, h);
    path.rect(x - iw / 2, y - ih / 2, iw, ih);
  } else if (mark.tool === 'rectangle' || mark.tool === 'redact') {
    path.rect(
      Math.min(x, endX),
      Math.min(y, endY),
      Math.abs(dx) + (mark.tool === 'redact' ? 1 : 0),
      Math.abs(dy) + (mark.tool === 'redact' ? 1 : 0),
    );
  } else if (mark.tool === 'oval') {
    path.ellipse(x + dx / 2, y + dy / 2, Math.abs(dx) / 2, Math.abs(dy) / 2, 0, 0, 2 * Math.PI);
  } else if (mark.box) {
    return textBoxPath(mark.box, x, y, Math.max(w, h) / 1400);
  } else if (mark.text) {
    const size = ((mark.size || 23) * Math.max(w, h)) / 1400;
    const width = Math.min(w, mark.text.length * size * 0.65);
    const rtl = /[\u0590-\u08ff]/u.test(mark.text);
    path.rect(mark.tool === 'watermark' ? x - width / 2 : rtl ? x - width : x, y - size, width, size * 1.2);
  } else {
    path.moveTo(x, y);
    if (mark.points.length === 1) path.lineTo(x + 0.1, y);
    if (mark.tool === 'draw' && mark.points.length > 2) {
      for (let i = 1; i < mark.points.length - 1; i++) {
        const [px, py] = mark.points[i],
          [qx, qy] = mark.points[i + 1];
        path.quadraticCurveTo(px * w, py * h, ((px + qx) * w) / 2, ((py + qy) * h) / 2);
      }
      path.lineTo(endX, endY);
    } else for (const [px, py] of mark.points.slice(1)) path.lineTo(px * w, py * h);
    if (mark.tool === 'arrow') {
      const angle = Math.atan2(dy, dx),
        head = Math.min(Math.hypot(dx, dy) * 0.45, Math.max(w, h) * 0.018);
      for (const side of [-1, 1]) {
        path.moveTo(endX, endY);
        path.lineTo(
          endX - head * Math.cos(angle + (side * Math.PI) / 6),
          endY - head * Math.sin(angle + (side * Math.PI) / 6),
        );
      }
    }
  }
  return path;
}

export function drawAnnotations(
  sheet: HTMLCanvasElement,
  page: Page,
  inkColor: string,
  preview?: Mark,
  editing?: Mark,
): void {
  const ctx = sheet.getContext('2d')!;
  const w = sheet.width,
    h = sheet.height;
  ctx.clearRect(0, 0, w, h);
  ctx.save();
  if (page.rotation === 90) {
    ctx.translate(w, 0);
    ctx.rotate(Math.PI / 2);
  }
  if (page.rotation === 180) {
    ctx.translate(w, h);
    ctx.rotate(Math.PI);
  }
  if (page.rotation === 270) {
    ctx.translate(0, h);
    ctx.rotate(-Math.PI / 2);
  }
  const [bw, bh] = page.rotation % 180 ? [h, w] : [w, h];
  const unit = Math.max(bw, bh) / 1400;
  const marks = preview ? [...(page.marks || []), preview] : page.marks || [];
  for (const mark of [
    ...marks.filter((mark) => mark.tool !== 'redact'),
    ...marks.filter((mark) => mark.tool === 'redact'),
  ]) {
    if (mark === editing) continue;
    if (mark.tool === 'redact') {
      ctx.fillStyle = '#000';
      ctx.fill(markPath(mark, bw, bh));
    } else if (mark.quads) {
      ctx.fillStyle = ctx.strokeStyle = mark.color || inkColor;
      if (mark.tool === 'highlight') {
        ctx.globalAlpha = 0.38;
        ctx.fill(markPath(mark, bw, bh));
        ctx.globalAlpha = 1;
      } else {
        ctx.beginPath();
        ctx.lineWidth = Math.max(1, unit * 2);
        const depth = mark.tool === 'strikeout' ? 0.55 : 0.9;
        for (const [tl, tr, bl, br] of mark.quads) {
          ctx.moveTo((tl[0] + (bl[0] - tl[0]) * depth) * bw, (tl[1] + (bl[1] - tl[1]) * depth) * bh);
          ctx.lineTo((tr[0] + (br[0] - tr[0]) * depth) * bw, (tr[1] + (br[1] - tr[1]) * depth) * bh);
        }
        ctx.stroke();
      }
    } else if (mark.image || mark.tool === 'watermark') {
      const [x, y] = mark.points[0];
      ctx.save();
      ctx.translate(x * bw, y * bh);
      ctx.rotate(((mark.angle || 0) * Math.PI) / 180);
      ctx.globalAlpha = mark.opacity ?? 1;
      if (mark.image) {
        const [iw, ih] = artworkSize(mark, bw, bh);
        ctx.drawImage(mark.image, -iw / 2, -ih / 2, iw, ih);
      } else {
        ctx.fillStyle = mark.color || inkColor;
        ctx.font = 'bold ' + unit * (mark.size || 52) + 'px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.direction = /[\u0590-\u08ff]/u.test(mark.text || '') ? 'rtl' : 'ltr';
        ctx.fillText(mark.text || '', 0, 0, bw * 0.8);
      }
      ctx.restore();
    } else if (mark.box) {
      const [x, y] = mark.points[0];
      paintPageText(ctx, mark.box, x * bw, y * bh, unit);
    } else {
      const highlight = mark.tool === 'highlight';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth =
        mark.tool === 'underline' || mark.tool === 'strikeout'
          ? unit * 3
          : Math.max(bw, bh) * (mark.strokeWidth ?? (highlight ? 22 / 1400 : defaultStrokeWidth));
      ctx.strokeStyle = highlight
        ? (mark.color || highlightColors[0].value) + '75'
        : mark.color || (mark.tool === 'sign' ? '#15171f' : '#4338ca');
      ctx.stroke(markPath(mark, bw, bh));
    }
  }
  ctx.restore();
}

// A redaction is drawn last and must also be the first hit the eraser finds.
export function annotationAt(sheet: HTMLCanvasElement, page: Page, [x, y]: Point): number {
  const ctx = sheet.getContext('2d')!;
  const [w, h] = page.rotation % 180 ? [sheet.height, sheet.width] : [sheet.width, sheet.height];
  const marks = page.marks || [];
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const hit = (mark: Mark) => {
    const path = markPath(mark, w, h);
    if (mark.box || mark.text || mark.image || mark.quads || mark.tool === 'redact')
      return ctx.isPointInPath(path, x * w, y * h);
    ctx.lineWidth =
      Math.max(w, h) * (mark.tool === 'highlight' ? 0.026 : Math.max(0.016, mark.strokeWidth ?? 0));
    return ctx.isPointInStroke(path, x * w, y * h);
  };
  let found = -1;
  for (let i = marks.length - 1; i >= 0; i--) {
    const mark = marks[i];
    if (!hit(mark)) continue;
    if (mark.tool === 'redact') {
      found = i;
      break;
    }
    if (found < 0) found = i;
  }
  ctx.restore();
  return found;
}
