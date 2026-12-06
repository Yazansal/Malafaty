import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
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
        if(command==='choose_input') return [file];
        if(command==='take_launches') return [];
        if(command==='check_update') return null;
        if(command==='pdf_reader_sizes') return [[595,842],[595,842],[595,842]];
        if(command==='pdf_reader_preview'||command==='pdf_page_image') return png;
        if(command==='run_task') return {outputs:[],text:'Real fixture OCR result'};
        throw new Error('Unexpected desktop command: '+command);
      }},
      window:{getCurrentWindow:()=>({onDragDropEvent:async()=>()=>{},minimize:async()=>{},toggleMaximize:async()=>{},close:async()=>{}})}
    };
  },{png:preview});

  await page.goto(address+'/#home');
  await page.getByRole('main',{name:'Home'}).waitFor();
  const table=page.locator('.recent-table');
  const noOverlap=await table.evaluate(el=>{
    const row=Array.from(el.querySelectorAll('tbody tr:first-child > td')).filter(cell=>getComputedStyle(cell).display!=='none');
    return row.length>=3 && row.every((cell,index)=>index===0||row[index-1].getBoundingClientRect().right<=cell.getBoundingClientRect().left+.5)
      && el.getBoundingClientRect().right<=el.closest('main').getBoundingClientRect().right;
  });
  assert(noOverlap,'Recent Files must fit without overlapping at 800 pixels');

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

  await page.goto(address+'/#pdf-viewer');
  await page.getByRole('main',{name:'PDF Viewer'}).waitFor();
  await page.getByRole('button',{name:'Open PDF'}).click();
  await page.locator('[data-reader-preview] img[alt="Page 1"]').waitFor();
  await page.getByRole('button',{name:'Next page'}).click();
  await page.locator('[data-reader-preview] img[alt="Page 2"]').waitFor();
  assert(calls.some(([name,args])=>name==='pdf_reader_preview'&&args.page===2));

  await page.getByRole('button',{name:'Open in Editor'}).click();
  await page.getByRole('main',{name:'Edit PDF'}).waitFor();
  await page.locator('[data-reader-preview] canvas').first().waitFor();
  const viewport=page.getByLabel('Scrollable PDF editor');
  assert(await viewport.evaluate(el=>el.scrollHeight>el.clientHeight));
  await viewport.evaluate(el=>{el.scrollTop=el.scrollHeight;});
  await page.waitForFunction(()=>document.querySelector('#editor-status').textContent.includes('Page 3 of 3'));
  const cursors=new Set();
  for(const tool of ['Pan','Highlight','Add Text','Draw','Sign','Redact']){
    await page.getByRole('button',{name:tool,exact:true}).click();
    const target=page.locator('[data-page="2"] canvas');
    cursors.add(await target.evaluate(el=>getComputedStyle(el).cursor));
    assert.equal(await page.getByRole('button',{name:tool,exact:true}).getAttribute('aria-pressed'),'true');
  }
  assert.equal(cursors.size,6,'Each editor tool must have a distinct cursor');
  await page.getByRole('button',{name:'Highlight',exact:true}).click();
  const pink=page.getByRole('button',{name:'Pink highlight'});
  await pink.click();
  assert.equal(await pink.getAttribute('aria-pressed'),'true');
  assert.deepEqual(errors,[]);
  console.log('Passed: responsive Recent Files, file previews, OCR, PDF navigation, editor scrolling, cursors, and highlight colors.');
} finally {
  await browser?.close();
  server.kill();
}
