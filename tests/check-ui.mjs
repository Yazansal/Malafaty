import { checkHome } from './check-home.mjs';
import { checkQuickTools } from './check-quick-tools.mjs';
import { checkReader } from './check-reader.mjs';
import { checkInlineSave } from './check-inline-text.mjs';
import { checkWorkspaces } from './check-workspaces.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

async function checkToolAlignment(page) {
  const initial = page.viewportSize();
  const buttons = page.locator('.library .tiles a');
  await buttons.first().waitFor();
  const settle = () =>
    page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.allSettled(
        document
          .querySelector('.library')
          .getAnimations({ subtree: true })
          .map((a) => a.finished),
      );
    });
  await page.mouse.move(1, 1);
  for (const width of [800, 1021, 1508]) {
    await page.setViewportSize({ width, height: 784 });
    await settle();
    const metrics = await buttons.evaluateAll((links) =>
      links.map((link) => {
        const button = link.getBoundingClientRect(),
          icon = link.querySelector('svg').getBoundingClientRect();
        const label = link.lastElementChild.getBoundingClientRect();
        const inset = (r) => (document.dir === 'rtl' ? button.right - r.right : r.left - button.left);
        const center = (r) => r.top + r.height / 2;
        return {
          name: link.textContent,
          icon: inset(icon),
          label: inset(label),
          offset: center(icon) - center(button),
          overflow: Math.max(
            link.scrollWidth - link.clientWidth,
            link.lastElementChild.scrollWidth - link.lastElementChild.clientWidth,
          ),
        };
      }),
    );
    assert.equal(metrics.length, 30);
    for (const m of metrics) {
      assert(
        Math.abs(m.icon - metrics[0].icon) < 0.5 &&
          Math.abs(m.label - metrics[0].label) < 0.5 &&
          Math.abs(m.offset) < 0.5 &&
          m.overflow <= 1,
        'Misaligned tool at ' + width + 'px: ' + JSON.stringify(m),
      );
    }
  }
  const crop = page.locator('.library a[href="#crop-pdf"]');
  const icon = crop.locator('svg'),
    label = crop.locator('span').last();
  const before = [await icon.boundingBox(), await label.boundingBox()];
  await crop.hover();
  await settle();
  assert.deepEqual([await icon.boundingBox(), await label.boundingBox()], before);
  await page.setViewportSize(initial);
}

