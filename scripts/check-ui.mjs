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
        if(command==='pdf_reader_sizes') return [[595,842],[595,842]];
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
  assert.deepEqual(errors,[]);
  console.log('Passed: responsive Recent Files, empty and real-file previews, OCR, and PDF navigation.');
} finally {
  await browser?.close();
  server.kill();
}
