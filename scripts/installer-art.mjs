// Rebuild the two NSIS bitmaps on Windows with "npm run installer:art".
// Release builds use the checked-in artwork and do not need Chromium.
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { landscape } from '../src/landscapes.ts';

const icons = new URL('../src-tauri/icons/', import.meta.url);
const logo = readFileSync(new URL('icon.png', icons)).toString('base64');
const violet = landscape('violet', false, false);
const scene = (view, width, height, y = 0) =>
  violet.replace('0 0 920 344', view).replace('<svg ', `<svg width="${width}" height="${height}" y="${y}" `);
const sidebar = `
  <defs>
    <linearGradient id="night" x2="0" y2="1">
      <stop stop-color="#211841"/><stop offset="1" stop-color="#44388c"/>
    </linearGradient>
    <linearGradient id="dusk" x2="0" y2="1">
      <stop stop-color="#44388c"/><stop offset="1" stop-color="#44388c" stop-opacity="0"/>
    </linearGradient>
    <path id="star" d="M0-4Q.6-.6 4 0Q.6.6 0 4Q-.6.6-4 0Q-.6-.6 0-4" fill="#fff3cd"/>
  </defs>
  <rect width="164" height="360" fill="#221945"/>
  <rect width="164" height="119" fill="url(#night)"/>
  ${scene('503 0 250 344', 164, 226, 118)}
  <rect y="118" width="164" height="38" fill="url(#dusk)"/>
  <g fill="#dfd3ff">
    <circle cx="19" cy="33" r=".7"/><circle cx="128" cy="15" r=".7"/>
    <circle cx="120" cy="55" r=".6"/><circle cx="33" cy="14" r=".5"/>
    <circle cx="12" cy="90" r=".6"/><circle cx="156" cy="69" r=".6"/>
    <circle cx="40" cy="109" r=".6"/><circle cx="137" cy="111" r=".8"/>
  </g>
  <use href="#star" x="36" y="53"/><use href="#star" x="139" y="37"/>
  <image href="data:image/png;base64,${logo}" x="54" y="17" width="56" height="56"/>
  <text x="82" y="96" text-anchor="middle" fill="white" font-family="Segoe UI" font-weight="700"
    font-size="24" letter-spacing="-.8">Malafaty</text>
  <g transform="translate(0 42)">
    <rect x="34" y="279" width="96" height="22" rx="11" fill="#403569" stroke="#79669e" stroke-width=".65"/>
    <path fill="#f8f5ff" d="M46 285h4.5v4.5H46z M51.5 285H56v4.5h-4.5z M46 290.5h4.5v4.5H46z M51.5 290.5H56v4.5h-4.5z"/>
    <text x="62" y="293.5" font-size="9.5" font-family="Segoe UI" font-weight="600" fill="white">Windows x64</text>
  </g>`;

const header = `
  <defs>
    <linearGradient id="fade">
      <stop stop-color="white"/><stop offset=".32" stop-color="white" stop-opacity=".96"/>
      <stop offset=".61" stop-color="white" stop-opacity="0"/>
    </linearGradient>
  </defs>
  ${scene('119 0 801 304', 150, 57)}
  <rect width="150" height="57" fill="url(#fade)"/>`;

// NSIS uses bottom-up, 24-bit Windows bitmaps with DWORD-aligned scanlines.
async function writeBitmap(page, name, w, h, art) {
  const width = w * 3;
  const height = h * 3;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${w} ${h}">${art}</svg>`;
  const pixels = await page.evaluate(async (source) => {
    const img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(source);
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const context = canvas.getContext('2d');
    context.drawImage(img, 0, 0);
    return new Uint8Array(context.getImageData(0, 0, img.width, img.height).data.buffer).toBase64();
  }, svg);
  const rgba = Buffer.from(pixels, 'base64');
  const stride = (width * 3 + 3) & ~3;
  const bmp = Buffer.alloc(54 + height * stride);
  bmp.write('BM');
  bmp.writeUInt32LE(bmp.length, 2);
  bmp.writeUInt32LE(54, 10);
  bmp.writeUInt32LE(40, 14);
  bmp.writeUInt32LE(width, 18);
  bmp.writeUInt32LE(height, 22);
  bmp.writeUInt16LE(1, 26);
  bmp.writeUInt16LE(24, 28);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = (y * width + x) * 4;
      const pos = 54 + (height - 1 - y) * stride + x * 3;
      bmp[pos] = rgba[pixel + 2];
      bmp[pos + 1] = rgba[pixel + 1];
      bmp[pos + 2] = rgba[pixel];
    }
  }
  writeFileSync(new URL(name, icons), bmp);
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await writeBitmap(page, 'sidebar.bmp', 164, 360, sidebar);
  await writeBitmap(page, 'header.bmp', 150, 57, header);
} finally {
  await browser.close();
}