const preview = 'data:image/png;base64,' + readFileSync('src-tauri/icons/icon.png').toString('base64');
const address = 'http://127.0.0.1:1497';
const server = spawn(process.execPath, ['scripts/frontend.mjs', '--serve'], {
  env: { ...process.env, MALAFATY_PORT: '1497' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
let browser;
try {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.once('exit', (code) => reject(new Error('Preview server exited with ' + code)));
    server.stdout.on('data', (data) => {
      if (data.toString().includes(address)) resolve();
    });
  });
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on('pageerror', (error) => {
    console.error(error);
    errors.push(error.message);
  });
  const calls = [];
  await page.exposeFunction('recordFixtureCall', (data) => calls.push(data));
  await page.addInitScript(
    ({ png }) => {
      Object.defineProperty(navigator, 'platform', {
        value: location.search === '?linux' ? 'Linux x86_64' : 'Win32',
      });
      const file = 'C:\\Fixtures\\Actual selected document with a long filename.pdf';
      if (location.search !== '?home-test')
        localStorage.setItem(
          'malafaty:recent',
          JSON.stringify([{ name: file.split('\\').pop(), path: file, key: file, date: Date.now() }]),
        );
      window.__TAURI__ = {
        core: {
          invoke: async (command, args) => {
            await window.recordFixtureCall([command, args]);
            if (command === 'choose_input') return window.pickFiles || [file];
            if (command === 'pick_pdf_pages') return 'C:\\Fixtures\\Side reference.pdf';
            if (command === 'take_launches') return window.pendingLaunches?.splice(0) ?? [];
            if (command === 'check_update') return null;
            if (
              [
                'configure_tray',
                'minimize_to_tray',
                'quit_application',
                'show_main_window',
                'set_borderless',
              ].includes(command)
            )
              return null;
            if (command === 'supports_component_install') return true;
            if (command === 'detect_engines') return ['Tesseract OCR'];
            if (command === 'ocr_languages') return ['eng', 'ara', 'fra'];
            if (command === 'install_component') return null;
            if (command === 'pdf_reader_sizes' && args.path.endsWith('Unreadable.pdf'))
              throw new Error('Cannot read this PDF.');
            if (command === 'pdf_reader_sizes')
              return [
                [595, 842],
                [595, 842],
                [595, 842],
              ];
            if (command === 'pdf_reader_text_boxes') {
              if (window.pauseText)
                await new Promise((resolve) => {
                  window.finishText = resolve;
                });
              if (args.path.endsWith('Second.pdf') && !args.ocr) return [];
              return [
                [
                  0,
                  [
                    [0.12, 0.15],
                    [0.3, 0.15],
                    [0.12, 0.2],
                    [0.3, 0.2],
                  ],
                  args.ocr ? 'Scanned' : 'Example',
                ],
                [
                  0,
                  [
                    [0.31, 0.15],
                    [0.4, 0.15],
                    [0.31, 0.2],
                    [0.4, 0.2],
                  ],
                  ' text',
                ],
              ];
            }
            if (command === 'find_pdf_text') return [1];
            if (command === 'save_pdf_edits') return args.output;
            if (command === 'pdf_reader_preview' || command === 'pdf_page_image') return png;
            if (command === 'pdf_tool_info')
              return {
                pages: 3,
                bookmarks: [{ title: 'Intro', page: 1, depth: 0 }],
                fields: [{ name: 'First name', value: '', type: '/Tx', flags: 0, choices: [] }],
                layers: [{ id: 8, name: 'Text', visible: true }],
              };
            if (command === 'pdf_pages') return 3;
            if (command === 'choose_folder') return 'C:\\Output';
            if (command === 'preview_data') return png;
            if (command === 'read_text') return '# Preview';
            if (command === 'save_text' || command === 'open_result') return null;
            if (command === 'choose_save') return 'C:\\Fixtures\\result.pdf';
            if (command === 'preview_pdf_tool') return [args.page, 3, png];
            if (command === 'apply_pdf_tool') return args.output;
            if (command === 'run_task') return { outputs: [], text: 'Real fixture OCR result' };
            throw new Error('Unexpected desktop command: ' + command);
          },
        },
        event: {
          listen: async (name, callback) => {
            if (name === 'malafaty://launch') window.launchFromExplorer = callback;
            if (name === 'malafaty://quit-requested') window.quitFromTray = callback;
            return () => {};
          },
        },
        window: {
          getCurrentWindow: () => ({
            onCloseRequested: async (callback) => {
              window.requestNativeClose = callback;
              return () => {};
            },
            onDragDropEvent: async () => () => {},
            minimize: () => window.recordFixtureCall(['window.minimize']),
            toggleMaximize: async () => {},
            close: () => window.recordFixtureCall(['window.close']),
          }),
        },
      };
    },
    { png: preview },
  );

  await page.goto(address + '/#home');
  const welcome = page.locator('dialog.welcome-dialog');
  await welcome.waitFor();
  await welcome.getByRole('heading', { name: 'Welcome to Malafaty', exact: true }).waitFor();
  assert.equal(await welcome.getByRole('tab').count(), 4);
  await welcome.getByRole('tab', { name: 'Shortcuts' }).click();
  await welcome.getByRole('button', { name: 'Finish', exact: true }).click();
  await welcome.waitFor({ state: 'hidden' });
  await page.getByRole('main', { name: 'Home' }).waitFor();
  assert(calls.some(([cmd, args]) => cmd === 'configure_tray' && !args.arabic));
  await page.locator('[data-window="close"]').click();
  await page.locator('[data-window="minimize"]').click();
  assert(calls.some(([cmd]) => cmd === 'window.close'));
  assert(calls.some(([cmd]) => cmd === 'window.minimize'));
  assert(!calls.some(([cmd]) => cmd === 'quit_application'));
  await page.evaluate(() => window.quitFromTray());
  await page.waitForFunction(() => document.querySelector('[data-window="close"]') !== null);
  assert(calls.some(([cmd]) => cmd === 'quit_application'));
  await page.goto(address + '/?linux#edit-pdf');
  const closeButton = page.locator('[data-window="close"]');
  await page.locator('.editor-heading [data-open-pdf]').waitFor();
  assert.equal(await closeButton.getAttribute('title'), 'Quit Malafaty');
  const quits = () => calls.filter(([cmd]) => cmd === 'quit_application').length;
  const initialQuits = quits();
  await closeButton.click();
  assert.equal(quits(), initialQuits + 1);
  await page.locator('.editor-heading [data-open-pdf]').click();
  await page.locator('[data-reader-preview] img').first().waitFor();
  await checkQuickTools(page, calls);
  await page.locator('[data-toggle-pages]').click();
  await page.getByRole('button', { name: 'Rotate page right' }).click();
  await page.locator('[data-toggle-pages]').click();
  await closeButton.click();
  const quitDialog = page.locator('dialog[data-quit]');
  await quitDialog.getByText('Discard unsaved PDF changes and quit?').waitFor();
  await quitDialog.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(quits(), initialQuits + 1);
  const prevented = await page.evaluate(() => {
    const request = new Event('close', { cancelable: true });
    window.requestNativeClose(request);
    return request.defaultPrevented;
  });
  assert(prevented);
  await quitDialog.getByRole('button', { name: 'Quit Malafaty' }).click();
  assert.equal(quits(), initialQuits + 2);
  await page.goto(address + '/#home');
  await page.getByRole('main', { name: 'Home' }).waitFor();
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await palette.waitFor();
  assert(await palette.evaluate((el) => el.matches(':modal') && getComputedStyle(el).position === 'fixed'));
  const glyph = (locator) => locator.locator('svg path').getAttribute('d');
  const routeIcon = (key) => glyph(palette.locator('[data-command="' + key + '"]'));
  const queueIcon = await routeIcon('queue');
  const batchIcon = await routeIcon('batch');
  const signIcon = await routeIcon('sign-pdf');
  assert.equal(await glyph(page.locator('[data-title-queue]')), queueIcon);
  assert.equal(await glyph(page.locator('.dock a[href="#batch"]')), batchIcon);
  assert.equal(new Set([queueIcon, batchIcon, await routeIcon('pdf-layers')]).size, 3);
  await page.keyboard.press('Escape');
  await palette.waitFor({ state: 'hidden' });
  const dockIsVisible = () =>
    page
      .locator('.dock')
      .evaluate(
        (dock) =>
          dock.getBoundingClientRect().top >=
            document.querySelector('#workspace').getBoundingClientRect().bottom - 1 &&
          dock.getBoundingClientRect().bottom <= innerHeight &&
          dock.scrollWidth <= dock.clientWidth + 1,
      );
  assert(await dockIsVisible());
  assert.equal(await page.locator('#right-sidebar,[data-rail]').count(), 0);
  await page.locator('.dock [href="#tools"]').click();
  await checkToolAlignment(page);
  const protectionIcon = await glyph(page.locator('.library [href="#protect-pdf"]'));
  const pdfIcons = page.locator('.library [data-groups] > section:nth-child(-n+4) a svg');
  assert.equal(await pdfIcons.count(), 24);
  const toolPaths = await pdfIcons.evaluateAll((nodes) =>
    nodes.map((svg) => svg.querySelector('path')?.getAttribute('d')),
  );
  assert(
    toolPaths.every(Boolean) && new Set(toolPaths).size === 24,
    'Every PDF shortcut needs a distinct icon',
  );
  assert.equal(
    await glyph(page.locator('.library [data-groups] > section:nth-child(-n+4) a[href="#sign-pdf"]')),
    signIcon,
  );
  assert.equal(
    await page.locator('.library [data-groups] > section:nth-child(-n+4) a[href="#pdf-viewer"]').count(),
    0,
  );
  await page.goto(address + '/#recent');
  await page.getByRole('button', { name: 'List view' }).click();
  const table = page.locator('.recent-table');
  const pdfIcon = page.locator('.recent-table [data-recent] svg');
  await pdfIcon.waitFor();
  assert.equal(await pdfIcon.getAttribute('stroke'), 'currentColor');
  assert.equal(await pdfIcon.getAttribute('fill'), 'none');
  const pdfPath = await pdfIcon.locator('path').getAttribute('d');
  assert(pdfPath);
  const pdfArt = 'svg path[d="' + pdfPath + '"]';
  assert.equal(await table.locator('[data-recent]').first().locator(pdfArt).count(), 1);
  const noOverlap = await table.evaluate((el) => {
    const row = Array.from(el.querySelectorAll('tbody tr:first-child > td')).filter(
      (cell) => getComputedStyle(cell).display !== 'none',
    );
    return (
      row.length >= 3 &&
      row.every(
        (cell, index) =>
          index === 0 ||
          row[index - 1].getBoundingClientRect().right <= cell.getBoundingClientRect().left + 0.5,
      ) &&
      el.getBoundingClientRect().right <= el.closest('main').getBoundingClientRect().right
    );
  });
  assert(noOverlap, 'Recent Files must fit without overlapping at 800 pixels');
  await page.goto(address + '/#home');
  await page.evaluate(() => {
    window.pickFiles = ['C:\\Fixtures\\Notes.md'];
  });
  await page.getByRole('button', { name: 'Browse Files', exact: true }).click();
  const imported = page.locator('#inline-import-icon');
  await imported.waitFor();
  assert.notEqual(await glyph(imported), pdfPath, 'Markdown imports must not display a PDF badge');
  await page.getByRole('button', { name: 'Dismiss import' }).click();
  await page.evaluate(() => {
    window.pickFiles = undefined;
  });

  await page.goto(address + '/#protect-pdf');
  const encryptIcon = await glyph(page.getByRole('button', { name: 'Encrypt & Save PDF' }));
  await page.getByRole('button', { name: 'Unlock PDF', exact: true }).click();
  const unlockIcon = await glyph(page.getByRole('button', { name: 'Unlock & Save PDF' }));
  assert.equal(new Set([encryptIcon, unlockIcon, protectionIcon]).size, 3);
  await page.getByRole('button', { name: 'Protect PDF', exact: true }).click();
  assert.equal(await glyph(page.getByRole('button', { name: 'Encrypt & Save PDF' })), encryptIcon);

  await page.goto(address + '/#ocr-pdf');
  await page.getByRole('main', { name: 'OCR & Text Extraction' }).waitFor();
  assert(!(await page.locator('main').innerText()).includes('Local Invoice'));
  assert.equal(await page.locator('[data-ocr-preview]').isVisible(), false);
  assert.equal(await page.locator('#ocr-output').inputValue(), '');
  await page.getByRole('button', { name: 'Open scan' }).click();
  await page.locator('[data-ocr-preview] img').waitFor();
  await page.getByRole('button', { name: 'Run OCR' }).click();
  await page.waitForFunction(() => document.querySelector('#ocr-output').value === 'Real fixture OCR result');

  await page.goto(address + '/#convert');
  await page.getByRole('main', { name: 'File Converter' }).waitFor();
  assert(!(await page.locator('main').innerText()).includes('Q4 Financial Summary'));
  assert.equal(await page.locator('[data-input-preview]').isVisible(), false);
  await page.getByRole('button', { name: 'Add more files' }).click();
  await page.locator('[data-input-preview] img').waitFor();
  const outputs = () =>
    page.locator('#target-format option').evaluateAll((options) => options.map((o) => o.value).sort());
  assert.deepEqual(await outputs(), ['docx', 'jpg', 'png', 'txt', 'xlsx']);
  assert.equal(await page.locator('.file-line').locator(pdfArt).count(), 1);
  await page.locator('main [data-remove]').click();
  await page.evaluate(() => {
    window.pickFiles = ['C:\\Fixtures\\Notes.docx'];
  });
  await page.getByRole('button', { name: 'Add more files' }).click();
  await page.locator('main [data-remove]').waitFor();
  assert.deepEqual(await outputs(), ['html', 'md', 'txt']);
  assert.equal(await page.locator('.file-line').locator(pdfArt).count(), 0);
  await page.evaluate(() => {
    window.pickFiles = undefined;
  });

  await page.goto(address + '/#pdf-viewer');
  await page.getByRole('main', { name: 'Edit PDF' }).waitFor();
  await page.evaluate(() => {
    window.pickFiles = ['C:\\Fixtures\\First.pdf', 'C:\\Fixtures\\Second.pdf'];
  });
  await page.getByRole('button', { name: 'Open PDF' }).click();
  await page.locator('[data-reader-preview] img[alt="Page 1"]').waitFor();
  assert.equal(await page.locator('[data-toggle-pages]').getAttribute('aria-expanded'), 'false');
  await page.locator('[data-toggle-pages]').click();
  const editorTabs = page.locator('[data-editor-tabs] [role=tab]');
  assert.equal(await editorTabs.count(), 2);
  assert.equal(await editorTabs.locator(pdfArt).count(), 2);
  const firstTool = page.locator('[data-editor-mode]').first();
  assert.notEqual(await glyph(page.locator('[data-editor-mode="draw"]')), signIcon);
  assert.equal(await firstTool.getAttribute('data-editor-mode'), 'select');
  assert.equal(await firstTool.getAttribute('aria-pressed'), 'true');
  const toolIcons = await page
    .locator('.editor-toolbar button')
    .evaluateAll((buttons) =>
      buttons.map((button) => button.querySelector('svg[aria-hidden="true"]')?.innerHTML),
    );
  assert(toolIcons.every(Boolean), 'Each PDF tool needs an icon');
  assert.equal(
    new Set(toolIcons).size,
    toolIcons.length,
    'PDF tools must have distinct icons in compact mode',
  );
  const firstWord = page.locator('[data-page="0"] .pdf-text span').first();
  await firstWord.waitFor();
  assert.equal((await firstWord.textContent()).trim(), 'Example');
  const startWord = await firstWord.boundingBox();
  const endWord = await page.locator('[data-page="0"] .pdf-text span').last().boundingBox();
  const lineY = startWord.y + startWord.height / 2;
  await page.mouse.move(startWord.x + 1, lineY);
  await page.mouse.down();
  await page.mouse.move(endWord.x + endWord.width + 16, lineY, { steps: 6 });
  await page.mouse.up();
  assert.equal(await page.evaluate(() => getSelection().toString().trim()), 'Example text');
  await page.keyboard.press('Escape');
  await firstWord.dblclick();
  assert.match(await page.evaluate(() => getSelection().toString()), /Example/);
  await page.getByRole('button', { name: 'Highlight', exact: true }).click();
  assert.match(await page.locator('[data-editor-position]').innerText(), /1 annotations?/);
  await page.getByRole('button', { name: 'Extract selected page' }).click();
  await page.waitForFunction(() => !document.querySelector('.editor-save').disabled);
  assert(
    calls.some(
      ([cmd, args]) =>
        cmd === 'save_pdf_edits' && args.edits.length === 1 && args.edits[0].vectors[0].style === 'highlight',
    ),
  );
  await page.getByRole('button', { name: 'Dismiss notification' }).click();
  assert.equal(await page.locator('[data-dirty]').count(), 1);
  await page.keyboard.press('Control+z');
  assert.equal(await page.locator('[data-dirty]').count(), 0);
  await page.keyboard.press('Escape');
  const thumbs = page.locator('[data-reader-pages]');
  await thumbs.locator('img').first().waitFor();
  const divider = page.getByRole('separator', { name: 'Resize page thumbnails' });
  const oldWidth = (await thumbs.boundingBox()).width;
  await divider.press('ArrowLeft');
  assert((await thumbs.boundingBox()).width < oldWidth);
  const gripBox = await divider.boundingBox();
  const gripX = gripBox.x + gripBox.width / 2,
    gripY = gripBox.y + gripBox.height / 2;
  await page.mouse.move(gripX, gripY);
  await page.mouse.down();
  await page.mouse.move(gripX - 18, gripY, { steps: 3 });
  await page.mouse.up();
  const resized = (await thumbs.boundingBox()).width;
  assert(resized < oldWidth - 20);
  const toggle = page.locator('[data-toggle-pages]');
  await toggle.click();
  assert(!(await thumbs.isVisible()));
  await toggle.click();
  assert(await thumbs.isVisible());
  await page.getByRole('button', { name: 'Next page' }).click();
  await page.locator('[data-reader-preview] img[alt="Page 2"]').waitFor();
  assert(calls.some(([name, args]) => name === 'pdf_reader_preview' && args.page === 2));

  await page.getByRole('button', { name: 'Rotate page right' }).click();
  await editorTabs.nth(1).click();
  assert.equal(await page.locator('[data-page-input]').inputValue(), '1');
  assert(await page.locator('[data-history=undo]').isDisabled());
  await page.locator('[data-page="0"] .pdf-text span').filter({ hasText: 'Scanned' }).waitFor();
  await editorTabs.first().click();
  assert.equal(await page.locator('[data-page-input]').inputValue(), '2');
  assert(await page.locator('[data-history=undo]').isEnabled());
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+f');
  await page.keyboard.type('Example');
  await page.keyboard.press('Enter');
  await page.locator('[data-page="0"] [data-match]').first().waitFor();
  await thumbs.locator('[data-reader-index="2"]').click();
  await page.evaluate(() => {
    window.pickFiles = undefined;
  });
  await page.locator('[data-reader-preview] canvas').first().waitFor();
  const viewport = page.getByLabel('Scrollable PDF editor');
  assert(await viewport.evaluate((el) => el.scrollHeight > el.clientHeight));
  await viewport.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await page.waitForFunction(() =>
    document.querySelector('#editor-status').textContent.includes('Page 3 of 3'),
  );
  const cursors = new Set();
  const sheet = page.locator('[data-page="2"] canvas');
  const cursorOf = async (target) =>
    target.evaluate(async (el) => {
      const cursor = getComputedStyle(el).cursor;
      const match = /^url\("(data:image\/svg\+xml,[^"]+)"\) (\d+) (\d+),/.exec(cursor);
      if (!match) throw new Error('Missing editor cursor: ' + cursor.slice(0, 80));
      const image = new Image();
      image.src = match[1];
      await image.decode();
      if (
        image.naturalWidth !== 24 ||
        image.naturalHeight !== 24 ||
        Number(match[2]) >= 24 ||
        Number(match[3]) >= 24
      )
        throw new Error('Invalid cursor size or hotspot');
      return decodeURIComponent(match[1]);
    });
  for (const button of await page.locator('[data-editor-mode]:not([data-editor-mode=sign])').all()) {
    const tool = await button.getAttribute('data-editor-mode');
    if (tool === 'image')
      await page.evaluate(() => {
        window.pickFiles = ['C:\\Fixtures\\photo.png'];
      });
    await button.click();
    await page.waitForFunction(
      (tool) => document.querySelector('[data-reader-scroll]').dataset.editorTool === tool,
      tool,
    );
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    cursors.add(await cursorOf(sheet));
  }
  await page.evaluate(() => {
    window.pickFiles = undefined;
  });
  await page.getByRole('button', { name: 'Sign', exact: true }).click();
  const signature = page.getByRole('dialog').filter({ hasText: 'Create a signature' });
  cursors.add(await cursorOf(signature.locator('canvas')));
  await signature.getByLabel('Signature method').selectOption('type');
  await signature.getByLabel('Name', { exact: true }).fill('Sample Signature');
  await signature.getByRole('button', { name: 'Place Signature' }).click();
  await page.waitForFunction(
    () => document.querySelector('[data-reader-scroll]').dataset.editorTool === 'sign',
  );
  cursors.add(await cursorOf(sheet));
  assert.equal(cursors.size, 16, 'Each editor mode and the signature pad need distinct cursors');
  await page.getByRole('button', { name: 'Highlight', exact: true }).click();
  assert((await cursorOf(sheet)).includes('#f5ce42'));
  const pink = page.getByRole('button', { name: 'Pink highlight' });
  await page.locator('[data-ink-toggle]').click();
  await pink.click();
  assert.equal(await pink.getAttribute('aria-pressed'), 'true');
  assert((await cursorOf(sheet)).includes('#f47dc1'));
  await page.locator('[data-editor-mode=draw]').click();
  await page.getByRole('slider', { name: 'Thickness' }).waitFor();
  await page.locator('[data-color="#5eb8fa"]').click();
  assert((await cursorOf(sheet)).includes('#5eb8fa'));
  await page.locator('[data-editor-mode=highlight]').click();
  assert((await cursorOf(sheet)).includes('#f47dc1'));
  const rect = page.getByRole('button', { name: 'Rectangle', exact: true });
  await rect.click();
  assert((await cursorOf(sheet)).includes('#5eb8fa'));
  const surface = await page.locator('[data-page="2"] canvas').boundingBox();
  assert(surface);
  await page.mouse.move(
    surface.x + 30,
    Math.max(surface.y, await viewport.evaluate((el) => el.getBoundingClientRect().top)) + 20,
  );
  await page.mouse.down();
  await page.mouse.move(
    surface.x + 80,
    Math.max(surface.y, await viewport.evaluate((el) => el.getBoundingClientRect().top)) + 60,
    { steps: 4 },
  );
  await page.mouse.up();
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const redo = page.getByRole('button', { name: 'Redo', exact: true });
  await undo.waitFor();
  await page.waitForFunction(() => !document.querySelector('button[title="Undo (Ctrl+Z)"]').disabled);
  const pageShape = () => page.locator('[data-page="2"]').evaluate((el) => el.style.aspectRatio);
  const shape = await pageShape();
  const countMarks = (n) =>
    page.waitForFunction(
      (n) => document.querySelector('#editor-status').textContent.includes(n + ' annotation'),
      n,
    );
  await countMarks(1);
  await page.keyboard.press('Control+z');
  await countMarks(0);
  assert(await redo.isEnabled());
  assert.equal(await pageShape(), shape);
  await page.keyboard.press('Control+Shift+z');
  await countMarks(1);
  // A German-layout Z is reported on the physical KeyY.
  await rect.dispatchEvent('keydown', { ctrlKey: true, key: 'z', code: 'KeyY' });
  await countMarks(0);
  assert.equal(await pageShape(), shape);
  await page.keyboard.press('Control+y');
  await countMarks(1);
  assert(await undo.isEnabled());

  await page.getByRole('button', { name: 'Rotate page right' }).click();
  await page.waitForFunction(
    (before) => document.querySelector('[data-page="2"]').style.aspectRatio !== before,
    shape,
  );
  const rotated = await pageShape();
  // While the pointer is still down the gesture, not the previous rotation, owns Undo.
  await page.getByRole('button', { name: 'Draw', exact: true }).click();
  const drawing = page.locator('[data-page="2"] canvas');
  await drawing.scrollIntoViewIfNeeded();
  const drawBounds = await drawing.boundingBox(),
    clip = await viewport.boundingBox();
  const top = Math.max(drawBounds.y, clip.y) + 30;
  await page.mouse.move(drawBounds.x + 32, top);
  await page.mouse.down();
  await page.mouse.move(drawBounds.x + 92, top + 10);
  await page.keyboard.press('Control+z');
  await page.mouse.up();
  await countMarks(1);
  assert.equal(await pageShape(), rotated);
  assert(await redo.isDisabled());

  // Native text was already prefetched on open. Delay a fresh OCR pass instead.
  await page.evaluate(() => {
    window.pauseText = true;
  });
  await page.locator('[data-editor-ocr]').click();
  await page.waitForFunction(() => window.finishText !== undefined);
  await page.getByRole('button', { name: 'Highlight', exact: true }).click();
  const rotatedPage = page.locator('[data-page="2"] canvas');
  await rotatedPage.scrollIntoViewIfNeeded();
  const bounds = await rotatedPage.boundingBox();
  const scrollBox = await viewport.boundingBox();
  const y = Math.max(bounds.y, scrollBox.y) + 20;
  await page.mouse.move(bounds.x + 24, y);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 68, y);
  await page.mouse.up();
  await page.waitForFunction(() => window.finishText !== undefined);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  assert(await undo.isDisabled());
  assert(await page.getByRole('button', { name: 'Rotate page right' }).isDisabled());
  await page.evaluate(() => window.finishText());
  await page.waitForFunction(() => !document.querySelector('button[title="Redo (Ctrl+Y)"]').disabled);
  await countMarks(1);
  assert.equal(await pageShape(), rotated);
  await page.keyboard.press('Control+y');
  await countMarks(2);
  await undo.click();
  await countMarks(1);
  assert.equal(await pageShape(), rotated);
  await redo.click();
  await countMarks(2);
  assert.equal(await pageShape(), rotated);

  await page.evaluate(() => {
    window.pauseText = false;
  });
  // Two different pens on the rotated page, one straightened by Detect shapes.
  await page.locator('[data-editor-mode=draw]').click();
  const thickness = page.getByRole('slider', { name: 'Thickness' });
  const hex = page.getByLabel('Hex color');
  await thickness.press('End');
  assert.equal(await page.locator('[data-pen-value]').innerText(), '32');
  await hex.fill('087C59');
  assert.equal(await page.locator('#pen-color').inputValue(), '#087c59');
  assert((await cursorOf(drawing)).includes('#087c59'));
  const stroke = async (offset, steps) => {
    await page.mouse.move(bounds.x + 36, y + offset);
    await page.mouse.down();
    await page.mouse.move(bounds.x + 140, y + offset, { steps });
    await page.mouse.up();
    assert(await thickness.isHidden());
  };
  await stroke(65, 10);
  await countMarks(3);
  await page.locator('[data-ink-toggle]').click();
  await thickness.press('Home');
  await page.locator('#pen-color').fill('#912756');
  assert.equal(await hex.inputValue(), '#912756');
  await stroke(100, 3);
  await countMarks(4);
  await undo.click();
  await countMarks(3);
  await redo.click();
  await countMarks(4);
  const thickPixels = await drawing.evaluate((canvas) => {
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4)
      if (pixels[i] === 8 && pixels[i + 1] === 124 && pixels[i + 2] === 89 && pixels[i + 3] === 255) count++;
    return count;
  });
  assert(thickPixels > 100, 'The first pen stroke must retain its color and thickness');
  await page.keyboard.press('Control+w');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal(await editorTabs.count(), 2);
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => !document.querySelector('[data-dirty]'));
  const savedPage = calls.findLast(([cmd]) => cmd === 'save_pdf_edits')[1].edits[2];
  assert.deepEqual(
    savedPage.vectors.slice(-2).map(({ tool, color, width }) => [tool, color, width]),
    [
      ['line', '#087c59', 32 / 1400],
      ['draw', '#912756', 1 / 1400],
    ],
  );
  assert(
    calls.some(
      ([cmd, args]) => cmd === 'save_pdf_edits' && args.edits.length === 3 && args.edits[2].rotation === 90,
    ),
  );
  await page.keyboard.press('Control+w');
  await page.waitForFunction(() => document.querySelectorAll('[data-editor-tabs] [role=tab]').length === 1);
  await page.keyboard.press('Control+w');
  await page.locator('.editor-empty').waitFor();
  assert.equal(await editorTabs.count(), 0);
  await page.goto(address + '/#home');
  await page.locator('[data-recent]').first().click();
  await page.locator('[data-editor-tabs] [role=tab]').waitFor();
  assert.equal(await page.evaluate(() => location.hash), '#edit-pdf');
  await page.keyboard.press('Control+w');
  await page.locator('.editor-empty').waitFor();
  await page.goto(address + '/#crop-pdf');
  await page.getByRole('button', { name: 'Open PDF' }).click();
  await page.getByRole('spinbutton', { name: 'Left', exact: true }).fill('14');
  await page.getByRole('button', { name: 'Save PDF', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('result.pdf'));
  assert(
    calls.some(
      ([name, args]) => name === 'apply_pdf_tool' && args.tool === 'crop' && args.options.left === '14',
    ),
  );

  await page.goto(address + '/#organize-pages');
  await page.getByRole('button', { name: 'Open PDF' }).click();
  const grips = page.locator('[data-page-grid] [data-page-grip]');
  await grips.nth(2).waitFor();
  await grips.nth(0).dragTo(grips.nth(2));
  const order = () => page.locator('.page-tile-actions > span').allTextContents();
  assert.deepEqual(await order(), ['Page 2', 'Page 3', 'Page 1']);
  await undo.click();
  assert.deepEqual(await order(), ['Page 1', 'Page 2', 'Page 3']);
  await redo.click();
  await page.getByRole('button', { name: 'Save PDF', exact: true }).click();
  assert(
    calls.some(
      ([name, args]) =>
        name === 'run_task' &&
        args.task.operation === 'organize-pages' &&
        args.task.pages.join(',') === '2,3,1',
    ),
  );

  await page.goto(address + '/#settings');
  await page.locator('#tab-appearance').focus();
  await page.keyboard.press('ArrowRight');
  assert(await page.locator('#prefs-output').isVisible());
  await page.locator('[data-browse-folder]').click();
  await page.waitForFunction(() => document.querySelector('[data-output-folder]').value === 'C:\\Output');
  const naming = page.locator('[data-naming]');
  const initialTemplate = await naming.inputValue();
  await naming.fill('Test_{filename}');
  assert.equal(await page.locator('[data-name-example]').innerText(), 'Test_Lecture.pdf');
  await naming.fill(initialTemplate);
  await page.locator('[data-reveal-folder]').check();
  await page.locator('[data-reveal-folder]').uncheck();
  await page.locator('#tab-system').click();
  await page.locator('[data-reset-settings]').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await page.locator('[data-minimize-tray]').check();
  await page.locator('[data-window="minimize"]').click();
  assert(calls.some(([cmd]) => cmd === 'minimize_to_tray'));
  await page.locator('#tab-engines').click();
  await page.locator('[data-show-languages]').click();
  await page.getByRole('dialog').getByText('English · Arabic · French').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('[data-install="magick"]').click();
  const tools = page.getByRole('dialog').filter({ hasText: 'Conversion tools' });
  await tools.getByRole('button', { name: 'Download and install ImageMagick' }).waitFor();
  assert.equal(await tools.getByRole('button', { name: /Download and install/ }).count(), 1);
  await tools.getByRole('button', { name: 'Done' }).click();
  await page.locator('[data-check-engines]').click();
  await tools.waitFor();
  assert.equal(await tools.getByRole('button', { name: /Download and install/ }).count(), 2);
  await tools.getByRole('button', { name: 'Download and install Pandoc' }).click();
  await tools.getByText('Pandoc is ready.').waitFor();
  assert.deepEqual(
    calls.filter(([cmd]) => cmd === 'install_component'),
    [['install_component', { component: 'pandoc' }]],
  );
  await tools.getByRole('button', { name: 'Done' }).click();
  assert(await page.locator('[data-install="pandoc"]').isHidden());
  await page.locator('#tab-appearance').click();
  const appearance = page.locator('.appearance-settings');
  await appearance.locator('[data-backdrop]').selectOption('opaque');
  assert.equal(await page.locator('html').getAttribute('data-material'), 'opaque');
  await appearance.locator('[data-backdrop]').selectOption('mica');
  assert.equal(await appearance.locator('.theme-sample > svg').count(), 6);
  assert(await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth));
  const paletteColors = async () =>
    page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return ['--dark-primary', '--dark-background'].map((name) => style.getPropertyValue(name).trim());
    });
  const titleBar = async () =>
    page.locator('#app-shell > header').evaluate((header) => {
      const positions = ['minimize', 'maximize', 'close'].map(
        (id) => header.querySelector('[data-window="' + id + '"]').getBoundingClientRect().left,
      );
      return { positions, overflow: header.scrollWidth > header.clientWidth };
    });
  const englishBar = await titleBar();
  const [minimize, maximize, close] = englishBar.positions;
  assert(minimize < maximize && maximize < close && close > page.viewportSize().width - 60);
  assert(!englishBar.overflow);
  const picker = appearance.locator('input[name="color-theme"]');
  const mode = (value) => appearance.locator('[data-theme-mode][value="' + value + '"]');
  const borderless = appearance.locator('[data-borderless-switch]');
  assert(readFileSync('dist/art/app-icon.png').equals(readFileSync('src-tauri/icons/icon.png')));
  const mask = await page.locator('.brand-icon').evaluate((el) => getComputedStyle(el).maskImage);
  assert(mask.includes('/art/app-icon.png'));
  for (const value of ['dark', 'light']) {
    await mode(value).check();
    const suffix = value === 'light' ? 'day' : 'night';
    assert.equal(await appearance.locator('.theme-sample[data-scene$="-' + suffix + '"]').count(), 6);
    const colors = [];
    for (const option of await appearance.locator('.theme-options label').all()) {
      await option.click();
      colors.push(await paletteColors());
      await page.waitForFunction(() => {
        const root = document.documentElement;
        const key = root.dataset.theme === 'dark' ? '--accent-highlight' : '--dark-primary';
        const rgb = getComputedStyle(root).getPropertyValue(key).trim().split(/\s+/).join(', ');
        return getComputedStyle(document.querySelector('.brand-icon')).backgroundColor === 'rgb(' + rgb + ')';
      });
    }
    assert.equal(colors.length, 6);
    for (const i of [0, 1]) assert.equal(new Set(colors.map((c) => c[i])).size, colors.length);
  }
  await appearance.getByRole('radio', { name: 'Ocean', exact: true }).check();
  await mode('system').check();
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    await page.waitForFunction((theme) => document.documentElement.dataset.theme === theme, colorScheme);
    assert.equal(await page.locator('html').getAttribute('data-palette'), 'ocean');
  }
  await page.locator('.pref-heading a[href="#about"]').click();
  await page.locator('.panorama[data-scene="ocean-night"] > svg').waitFor();
  assert(
    (await page.locator('.build-version').innerText()).includes(
      JSON.parse(readFileSync('package.json', 'utf8')).version,
    ),
  );
  await page.locator('[data-welcome-tour]').click();
  await welcome.locator('[data-tour-skip]').click();
  const previousChecks = calls.filter(([cmd]) => cmd === 'check_update').length;
  await page.locator('[data-check-updates]').click();
  await page.getByText('No newer release found.', { exact: true }).waitFor();
  assert.equal(calls.filter(([cmd]) => cmd === 'check_update').length, previousChecks + 1);
  await page.locator('[data-formats]').click();
  await page.locator('[data-available-languages]').filter({ hasText: 'English · Arabic · French' }).waitFor();
  assert.match(await page.locator('[data-documents]').innerText(), /\bPDF\b/);
  assert.match(await page.locator('[data-images]').innerText(), /\bPNG\b/);
  await page.keyboard.press('Escape');
  await page.goto(address + '/#settings');
  await borderless.check();
  assert.equal(await appearance.evaluate((el) => getComputedStyle(el).borderRadius), '0px');
  assert.equal(await page.locator('[data-reveal-folder]').isChecked(), false);
  await page.getByLabel('App language').selectOption('ar');
  assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
  // Exercise both bundled files. A computed font stack alone also passes on fallback.
  assert.equal(
    await page.evaluate(async () => (await document.fonts.load('600 14px Alexandria', 'ملفاتي PDF')).length),
    2,
  );
  assert.deepEqual(await titleBar(), englishBar);
  assert.equal(await appearance.getByRole('switch', { name: 'واجهة بلا حدود' }).isChecked(), true);
  assert(await dockIsVisible());
  assert.equal(await page.locator('.dock').evaluate((el) => getComputedStyle(el).direction), 'rtl');
  assert.match(
    await page.locator('main h1').evaluate((el) => getComputedStyle(el).fontFamily),
    /^Alexandria\b/i,
  );
  await page.goto(address + '/#edit-pdf');
  await page.locator('.editor-heading [data-open-pdf]').click();
  await page.locator('[data-reader-pages] img').first().waitFor();
  await page.locator('.dock').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('[data-reading-view]').getAttribute('aria-label'), 'وضع القراءة');
  await page.locator('[data-reading-view]').click();
  assert(await page.locator('.rail-handle').isVisible());
  await page.keyboard.press('Escape');
  assert(await page.locator('.rail-content').isVisible());
  assert.equal((await thumbs.boundingBox()).width, resized);
  assert((await thumbs.boundingBox()).x < (await page.locator('[data-reader-scroll]').boundingBox()).x);
  assert.equal(await firstTool.getAttribute('aria-label'), 'تحديد');
  await page.goto(address + '/#tools');
  await checkToolAlignment(page);
  console.log('Passed alignment for 30 tools and the Crop hover check in English and Arabic.');
  await page.goto(address + '/#about');
  await page.getByRole('button', { name: 'تراخيص المصادر المفتوحة' }).click();
  await page.locator('#credits-panel summary').first().click();
  assert.match(
    await page.locator('#credits-panel pre').first().innerText(),
    /The Alexandria Project Authors/,
  );
  await page.locator('#credits-panel summary').last().click();
  assert.match(await page.locator('#credits-panel pre').last().innerText(), /MIT License/);
  await page.keyboard.press('Escape');
  console.log('Passed settings tabs, theme artwork, engine controls, About actions and both licenses.');
  await page.goto(address + '/#home');
  await page
    .locator('main .conversion-name')
    .filter({ hasText: /^من PDF إلى Word$/ })
    .first()
    .waitFor();
  await page.locator('main').getByText('من الصور إلى PDF', { exact: true }).waitFor();
  assert(
    await page
      .locator('#quick-import-zone h1')
      .evaluate((el) => el.clientHeight <= parseFloat(getComputedStyle(el).lineHeight) + 1),
  );
  await page.keyboard.press('Control+k');
  await page.getByRole('textbox', { name: 'البحث عن الأدوات والملفات الأخيرة' }).fill('تنظيم الصفحات');
  await page.keyboard.press('Enter');
  await page.getByRole('main', { name: 'تنظيم الصفحات' }).waitFor();
  await page.reload();
  await page.getByRole('main', { name: 'تنظيم الصفحات' }).waitFor();
  await page.goto(address + '/#settings');
  await page.getByLabel('لغة التطبيق').selectOption('en');
  assert.equal(await page.locator('html').getAttribute('dir'), 'ltr');
  assert.doesNotMatch(
    await page.locator('main h1').evaluate((el) => getComputedStyle(el).fontFamily),
    /Alexandria/i,
  );
  assert.deepEqual(await titleBar(), englishBar);
  assert(await mode('system').isChecked());
  assert(await picker.and(page.locator('[value="ocean"]')).isChecked());
  assert(await borderless.isChecked());
  await borderless.uncheck();
  assert.notEqual(await appearance.evaluate((el) => getComputedStyle(el).borderRadius), '0px');
  assert.deepEqual(
    calls.filter(([cmd]) => cmd === 'set_borderless').map(([, args]) => args.enabled),
    [true, true, false],
  );
  await page.goto(address + '/#edit-pdf');
  await page.reload();
  await page.evaluate(() => {
    window.pickFiles = ['C:\\Fixtures\\First.pdf', 'C:\\Fixtures\\Second.pdf'];
  });
  await page.locator('.editor-heading [data-open-pdf]').click();
  await checkReader(page);
  await checkInlineSave(page, calls);
  await page.keyboard.press('Control+w');
  await page.locator('[data-compare]').click();
  await page.locator('[data-peer-pane] bdi').filter({ hasText: 'Side reference.pdf' }).waitFor();
  await page.locator('[data-peer-scroll] img').first().waitFor();
  await page.keyboard.press('Control+w');
  await page.locator('[data-peer-pane]').waitFor({ state: 'hidden' });
  await page.keyboard.press('Control+w');
  await page.locator('.editor-empty').waitFor();
  await checkWorkspaces(page, address, calls);
  await checkHome(page, address, calls);
  assert.deepEqual(errors, []);
  console.log(
    'Passed: welcome, palette, bottom dock, previews, OCR, PDF navigation, editor annotations and history, page reordering, and Arabic UI.',
  );
} finally {
  await browser?.close();
  server.kill();
}
