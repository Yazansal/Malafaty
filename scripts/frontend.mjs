import { cpSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateShellMenus } from './shell-menus.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = resolve(root, 'dist');

function build() {
  generateShellMenus(root);
  cpSync(join(root, 'public'), out, { recursive: true });
  cpSync(join(root, 'src-tauri', 'icons', 'icon.png'), join(out, 'art', 'app-icon.png'));
  const about = join(out, 'screens', 'about.html');
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  const license = (path) =>
    readFileSync(path, 'utf8').trim().replaceAll('&', '&amp;').replaceAll('<', '&lt;');
  writeFileSync(
    about,
    readFileSync(about, 'utf8')
      .replace('{{APP_VERSION}}', version)
      .replace('<!-- Alexandria-OFL -->', () => license(join(out, 'fonts', 'Alexandria-OFL.txt')))
      .replace('<!-- Malafaty-MIT -->', () => license(join(root, 'LICENSE'))),
  );
  const output = join(out, 'js');
  mkdirSync(output, { recursive: true });
  for (const file of readdirSync(join(root, 'src')).filter((name) => name.endsWith('.ts'))) {
    const input = readFileSync(join(root, 'src', file), 'utf8');
    writeFileSync(join(output, file.replace(/\.ts$/, '.js')), stripTypeScriptTypes(input));
  }
}

build();
if (process.argv.includes('--serve')) {
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.png': 'image/png',
    '.ttf': 'font/ttf',
    '.woff2': 'font/woff2',
  };
  const port = Number(process.env.MALAFATY_PORT || 1430);
  createServer((request, response) => {
    try {
      const url = new URL(request.url || '/', 'http://127.0.0.1');
      const file = resolve(
        out,
        '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname),
      );
      if (!file.startsWith(out + sep) || !statSync(file).isFile()) throw new Error('Not found');
      response.writeHead(200, {
        'Content-Type': types[extname(file)] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      response.end(readFileSync(file));
    } catch {
      response.writeHead(404).end('Not found');
    }
  }).listen(port, '127.0.0.1', () => console.log('Malafaty preview: http://127.0.0.1:' + port));
}

if (process.argv.includes('--preview')) {
  const { writePreview } = await import('./preview.mjs');
  writePreview(root, out);
}
