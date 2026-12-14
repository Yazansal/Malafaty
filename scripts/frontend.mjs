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
  cpSync(join(root,'public'), out, { recursive:true });
  const about = join(out,'screens','about.html');
  const license = readFileSync(join(out,'fonts','Alexandria-OFL.txt'),'utf8').trim();
  writeFileSync(about,readFileSync(about,'utf8').replace('<!-- Alexandria-OFL -->',
    () => license.replaceAll('&','&amp;').replaceAll('<','&lt;')));
  const output = join(out,'js');
  mkdirSync(output, { recursive:true });
  for (const file of readdirSync(join(root,'src')).filter(name => name.endsWith('.ts'))) {
    const input = readFileSync(join(root,'src',file),'utf8');
    writeFileSync(join(output,file.replace(/\.ts$/,'.js')),stripTypeScriptTypes(input));
  }
}

build();
if (process.argv.includes('--serve')) {
  const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.ttf':'font/ttf','.woff2':'font/woff2'};
  const port = Number(process.env.MALAFATY_PORT || 1420);
  createServer((request,response)=>{
    try {
      const url = new URL(request.url || '/', 'http://127.0.0.1');
      const file = resolve(out,'.'+decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
      if (!file.startsWith(out+sep) || !statSync(file).isFile()) throw new Error('Not found');
      response.writeHead(200, {
        'Content-Type':types[extname(file)] || 'application/octet-stream',
        'Cache-Control':'no-store'
      });
      response.end(readFileSync(file));
    } catch {
      response.writeHead(404).end('Not found');
    }
  }).listen(port,'127.0.0.1',()=>console.log('Malafaty preview: http://127.0.0.1:'+port));
}


if (process.argv.includes('--preview')) {
  const screens = join(out, 'screens');
  const logo = 'data:image/png;base64,'+readFileSync(join(out,'art','malafaty-logo.png')).toString('base64');
  const fragments=Object.fromEntries(readdirSync(screens).map(file=>[
    file.replace(/\.html$/,''), readFileSync(join(screens,file),'utf8').replaceAll('./art/malafaty-logo.png',logo)
  ]));
  const json=JSON.stringify(fragments).replace(/</g,'\\u003c');
  const code=['icons','files','page-order','i18n','pdf-tools-ui','pdf-marks','app'].map(name=>{
    const source = readFileSync(join(out,'js',name+'.js'),'utf8');
    const names = Array.from(source.matchAll(/^export (?:async )?(?:const|function|class) ([a-zA-Z]\w*)/gm),match=>match[1]);
    const body = source.replace(/^import .+;\r?$/gm,'').replace(/^export /gm,'')
      .replaceAll('./art/malafaty-logo.png',logo);
    const exposed = names.join(',');
    return names.length
      ? 'const {'+exposed+'}=(()=>{\n'+body+'\nreturn {'+exposed+'};\n})();'
      : '(()=>{\n'+body+'\n})();';
  }).join('\n');
  const css=['utilities','reference','app','appearance'].map(name=>readFileSync(join(out,name+'.css'),'utf8')).join('\n')
    .replace(/url\("\.\/fonts\/([a-z-]+\.woff2)"\)/g,(_,file)=>
      'url("data:font/woff2;base64,'+readFileSync(join(out,'fonts',file)).toString('base64')+'")')
    .replace(/url\("\.\/art\/(cursor-[a-z]+\.svg)"\)/g,(_,file)=>
      'url("data:image/svg+xml;base64,'+readFileSync(join(out,'art',file)).toString('base64')+'")');
  const html=readFileSync(join(out,'index.html'),'utf8')
    .replace(/  <link rel="stylesheet".+>\r?\n/g,'')
    .replace(/  <script type="module".+><\/script>\r?\n/,'')
    .replace('</head>',()=>'<style>'+css+'</style></head>')
    .replace('</body>',()=>'<script type="application/json" id="embedded-screens">'+json+'</script>\n<script type="module">'+code.replace(/<\/script/gi,'<\\/script')+'</script>\n</body>');
  writeFileSync(join(root,'Malafaty-V2-Preview.html'),html);
}
