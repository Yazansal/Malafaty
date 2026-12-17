// Called by Cargo from src-tauri. Keep the installed paths and checksums in
// the application, never in an archive supplied by the installer.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';

const root = resolve('engine-runtime');
const generated = join('integration', 'generated');
const out = process.env.OUT_DIR;
// Cargo uses either build/<crate-hash>/out or build/<crate>/<hash>/out.
const build = resolve(out, '../..');
const portable = resolve(build, basename(build) === 'build' ? '..' : '../..', 'engines');
const files = new Map();
const directories = new Set();
const manifest = [];
const cleanup = ['!macro DeleteRuntimeFiles'];
let size = 0;

for (const component of ['python', 'site-packages', 'tesseract']) {
  const source = join(root, component);
  if (!existsSync(source)) continue;
  for (const entry of readdirSync(source, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const name = relative(root, path);
    if (name.split('\\').includes('__pycache__') || name.endsWith('.pyc')) continue;
    if (/[$"\t\r\n]/.test(name)) throw new Error('Unsupported runtime path ' + name);
    files.set(name, readFileSync(path));
  }
}

// pip may leave a second copy of the relocated native libraries in .data.
// Drop a file only if its installed counterpart is byte-for-byte identical.
for (const [name, bytes] of files) {
  const match = /^site-packages\\[^\\]+\.data\\platlib\\(.+)$/.exec(name);
  if (match && files.get(join('site-packages', match[1]))?.equals(bytes)) files.delete(name);
}

// The pinned Tesseract distribution also contains training and GUI libraries
// (Pango, ICU, Cairo). Follow the DLL names referenced by the OCR executable
// and its libraries. Keep the Microsoft runtime used by optional tools.
const dlls = new Map(
  [...files.keys()]
    .filter((n) => /^tesseract\\(?:lib.*|zlib1)\.dll$/i.test(n))
    .map((n) => [n.toLowerCase().slice('tesseract\\'.length), n]),
);
const required = new Set(['tesseract\\tesseract.exe']);
for (const name of required) {
  const bytes = files.get(name);
  if (!bytes) continue;
  const binary = bytes.toString('latin1').toLowerCase();
  for (const [dll, library] of dlls) {
    if (binary.includes(dll + '\0')) required.add(library);
  }
}
for (const name of dlls.values()) if (!required.has(name)) files.delete(name);

const paths = [...files.keys()].sort();
for (const name of paths) {
  const bytes = files.get(name);
  size += bytes.length;
  manifest.push([createHash('sha256').update(bytes).digest('hex'), bytes.length, name].join('\t'));
  // Keep standalone builds usable without running setup.
  const dest = join(portable, name);
  if (!existsSync(dest) || !readFileSync(dest).equals(bytes)) {
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, bytes);
  }
  cleanup.push('  Delete "$INSTDIR\\engines\\' + name + '"');
  for (let dir = dirname(name); dir !== '.'; dir = dirname(dir)) directories.add(dir);
}
for (const dir of [...directories].sort().reverse()) cleanup.push('  RMDir "$INSTDIR\\engines\\' + dir + '"');
cleanup.push('!macroend');
const index = manifest.join('\n');
writeFileSync(join(out, 'runtime-manifest.txt'), index);
mkdirSync(generated, { recursive: true });
const missing = [
  'python\\python.exe',
  'site-packages\\pypdf\\__init__.py',
  'tesseract\\tesseract.exe',
  ...['ara', 'eng', 'fra'].map((lang) => 'tesseract\\tessdata\\' + lang + '.traineddata'),
].filter((n) => !files.has(n));
if (missing.length) {
  // Development without a staged runtime can use system tools. Never ship it.
  writeFileSync(
    join(generated, 'runtime.nsh'),
    '!error "Missing engine-runtime files: ' + missing.join(', ') + '"\n',
  );
} else {
  const archive = join(generated, 'runtime.br');
  const cache = join(generated, 'runtime.index');
  if (!existsSync(archive) || !existsSync(cache) || readFileSync(cache, 'utf8') !== index) {
    const compressed = brotliCompressSync(Buffer.concat(paths.map((n) => files.get(n))), {
      params: {
        [constants.BROTLI_PARAM_QUALITY]: 8,
        [constants.BROTLI_PARAM_LGWIN]: 24,
      },
    });
    writeFileSync(archive + '.tmp', compressed);
    renameSync(archive + '.tmp', archive);
    writeFileSync(cache, index);
  }
  writeFileSync(
    join(generated, 'runtime.nsh'),
    '!define RUNTIME_KIB ' + Math.ceil(size / 1024) + '\n' + cleanup.join('\n') + '\n',
  );
}
