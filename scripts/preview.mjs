// A browser-only copy for opening directly from disk. Build the module map
// from dist so adding a screen or moving an import needs no second file list.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

function inlineModules(directory) {
  // file:// cannot import neighboring modules in most browsers. Let TypeScript
  // handle import syntax and resolve the app's local modules in memory.
  const entries = readdirSync(directory)
    .filter((name) => name.endsWith('.js'))
    .map((name) => {
      const source = readFileSync(join(directory, name), 'utf8');
      const { outputText } = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      });
      return `${JSON.stringify('./' + name)}: (exports, require) => {\n${outputText}\n}`;
    });
  return `const modules={${entries.join(',\n')}};
const loaded = new Map();
function load(name) {
  if (!loaded.has(name)) {
    const exports = {};
    loaded.set(name, exports);
    modules[name](exports, load);
  }
  return loaded.get(name);
}
load('./app.js');`;
}

export function writePreview(root, out) {
  const screens = join(out, 'screens');
  const fragments = Object.fromEntries(
    readdirSync(screens)
      .filter((file) => file.endsWith('.html'))
      .map((file) => [file.slice(0, -5), readFileSync(join(screens, file), 'utf8')]),
  );
  const json = JSON.stringify(fragments).replaceAll('<', '\\u003c');
  const code = inlineModules(join(out, 'js')).replace(/<\/script/gi, '<\\/script');
  const html = readFileSync(join(out, 'index.html'), 'utf8')
    .replace(/<link rel="stylesheet" href="\.\/([\w-]+\.css)"\s*\/?>/g, (_, file) => {
      const css = readFileSync(join(out, file), 'utf8').replace(
        /url\(["']\.\/(fonts\/[\w-]+\.woff2|art\/app-icon\.png)["']\)/g,
        (_, asset) => {
          const mime = asset.endsWith('.woff2') ? 'font/woff2' : 'image/png';
          return `url("data:${mime};base64,${readFileSync(join(out, asset)).toString('base64')}")`;
        },
      );
      return '<style>' + css + '</style>';
    })
    .replace(/<script type="module" src="\.\/js\/app\.js"><\/script>/, '')
    .replace(
      '</body>',
      () => `<script type="application/json" id="embedded-screens">${json}</script>
<script type="module">${code}</script></body>`,
    );
  writeFileSync(join(root, 'Malafaty-Preview.html'), html);
}
