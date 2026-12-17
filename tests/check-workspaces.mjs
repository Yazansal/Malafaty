import assert from 'node:assert/strict';

// Exercise the production HTML, route bindings and serialization against the same
// deterministic desktop bridge as check-ui. The executable tests the engines.
export async function checkWorkspaces(page, address, calls) {
  await page.evaluate(() => localStorage.setItem('malafaty:settings', '{}'));
  await page.reload();
  await page.setViewportSize({ width: 1160, height: 724 });
  const route = async (key) => {
    await page.goto(address + '/#' + key);
    await page.locator('main[data-view="' + (key === 'sign-pdf' ? 'edit-pdf' : key) + '"]').waitFor();
  };
  const control = (name) => page.getByRole('button', { name, exact: true });
  const files = (...names) =>
    page.evaluate((names) => {
      window.pickFiles = names.map((name) => 'C:\\Fixtures\\' + name);
    }, names);
  const last = (cmd) => calls.findLast(([name]) => name === cmd)?.[1];
  const expectTask = async (operation, action) => {
    const old = last('run_task');
    await action();
    await page.waitForFunction(() => document.querySelector('[data-component-id=badge-numeric]').hidden);
    const latest = last('run_task');
    assert.notEqual(latest, old, 'No task submitted for ' + operation);
    assert.equal(latest.task.operation, operation);
    return latest.task;
  };
  await route('home');
  assert(await page.locator('#inline-import-card').isHidden());
  assert.equal(await page.locator('.dock a').count(), 6);
  await page.locator('.dock a[href="#tools"]').click();
  const library = page.locator('.library .tiles a');
  await library.first().waitFor();
  assert.equal(await library.count(), 30);
  const paths = await library.evaluateAll((links) => links.map((a) => a.hash.slice(1)));
  assert.equal(new Set(paths).size, 30);
  await page.locator('#library-filter').fill('watermark');
  assert.equal(await page.locator('.library .tiles a:visible').count(), 1);
  await page.locator('#library-filter').press('Enter');
  await page.locator('main[data-view="pdf-watermark"]').waitFor();
  await control('Back').click();
  await page.locator('#library-filter').waitFor();
  await route('home');
  await control('Customize').click();
  await page.locator('.pin-editor input').first().uncheck();
  await page.locator('.pin-editor button').click();
  await page.locator('[data-flow="pdf-to-word"]').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.flow').count(), 5);
  await page.locator('[data-flow="pdf-to-excel"]').click();
  await page.locator('#target-format').waitFor();
  assert.equal(await page.locator('#target-format').inputValue(), 'xlsx');
  await files('Report.pdf');
  await control('Add more files').click();
  await page.locator('#target-format').selectOption('docx');
  await page.locator('[data-quality]').selectOption('word-layout');
  await page.locator('main [data-next]').click();
  await page.locator('[data-input-preview] img').waitFor();
  assert.equal(await page.locator('main [data-position]').textContent(), '2 / 3');
  await control('Browse').click();
  const job = await expectTask('convert', () => control('Convert 1 File').click());
  assert.equal(job.preset, 'word-layout');
  assert.equal(job.folder, 'C:\\Output');
  await route('home');
  await files('One.jpg', 'Two.png');
  await control('Import Folder').click();
  await page.locator('#inline-import-card').waitFor();
  await page.locator('.dock [href="#batch"]').click();
  await control('Run Batch 2 Files').waitFor();
  await control('Import Folder').click();
  await control('Resize 50%').click();
  const batch = await expectTask('batch', () => control('Run Batch 2 Files').click());
  assert.equal(batch.preset, '50%');
  assert.equal(batch.target, 'webp');
  await route('import');
  await files('Notes.md');
  await control('Add Files').click();
  await page.locator('#import-preview pre').waitFor();
  await control('Process Files').click();
  await page.locator('#target-format').waitFor();
  assert.equal(await page.locator('.file-name').textContent(), 'Notes.md');
  await route('markdown');
  await control('Open Markdown').click();
  await page.locator('[data-markdown-preview] h1').waitFor();
  await page.locator('main textarea').fill('# Test\n\n**Body**');
  await control('Export HTML').click();
  await page.waitForTimeout(80);
  assert.match(last('save_text').text, /<strong>Body<\/strong>/);
  await files('Second.pdf', 'First.pdf');
  await route('merge-pdf');
  await control('Add PDF Files').click();
  await control('Sort A–Z').click();
  await page.locator('[data-range]').first().fill('1-2');
  const merge = await expectTask('merge-pdf', () => control('Merge 2 PDFs').click());
  assert.match(merge.files[0], /First\.pdf$/);
  assert.deepEqual(merge.ranges, ['1-2', '']);
  await files('Test.pdf');
  await route('split-pdf');
  await control('Open PDF').click();
  await page.locator('.split-tile').first().waitFor();
  await control('Fixed Pages').click();
  await page.locator('[data-split-fixed] input').fill('2');
  const split = await expectTask('split-pdf', () => control('Split PDF').click());
  assert.deepEqual(split.ranges, ['1-2', '3-3']);
  await control('By Ranges').click();
  await page.locator('[data-page-action=select]').nth(1).click();
  const selected = await expectTask('split-pdf', () => control('Split PDF').click());
  assert.deepEqual(selected.ranges, ['1', '3']);
  await route('compress-pdf');
  await control('Add PDFs').click();
  await page.locator('[data-preset=lossless]').click();
  const compress = await expectTask('compress-pdf', () => control('Compress 1 File').click());
  assert.equal(compress.preset, 'lossless');
  await route('protect-pdf');
  await control('Open PDF').click();
  for (const input of await page.locator('input[type=password]').all()) await input.fill('fixture');
  const protect = await expectTask('protect', () => control('Encrypt & Save PDF').click());
  assert.deepEqual(protect.permissions, [true, false, true, true]);
  assert.equal(protect.encryption, 256);
  await control('Unlock PDF').click();
  await expectTask('unlock', () => control('Unlock & Save PDF').click());
  await route('queue');
  await control('Pause Queue').click();
  await control('Resume Queue').click();
  await page.locator('#history-search').fill('Test');
  assert((await page.locator('#history-body tr').count()) >= 3);
  await control('Clear Completed').click();
  await page.locator('#history-body .route-empty').waitFor();
  await route('recent');
  await page.locator('#recent-search').fill('Test.pdf');
  await page.locator('#recent-grid .forget').first().click();
  await page.locator('#recent-grid .route-empty').waitFor();
  await route('sign-pdf');
  await control('Open PDF').click();
  await page.locator('[data-reader-scroll][data-editor-tool=sign]').waitFor();

  const extras = [
    'crop',
    'bookmarks',
    'contents',
    'numbers',
    'watermark',
    'header-footer',
    'invert',
    'background',
    'text-color',
    'stamps',
    'remove-annotations',
    'form-filler',
    'form-creator',
    'blank-pages',
    'deskew',
    'layers',
  ];
  for (const tool of extras) {
    const key = tool === 'crop' ? 'crop-pdf' : 'pdf-' + tool;
    assert(paths.includes(key));
    await route(key);
    await page.locator('[data-extra-open]').click();
    await page.locator('.pdf-tool-form').waitFor();
    await page.locator('[data-next]').click();
    assert.equal(await page.locator('[data-position]').textContent(), '2 / 3');
    if (tool === 'form-creator') await page.locator('main [name=name]').fill('Name');
    if (tool === 'watermark') await page.locator('main [name=text]').fill('Proof');
    if (tool === 'watermark') {
      await control('Review').click();
      await page.locator('.review-page img').waitFor();
      assert.equal(last('preview_pdf_tool').page, 2);
      assert.equal(last('preview_pdf_tool').options.text, 'Proof');
      await page.locator('.review-dialog button').click();
    }
    await control('Save PDF').click();
    await page.locator('#toast:not([hidden]) button').first().waitFor();
    assert.equal(last('apply_pdf_tool').tool, tool);
  }
  await page.evaluate(() => {
    window.pendingLaunches = [{ files: ['C:\\Fixtures\\Explorer.pdf'], convert: false, target: null }];
    window.launchFromExplorer();
  });
  await page.locator('[data-editor-tabs]').getByText('Explorer.pdf').first().waitFor();
  await page.locator('.dock-handle').hover();
  await page.locator('.dock a[href="#home"]').click();
  const desktopFile = page.locator('.shelf [data-recent]').filter({ hasText: 'Explorer.pdf' });
  await desktopFile.click();
  await page.locator('main[data-view="edit-pdf"] [data-reader-pages] img').first().waitFor();
  console.log(
    'Passed: dock, tools library, pinning, recent files, converter, batch, import, Markdown, merge, split, compression, protection, queue, signing and all 16 advanced PDF forms.',
  );
}
