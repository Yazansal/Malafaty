// Native SVG cursors keep the pointer in sync with the pen, even during a page repaint.
// The white outer stroke and dark edge work on both paper and dark scans.
const edge = '#222233';
const path = (d: string, fill = 'none', stroke = edge, width = 1.6) =>
  `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`;
const outlined = (d: string, fill: string, width = 1.6) =>
  path(d, fill, 'white', width + 2.4) + path(d, fill, edge, width);
const colored = (d: string, color: string) =>
  path(d, 'none', 'white', 5) + path(d, 'none', edge, 3) + path(d, 'none', color, 1.8);

function pointer(x: number, y: number, art: string, fallback = 'crosshair') {
  const size = 24;
  const hotspot = (pixel: number) => Math.floor(((pixel + 0.5) * size) / 32);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32" stroke-linejoin="round" stroke-linecap="round">${art}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${hotspot(x)} ${hotspot(y)}, ${fallback}`;
}

// Keep the glyph clear of the point that anchors a new shape or centers an image.
function target(glyph: string, fallback?: string) {
  const cross = 'M8.5 2.5v3m0 6v3M2.5 8.5h3m6 0h3M8.5 8.5h.01';
  return pointer(8, 8, outlined(cross, 'none', 1.6) + glyph, fallback);
}
function caret(glyph: string) {
  return pointer(
    7,
    12,
    outlined('M3.5 3Q7 3 7 6V18Q7 21 3.5 21M10.5 3Q7 3 7 6M7 18Q7 21 10.5 21', 'none') + glyph,
    'text',
  );
}

const pointers = {
  select: () => pointer(3, 3, outlined('M3 3 19 15 12 16 16 24 12 26 8 17 3 22Z', edge, 1), 'default'),
  pan: () =>
    pointer(
      14,
      15,
      outlined(
        'M8 16 6.5 7.5C6 4.8 10 4.2 10.5 7L12 13 11.5 4.5C11.3 1.5 15.6 1.5 15.7 4.5L16 12 17 6C17.5 3.2 21.5 4 21 6.8L20 14 22 10C23.1 7.5 26.6 9 25.7 11.5L23 20Q22.5 22 20 25V27H11L10 24 3 16C1.3 13.8 4 11.3 6 13.5Z',
        'white',
      ),
      'grab',
    ),
  grabbing: () =>
    pointer(
      14,
      15,
      outlined(
        'M7 15V10C7 7 10.5 6.8 11.5 9V8C11.5 5 15.5 5 16 8 17 5.5 20.5 6.5 20.5 9V10C22 8 25 9 25 11.5V17Q25 21 21 24V26H11L10 23 4 18C1 15 4 12.5 7 15Z',
        'white',
      ) + path('M11.5 9v3m4.5-4v4m4.5-2v3M7 15q5 0 5 3'),
      'grabbing',
    ),
  draw: (color: string) =>
    pointer(
      3,
      26,
      outlined('M3 26 5.5 17.5 19 4Q21 2 23 4L25 6Q27 8 25 10L11.5 23.5Z', color) +
        path('M3 26 5.5 17.5 11.5 23.5Z', 'white') +
        path('M3 26 4 22.5 6.5 25Z', edge, edge, 1) +
        path('M17 6l6 6') +
        path('M9 16 16 9', 'none', '#ffffffaa', 1.3),
    ),
  highlight: (color: string) =>
    pointer(
      3,
      26,
      outlined('M3 26 5 20 8 17 8 14 19 3Q20 2 21 3L28 10Q29 11 28 12L17 23H14L11 26Z', color) +
        path('M5 20 8 17V14L17 23H14L11 26Z', 'white') +
        path('M3 26 5 20 11 26Z', color) +
        path('M12 13 20 5', 'none', '#ffffffaa', 2),
    ),
  pen: () =>
    pointer(
      3,
      27,
      outlined('M3 27 6 14 14 11 21 4Q23 2 25 4L27 6Q29 8 27 10L20 17 16 24Z', edge) +
        path('M3 27 6 14 13 12 18 17 16 24Z', 'white') +
        path('M3 27 10 20') +
        path('M10 20h.01', 'none', edge, 3.5) +
        path('M16 10l4 4', 'none', 'white'),
    ),
  eraser: () =>
    pointer(
      4,
      21,
      outlined('M4 21Q2 19 4 17L17 4Q19 2 21 4L27 10Q29 12 27 14L15 26H9Z', '#fc91ae') +
        path('M4 21Q2 19 4 17L10 11 20 21 15 26H9Z', 'white') +
        outlined('M15 26H22', 'none'),
    ),
  text: (color: string) => caret(colored('M15 11V9H25V11M20 9V21M17 21H23', color)),
  underline: (color: string) =>
    caret(outlined('M15 8V14A4.5 4.5 0 0 0 24 14V8', 'none', 2) + colored('M14 23H25', color)),
  strikeout: (color: string) =>
    caret(
      outlined('M24 9C22 6 15 6 15 10Q15 12 18 13M21 16Q24 17 24 19C24 23 17 23 15 20', 'none', 2) +
        colored('M13 14.5H26', color),
    ),
  line: (color: string) => target(colored('M14 25 25 14', color)),
  arrow: (color: string) => target(colored('M14 25 25 14M16 14H25V23', color)),
  rectangle: (color: string) => target(colored('M14 15H27V25H14Z', color)),
  oval: (color: string) => target(colored('M27 20a6.5 5.5 0 1 1-13 0 6.5 5.5 0 1 1 13 0', color)),
  redact: () => target(outlined('M14 16H27V24H14Z', edge) + outlined('M14 12H21M19 28H27', 'none')),
  image: () =>
    target(
      outlined('M13 14H28V26H13Z', 'white') +
        path('M13 24l5-5 4 4 2-2 4 4') +
        path('M24 17.5h.01', 'none', edge, 2.8),
      'copy',
    ),
  sign: () => target(outlined('M11 24C19 18 20 10 17 12S12 30 20 20Q20 26 24 21L28 21M12 27H28', 'none')),
};

export function pdfCursor(tool: keyof typeof pointers, color = '#15171f'): string {
  return pointers[tool](color);
}
