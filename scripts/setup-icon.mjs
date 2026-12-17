import { readFileSync, writeFileSync } from 'node:fs';

// The tray uses the square source icon. Give each Windows setup resolution
// its own antialiased alpha and legacy AND mask without resampling the logo.
export function writeSetupIcon(source, destination) {
  const ico = readFileSync(source);
  const count = ico.readUInt16LE(4);
  for (let index = 0; index < count; index++) {
    const entry = 6 + index * 16;
    const size = ico[entry] || 256;
    const offset = ico.readUInt32LE(entry + 12);
    const pixels = offset + 40;
    const mask = pixels + 4 * size * size;
    const stride = 4 * Math.ceil(size / 32);
    if (
      ico.readUInt32LE(offset) !== 40 ||
      ico.readUInt32LE(offset + 4) !== size ||
      ico.readUInt32LE(offset + 8) !== 2 * size ||
      ico.readUInt16LE(offset + 14) !== 32 ||
      mask + stride * size > offset + ico.readUInt32LE(entry + 8)
    ) {
      throw new Error('Setup requires square, 32-bit Windows DIB icon frames with an AND mask.');
    }
    const radius = size * 0.22;
    for (let y = 0; y < size; y++) {
      const dy = radius - Math.min(y, size - 1 - y) - 0.5;
      if (dy <= 0) continue;
      for (let x = 0; x < size; x++) {
        const dx = radius - Math.min(x, size - 1 - x) - 0.5;
        if (dx <= 0) continue;
        const coverage = Math.max(0, Math.min(1, radius + 0.5 - Math.hypot(dx, dy)));
        const alpha = pixels + (y * size + x) * 4 + 3;
        ico[alpha] = Math.round(ico[alpha] * coverage);
        if (ico[alpha] < 128) ico[mask + y * stride + (x >> 3)] |= 0x80 >> x % 8;
      }
    }
  }
  writeFileSync(destination, ico);
}
