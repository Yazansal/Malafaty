import assert from 'node:assert/strict';
import {spawn}
 from 'node:child_process';
import {readFileSync} from 'node:fs';
import {chromium} from 'playwright';

const preview = 'data:image/png;base64,'+readFileSync(process.argv[2]).toString('base64');
const address='http://127.0.0.1:1497';
const server=spawn(process.execPath,['scripts/frontend.mjs','--serve'],{
  env:{...process.env,MALAFATY_PORT:'1497'},stdio:['ignore','pipe','inherit']
});
let browser;
try {
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.once('exit',code=>reject(new Error('Preview server exited with '+code)));
    server.stdout.on('data',data=>{if(data.toString().includes(address)) resolve();});
  });
  browser=await chromium.launch();
  const page=await browser.newPage({viewport:{width:800,height:600}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const calls=[];
  await page.exposeFunction('recordFixtureCall',data=>calls.push(data));
  await page.addInitScript(({png})=>{
    const file='C:\\Fixtures\\Actual selected document with a long filename.pdf';
    localStorage.setItem('malafaty:recent',JSON.stringify([{name:file.split('\\').pop(),path:file,key:file,date:Date.now()}]));
    window.__TAURI__={
      core:{invoke:async (command,args)=>{
        await window.recordFixtureCall([command,args]);
        if(command==='choose_input') return window.pickFiles||[file];
        if(command==='take_launches') return [];
        if(command==='check_update') return null;
        if(['configure_tray','minimize_to_tray','quit_application','show_main_window','set_borderless'].includes(command)) return null;
        if(command==='supports_component_install') return true;
        if(command==='detect_engines') return ['Tesseract OCR'];
        if(command==='install_component') return null;
        if(command==='pdf_reader_sizes') return [[595,842],[595,842],[595,842]];
        if(command==='pdf_reader_text_boxes'){
          if(window.pauseText) await new Promise(resolve=>{window.finishText=resolve;});
          if(args.path.endsWith('Second.pdf')&&!args.ocr) return [];
          return [[0,[[.12,.15],[.3,.15],[.12,.2],[.3,.2]],args.ocr?'Scanned':'Example'],
                  [0,[[.31,.15],[.4,.15],[.31,.2],[.4,.2]],' text']];
        }
        if(command==='find_pdf_text') return [1];
        if(command==='save_pdf_edits') return args.output;
        if(command==='pdf_reader_preview'||command==='pdf_page_image') return png;
        if(command==='pdf_tool_info') return {pages:3};
        if(command==='choose_save') return 'C:\\Fixtures\\result.pdf';
        if(command==='apply_pdf_tool') return args.output;
        if(command==='run_task') return {outputs:[],text:'Real fixture OCR result'};
        throw new Error('Unexpected desktop command: '+command);
      }},
      event:{listen:async(name,callback)=>{if(name==='malafaty://quit-requested')window.quitFromTray=callback;return ()=>{};}},
      window:{getCurrentWindow:()=>({onDragDropEvent:async()=>()=>{},minimize:()=>window.recordFixtureCall(['window.minimize']),toggleMaximize:async()=>{},close:()=>window.recordFixtureCall(['window.close'])})}
    };
  },{png:preview});

  await page.goto(address+'/#home');
  const welcome=page.locator('dialog.welcome-dialog');
  await welcome.waitFor();
  await welcome.getByRole('heading',{name:'Welcome to Malafaty',exact:true}).waitFor();
  assert.equal(await welcome.getByRole('tab').count(),4);
  await welcome.getByRole('tab',{name:'Shortcuts'}).click();
  await welcome.getByRole('button',{name:'Finish',exact:true}).click();
  await welcome.waitFor({state:'hidden'});
  await page.getByRole('main',{name:'Home'}).waitFor();
  assert(calls.some(([cmd,args])=>cmd==='configure_tray'&&!args.arabic));
  await page.locator('[data-window="close"]').click();
  await page.locator('[data-window="minimize"]').click();
  assert(calls.some(([cmd])=>cmd==='window.close'));
  assert(calls.some(([cmd])=>cmd==='window.minimize'));
  assert(!calls.some(([cmd])=>cmd==='quit_application'));
  await page.evaluate(()=>window.quitFromTray());
  await page.waitForFunction(()=>document.querySelector('[data-window="close"]')!==null);
  assert(calls.some(([cmd])=>cmd==='quit_application'));
  await page.keyboard.press('Control+k');
  const palette=page.getByRole('dialog',{name:'Command palette'});
  await palette.waitFor();
  assert(await palette.evaluate(el=>el.matches(':modal')&&getComputedStyle(el).position==='fixed'));
  const glyph=locator=>locator.locator('svg path').getAttribute('d');
  const routeIcon=key=>glyph(palette.locator('[data-command="'+key+'"]'));
  const queueIcon=await routeIcon('queue');
  const batchIcon=await routeIcon('batch');
  const signIcon=await routeIcon('sign-pdf');
  assert.equal(await glyph(page.locator('[data-title-queue]')),queueIcon);
  assert.equal(await glyph(page.locator('#right-sidebar a[href="#batch"]')),batchIcon);
  assert.equal(new Set([queueIcon,batchIcon,await routeIcon('pdf-layers')]).size,3);
  await page.keyboard.press('Escape');
  await palette.waitFor({state:'hidden'});
  const pdfIcons=page.locator('#cat-pdf a svg');
  assert.equal(await pdfIcons.count(),24);
  const toolPaths=await pdfIcons.evaluateAll(nodes=>nodes.map(svg=>svg.querySelector('path')?.getAttribute('d')));
  assert(toolPaths.every(Boolean)&&new Set(toolPaths).size===24,'Every PDF shortcut needs a distinct icon');
  assert.equal(await glyph(page.locator('#cat-pdf a[href="#sign-pdf"]')),signIcon);
  assert.equal(await page.locator('#cat-pdf a[href="#pdf-viewer"]').count(),0);
  assert.equal(await pdfIcons.evaluateAll(icons=>new Set(icons.map(icon=>getComputedStyle(icon).color)).size),1);
  assert.equal(await page.locator('#cat-docs, #cat-images').count(),0);
  assert.equal(await page.locator('#right-sidebar [aria-label="Offline mode"]').count(),0);
  assert.equal(await page.locator('main [data-component-id="badge-status"]').count(),0);
  const sidebarIsOnRight=()=>page.locator('#right-sidebar').evaluate(el=>
    el.getBoundingClientRect().left>=document.querySelector('#workspace').getBoundingClientRect().right-1);
  assert(await sidebarIsOnRight());
  const table=page.locator('.recent-table');
  const pdfIcon=page.locator('[aria-controls="cat-pdf"] [data-icon="picture_as_pdf"] svg');
  await pdfIcon.waitFor();
  assert.equal(await pdfIcon.getAttribute('stroke'),'currentColor');
  assert.equal(await pdfIcon.getAttribute('fill'),'none');
  const pdfPath=await pdfIcon.locator('path').getAttribute('d');
  assert(pdfPath);
  const pdfArt='svg path[d="'+pdfPath+'"]';
  assert.equal(await table.locator('[data-recent]').first().locator(pdfArt).count(),1);
  const noOverlap=await table.evaluate(el=>{
    const row=Array.from(el.querySelectorAll('tbody tr:first-child > td')).filter(cell=>getComputedStyle(cell).display!=='none');
    return row.length>=3 && row.every((cell,index)=>index===0||row[index-1].getBoundingClientRect().right<=cell.getBoundingClientRect().left+.5)
      && el.getBoundingClientRect().right<=el.closest('main').getBoundingClientRect().right;
  });
  assert(noOverlap,'Recent Files must fit without overlapping at 800 pixels');
  await page.evaluate(()=>{window.pickFiles=['C:\\Fixtures\\Notes.md'];});
  await page.getByRole('button',{name:'Browse Files',exact:true}).click();
  const imported=page.locator('#inline-import-icon');
  await imported.waitFor();
  assert.notEqual(await glyph(imported),pdfPath,'Markdown imports must not display a PDF badge');
  await page.getByRole('button',{name:'Dismiss import'}).click();
  await page.evaluate(()=>{window.pickFiles=undefined;});

  await page.goto(address+'/#protect-pdf');
  const encryptIcon=await glyph(page.getByRole('button',{name:'Encrypt & Save PDF'}));
  await page.getByRole('button',{name:'Unlock PDF',exact:true}).click();
  const unlockIcon=await glyph(page.getByRole('button',{name:'Unlock & Save PDF'}));
  assert.equal(new Set([encryptIcon,unlockIcon,await glyph(page.locator('#cat-pdf a[href="#protect-pdf"]'))]).size,3);
  await page.getByRole('button',{name:'Protect PDF',exact:true}).click();
  assert.equal(await glyph(page.getByRole('button',{name:'Encrypt & Save PDF'})),encryptIcon);

  await page.goto(address+'/#ocr-pdf');
  await page.getByRole('main',{name:'OCR & Text Extraction'}).waitFor();
  assert(!(await page.locator('main').innerText()).includes('Local Invoice'));
  assert.equal(await page.locator('[data-ocr-preview]').isVisible(),false);
  assert.equal(await page.locator('#ocr-output').inputValue(),'');
  await page.getByRole('button',{name:'Open scan'}).click();
  await page.locator('[data-ocr-preview] img').waitFor();
  await page.getByRole('button',{name:'Run OCR'}).click();
  await page.waitForFunction(()=>document.querySelector('#ocr-output').value==='Real fixture OCR result');

  await page.goto(address+'/#convert');
  await page.getByRole('main',{name:'File Converter'}).waitFor();
  assert(!(await page.locator('main').innerText()).includes('Q4 Financial Summary'));
  assert.equal(await page.locator('[data-input-preview]').isVisible(),false);
  await page.getByRole('button',{name:'Add more files'}).click();
  await page.locator('[data-input-preview] img').waitFor();
  const outputs=()=>page.locator('#target-format option').evaluateAll(options=>options.map(o=>o.value).sort());
  assert.deepEqual(await outputs(),['docx','jpg','png','txt','xlsx']);
  assert.equal(await page.locator('.file-line').locator(pdfArt).count(),1);
  await page.locator('main [data-remove]').click();
  await page.evaluate(()=>{window.pickFiles=['C:\\Fixtures\\Notes.docx'];});
  await page.getByRole('button',{name:'Add more files'}).click();
  await page.locator('main [data-remove]').waitFor();
  assert.deepEqual(await outputs(),['html','md','txt']);
  assert.equal(await page.locator('.file-line').locator(pdfArt).count(),0);
  await page.evaluate(()=>{window.pickFiles=undefined;});

  await page.goto(address+'/#pdf-viewer');
  await page.getByRole('main',{name:'Edit PDF'}).waitFor();
  await page.evaluate(()=>{window.pickFiles=['C:\\Fixtures\\First.pdf','C:\\Fixtures\\Second.pdf'];});
  await page.getByRole('button',{name:'Open PDF'}).click();
  await page.locator('[data-reader-preview] img[alt="Page 1"]').waitFor();
  const editorTabs=page.locator('[data-editor-tabs] [role=tab]');
  assert.equal(await editorTabs.count(),2);
  assert.equal(await editorTabs.locator(pdfArt).count(),2);
  const firstTool=page.locator('[data-editor-mode]').first();
  assert.notEqual(await glyph(page.locator('[data-editor-mode="draw"]')),signIcon);
  assert.equal(await firstTool.getAttribute('data-editor-mode'),'select');
  assert.equal(await firstTool.getAttribute('aria-pressed'),'true');
  const toolIcons=await page.locator('.editor-toolbar button').evaluateAll(buttons=>
    buttons.map(button=>button.querySelector('svg[aria-hidden="true"]')?.innerHTML));
  assert(toolIcons.every(Boolean),'Each PDF tool needs an icon');
  assert.equal(new Set(toolIcons).size,toolIcons.length,'PDF tools must have distinct icons in compact mode');
  const firstWord=page.locator('[data-page="0"] .pdf-text span').first();
  await firstWord.waitFor();
  assert.equal((await firstWord.textContent()).trim(),'Example');
  const startWord=await firstWord.boundingBox();
  const endWord=await page.locator('[data-page="0"] .pdf-text span').last().boundingBox();
  const lineY=startWord.y+startWord.height/2;
  await page.mouse.move(startWord.x+1,lineY);
  await page.mouse.down();
  await page.mouse.move(endWord.x+endWord.width+16,lineY,{steps:6});
  await page.mouse.up();
  assert.equal(await page.evaluate(()=>getSelection().toString().trim()),'Example text');
  await page.keyboard.press('Escape');
  await firstWord.dblclick();
  assert.match(await page.evaluate(()=>getSelection().toString()),/Example/);
  await page.getByRole('button',{name:'Highlight',exact:true}).click();
  assert.match(await page.locator('[data-editor-position]').innerText(),/1 annotations?/);
  await page.getByRole('button',{name:'Extract selected page'}).click();
  await page.waitForFunction(()=>!document.querySelector('.editor-save').disabled);
  assert(calls.some(([cmd,args])=>cmd==='save_pdf_edits'&&args.edits.length===1&&args.edits[0].vectors[0].style==='highlight'));
  await page.getByRole('button',{name:'Dismiss notification'}).click();
  assert.equal(await page.locator('[data-dirty]').count(),1);
  await page.keyboard.press('Control+z');
  assert.equal(await page.locator('[data-dirty]').count(),0);
  await page.keyboard.press('Escape');
  const thumbs=page.locator('[data-reader-pages]');
  await thumbs.locator('img').first().waitFor();
  const divider=page.getByRole('separator',{name:'Resize page thumbnails'});
  const oldWidth=(await thumbs.boundingBox()).width;
  await divider.press('ArrowLeft');
  assert((await thumbs.boundingBox()).width<oldWidth);
  const gripBox=await divider.boundingBox();
  const gripX=gripBox.x+gripBox.width/2,gripY=gripBox.y+gripBox.height/2;
  await page.mouse.move(gripX,gripY);await page.mouse.down();
  await page.mouse.move(gripX-18,gripY,{steps:3});await page.mouse.up();
  const resized=(await thumbs.boundingBox()).width;
  assert(resized<oldWidth-20);
  const toggle=page.locator('[data-toggle-pages]');
  await toggle.click();assert(!await thumbs.isVisible());
  await toggle.click();assert(await thumbs.isVisible());
  await page.getByRole('button',{name:'Next page'}).click();
  await page.locator('[data-reader-preview] img[alt="Page 2"]').waitFor();
  assert(calls.some(([name,args])=>name==='pdf_reader_preview'&&args.page===2));

  await page.getByRole('button',{name:'Rotate page right'}).click();
  await editorTabs.nth(1).click();
  assert.equal(await page.locator('[data-page-input]').inputValue(),'1');
  assert(await page.locator('[data-history=undo]').isDisabled());
  await page.locator('[data-page="0"] .pdf-text span').filter({hasText:'Scanned'}).waitFor();
  await editorTabs.first().click();
  assert.equal(await page.locator('[data-page-input]').inputValue(),'2');
  assert(await page.locator('[data-history=undo]').isEnabled());
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+f');
  await page.keyboard.type('Example');
  await page.keyboard.press('Enter');
  await page.locator('[data-page="0"] [data-match]').first().waitFor();
  await thumbs.locator('[data-reader-index="2"]').click();
  await page.evaluate(()=>{window.pickFiles=undefined;});
  await page.locator('[data-reader-preview] canvas').first().waitFor();
  const viewport=page.getByLabel('Scrollable PDF editor');
  assert(await viewport.evaluate(el=>el.scrollHeight>el.clientHeight));
  await viewport.evaluate(el=>{el.scrollTop=el.scrollHeight;});
  await page.waitForFunction(()=>document.querySelector('#editor-status').textContent.includes('Page 3 of 3'));
  const cursors=new Set();
  for(const tool of ['Pan','Highlight','Add Text','Draw','Redact']){
    await page.getByRole('button',{name:tool,exact:true}).click();
    const target=page.locator('[data-page="2"] canvas');
    cursors.add(await target.evaluate(el=>getComputedStyle(el).cursor));
    assert.equal(await page.getByRole('button',{name:tool,exact:true}).getAttribute('aria-pressed'),'true');
  }
  assert.equal(cursors.size,5,'Each editor tool must have a distinct cursor');
  await page.getByRole('button',{name:'Sign',exact:true}).click();
  const signature=page.getByRole('dialog').filter({hasText:'Create a signature'});
  await signature.getByLabel('Signature method').selectOption('type');
  await signature.getByLabel('Name',{exact:true}).fill('Sample Signature');
  await signature.getByRole('button',{name:'Place Signature'}).click();
  await page.waitForFunction(()=>document.querySelector('[data-reader-scroll]').dataset.editorTool==='sign');
  await page.getByRole('button',{name:'Highlight',exact:true}).click();
  const pink=page.getByRole('button',{name:'Pink highlight'});
  await pink.click();
  assert.equal(await pink.getAttribute('aria-pressed'),'true');
  const rect=page.getByRole('button',{name:'Rectangle',exact:true});
  await rect.click();
  const surface=await page.locator('[data-page="2"] canvas').boundingBox();
  assert(surface);
  await page.mouse.move(surface.x+30,Math.max(surface.y,await viewport.evaluate(el=>el.getBoundingClientRect().top))+20);
  await page.mouse.down();
  await page.mouse.move(surface.x+80,Math.max(surface.y,await viewport.evaluate(el=>el.getBoundingClientRect().top))+60,{steps:4});
  await page.mouse.up();
  const undo=page.getByRole('button',{name:'Undo',exact:true});
  const redo=page.getByRole('button',{name:'Redo',exact:true});
  await undo.waitFor();
  await page.waitForFunction(()=>!document.querySelector('button[title="Undo (Ctrl+Z)"]').disabled);
  const pageShape=()=>page.locator('[data-page="2"]').evaluate(el=>el.style.aspectRatio);
  const shape=await pageShape();
  const countMarks=n=>page.waitForFunction(n=>document.querySelector('#editor-status').textContent.includes(n+' annotation'),n);
  await countMarks(1);
  await page.keyboard.press('Control+z');await countMarks(0);
  assert(await redo.isEnabled());assert.equal(await pageShape(),shape);
  await page.keyboard.press('Control+Shift+z');await countMarks(1);
  // A German-layout Z is reported on the physical KeyY.
  await rect.dispatchEvent('keydown',{ctrlKey:true,key:'z',code:'KeyY'});
  await countMarks(0);assert.equal(await pageShape(),shape);
  await page.keyboard.press('Control+y');await countMarks(1);
  assert(await undo.isEnabled());

  await page.getByRole('button',{name:'Rotate page right'}).click();
  await page.waitForFunction(before=>document.querySelector('[data-page="2"]').style.aspectRatio!==before,shape);
  const rotated=await pageShape();
  // While the pointer is still down the gesture, not the previous rotation, owns Undo.
  await page.getByRole('button',{name:'Draw',exact:true}).click();
  const drawing=page.locator('[data-page="2"] canvas');
  await drawing.scrollIntoViewIfNeeded();
  const drawBounds=await drawing.boundingBox(), clip=await viewport.boundingBox();
  const top=Math.max(drawBounds.y,clip.y)+30;
  await page.mouse.move(drawBounds.x+32,top);
  await page.mouse.down();
  await page.mouse.move(drawBounds.x+92,top+10);
  await page.keyboard.press('Control+z');
  await page.mouse.up();
  await countMarks(1);
  assert.equal(await pageShape(),rotated);
  assert(await redo.isDisabled());

  // Native text was already prefetched on open. Delay a fresh OCR pass instead.
  await page.evaluate(()=>{window.pauseText=true;});
  await page.locator('[data-editor-ocr]').click();
  await page.waitForFunction(()=>window.finishText!==undefined);
  await page.getByRole('button',{name:'Highlight',exact:true}).click();
  const rotatedPage=page.locator('[data-page="2"] canvas');
  await rotatedPage.scrollIntoViewIfNeeded();
  const bounds=await rotatedPage.boundingBox();
  const scrollBox=await viewport.boundingBox();
  const y=Math.max(bounds.y,scrollBox.y)+20;
  await page.mouse.move(bounds.x+24,y);
  await page.mouse.down();
  await page.mouse.move(bounds.x+68,y);
  await page.mouse.up();
  await page.waitForFunction(()=>window.finishText!==undefined);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  assert(await undo.isDisabled());
  assert(await page.getByRole('button',{name:'Rotate page right'}).isDisabled());
  await page.evaluate(()=>window.finishText());
  await page.waitForFunction(()=>!document.querySelector('button[title="Redo (Ctrl+Y)"]').disabled);
  await countMarks(1);
  assert.equal(await pageShape(),rotated);
  await page.keyboard.press('Control+y');await countMarks(2);
  await undo.click();await countMarks(1);
  assert.equal(await pageShape(),rotated);
  await redo.click();await countMarks(2);
  assert.equal(await pageShape(),rotated);

  await page.evaluate(()=>{window.pauseText=false;});
  await page.keyboard.press('Control+w');
  await page.getByRole('button',{name:'Cancel',exact:true}).click();
  assert.equal(await editorTabs.count(),2);
  await page.keyboard.press('Control+s');
  await page.waitForFunction(()=>!document.querySelector('[data-dirty]'));
  assert(calls.some(([cmd,args])=>cmd==='save_pdf_edits'&&args.edits.length===3&&args.edits[2].rotation===90));
  await page.keyboard.press('Control+w');
  await page.waitForFunction(()=>document.querySelectorAll('[data-editor-tabs] [role=tab]').length===1);
  await page.keyboard.press('Control+w');
  await page.locator('.editor-empty').waitFor();
  assert.equal(await editorTabs.count(),0);
  await page.goto(address+'/#home');
  await page.locator('[data-recent]').first().click();
  await page.locator('[data-editor-tabs] [role=tab]').waitFor();
  assert.equal(await page.evaluate(()=>location.hash),'#edit-pdf');
  await page.keyboard.press('Control+w');
  await page.locator('.editor-empty').waitFor();
  await page.goto(address+'/#crop-pdf');
  await page.getByRole('button',{name:'Open PDF'}).click();
  await page.getByRole('spinbutton',{name:'Left',exact:true}).fill('14');
  await page.getByRole('button',{name:'Save PDF',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('result.pdf'));
  assert(calls.some(([name,args])=>name==='apply_pdf_tool'&&args.tool==='crop'&&args.options.left==='14'));

  await page.goto(address+'/#organize-pages');
  await page.getByRole('button',{name:'Open PDF'}).click();
  const grips=page.locator('[data-page-grid] [data-page-grip]');
  await grips.nth(2).waitFor();
  await grips.nth(0).dragTo(grips.nth(2));
  const order=()=>page.locator('.page-tile-actions > span').allTextContents();
  assert.deepEqual(await order(),['Page 2','Page 3','Page 1']);
  await undo.click();assert.deepEqual(await order(),['Page 1','Page 2','Page 3']);
  await redo.click();
  await page.getByRole('button',{name:'Save PDF',exact:true}).click();
  assert(calls.some(([name,args])=>name==='run_task'&&args.task.operation==='organize-pages'&&args.task.pages.join(',')==='2,3,1'));

  await page.goto(address+'/#settings');
  await page.locator('[data-minimize-tray]').check();
  await page.locator('[data-window="minimize"]').click();
  assert(calls.some(([cmd])=>cmd==='minimize_to_tray'));
  await page.getByRole('button',{name:'Manage',exact:true}).click();
  const tools=page.getByRole('dialog').filter({hasText:'Conversion tools'});
  assert.equal(await tools.getByRole('button',{name:/Download and install/}).count(),2);
  await tools.getByRole('button',{name:'Download and install Pandoc'}).click();
  await tools.getByText('Pandoc is ready.').waitFor();
  assert.deepEqual(calls.filter(([cmd])=>cmd==='install_component'),[['install_component',{component:'pandoc'}]]);
  await tools.getByRole('button',{name:'Done'}).click();
  const appearance=page.locator('.appearance-settings');
  const paletteColors=async()=>page.evaluate(()=>{
    const style=getComputedStyle(document.documentElement);
    return ['--dark-primary','--dark-background'].map(name=>style.getPropertyValue(name).trim());
  });
  const titleBar=async()=>page.locator('#app-shell > header').evaluate(header=>{
    const positions=['minimize','maximize','close'].map(id=>
      header.querySelector('[data-window="'+id+'"]').getBoundingClientRect().left);
    return {positions,overflow:header.scrollWidth>header.clientWidth};
  });
  const englishBar=await titleBar();
  const [minimize,maximize,close]=englishBar.positions;
  assert(minimize<maximize&&maximize<close&&close>page.viewportSize().width-60);
  assert(!englishBar.overflow);
  const picker=appearance.locator('input[name="color-theme"]');
  const mode=appearance.locator('[data-theme-mode]');
  const borderless=appearance.locator('[data-borderless-switch]');
  for(const value of ['dark','light']){
    await mode.selectOption(value);
    const colors=[];
    for(const option of await appearance.locator('.theme-options label').all()){
      await option.click();
      colors.push(await paletteColors());
    }
    assert.equal(colors.length,6);
    for(const i of [0,1]) assert.equal(new Set(colors.map(c=>c[i])).size,colors.length);
  }
  await appearance.getByText('Ocean',{exact:true}).click();
  await mode.selectOption('system');
  for(const colorScheme of ['light','dark']){
    await page.emulateMedia({colorScheme});
    await page.waitForFunction(theme=>document.documentElement.dataset.theme===theme,colorScheme);
    assert.equal(await page.locator('html').getAttribute('data-palette'),'ocean');
  }
  await borderless.check();
  assert.equal(await appearance.evaluate(el=>getComputedStyle(el).borderRadius),'0px');
  assert.equal(await page.locator('[data-reveal-folder]').isChecked(),false);
  await page.getByLabel('App language').selectOption('ar');
  assert.equal(await page.locator('html').getAttribute('dir'),'rtl');
  // Exercise both bundled files. A computed font stack alone also passes on fallback.
  assert.equal(await page.evaluate(async()=>(await document.fonts.load('600 14px Alexandria','ملفاتي PDF')).length),2);
  assert.deepEqual(await titleBar(),englishBar);
  assert.equal(await appearance.getByRole('switch',{name:'واجهة بلا حدود'}).isChecked(),true);
  assert(await sidebarIsOnRight());
  assert.equal(await page.locator('#right-sidebar').evaluate(el=>getComputedStyle(el).direction),'rtl');
  assert.match(await page.locator('main h1').evaluate(el=>getComputedStyle(el).fontFamily),/^Alexandria\b/i);
  await page.goto(address+'/#edit-pdf');
  await page.locator('.editor-heading [data-open-pdf]').click();
  await page.locator('[data-reader-pages] img').first().waitFor();
  assert(await sidebarIsOnRight());
  assert.equal((await thumbs.boundingBox()).width,resized);
  assert((await thumbs.boundingBox()).x<(await page.locator('[data-reader-scroll]').boundingBox()).x);
  assert.equal(await firstTool.getAttribute('aria-label'),'تحديد');
  await page.goto(address+'/#about');
  await page.getByRole('button',{name:'تراخيص المصادر المفتوحة'}).click();
  await page.locator('#credits-panel summary').click();
  assert.match(await page.locator('#credits-panel pre').innerText(),/The Alexandria Project Authors/);
  await page.goto(address+'/#home');
  await page.locator('main .conversion-name').filter({hasText:/^PDF to Word$/}).first().waitFor();
  await page.locator('main').getByText('الصور to PDF',{exact:true}).waitFor();
  assert(await page.locator('#quick-import-zone h2').evaluate(el=>el.clientHeight<=parseFloat(getComputedStyle(el).lineHeight)+1));
  await page.keyboard.press('Control+k');
  await page.getByRole('textbox',{name:'البحث عن الأدوات والملفات الأخيرة'}).fill('تنظيم الصفحات');
  await page.keyboard.press('Enter');
  await page.getByRole('main',{name:'تنظيم الصفحات'}).waitFor();
  await page.reload();
  await page.getByRole('main',{name:'تنظيم الصفحات'}).waitFor();
  await page.goto(address+'/#settings');
  await page.getByLabel('لغة التطبيق').selectOption('en');
  assert.equal(await page.locator('html').getAttribute('dir'),'ltr');
  assert.doesNotMatch(await page.locator('main h1').evaluate(el=>getComputedStyle(el).fontFamily),/Alexandria/i);
  assert.deepEqual(await titleBar(),englishBar);
  assert.equal(await mode.inputValue(),'system');
  assert(await picker.and(page.locator('[value="ocean"]')).isChecked());
  assert(await borderless.isChecked());
  await borderless.uncheck();
  assert.notEqual(await appearance.evaluate(el=>getComputedStyle(el).borderRadius),'0px');
  assert.deepEqual(calls.filter(([cmd])=>cmd==='set_borderless').map(([,args])=>args.enabled),[true,true,false]);
  assert.deepEqual(errors,[]);
  console.log('Passed: welcome, palette, sidebar, previews, OCR, PDF navigation, editor annotations and history, page reordering, and Arabic UI.');
} finally {
  await browser?.close();
  server.kill();
}
