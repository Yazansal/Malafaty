import assert from 'node:assert/strict';

// Exercise the same page gestures in the desktop fixture and in the Windows reader.
export async function checkInlineText(page) {
  const view = page.locator('[data-reader-scroll]');
  const canvas = view.locator('[data-page="0"] canvas');
  const field = view.locator('.page-text-editor textarea');
  const tool = (name) => page.locator('[data-editor-mode="' + name + '"]').click();
  const history = (name) => page.locator('[data-history="' + name + '"]').click();
  const count = (n) =>
    page.waitForFunction(
      (n) => document.querySelector('[data-editor-position]').textContent.includes(n + ' annotation'),
      n,
    );
  const hit = async (fx, fy) => {
    const box = await canvas.boundingBox();
    await page.mouse.click(Math.round(box.x + box.width * fx), Math.round(box.y + box.height * fy));
  };
  const inkBounds = async () =>
    canvas.evaluate(async (el) => {
      // The page counter updates synchronously. The virtualized canvases repaint on a frame.
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const data = el.getContext('2d').getImageData(0, 0, el.width, el.height).data;
      let x = el.width,
        y = el.height,
        end = 0,
        bottom = 0;
      for (let i = 3; i < data.length; i += 4)
        if (data[i] > 100) {
          const u = (i >> 2) % el.width,
            v = Math.floor((i >> 2) / el.width);
          x = Math.min(x, u);
          y = Math.min(y, v);
          end = Math.max(end, u);
          bottom = Math.max(bottom, v);
        }
      return [x / el.width, y / el.height, end / el.width, bottom / el.height];
    });
  await page.locator('[data-reading-mode]').selectOption('page');
  await tool('text');
  await canvas.waitFor();
  await hit(0.21, 0.32);
  await field.waitFor();
  assert.equal(await page.locator('dialog[open]').count(), 0);
  assert(
    await field.evaluate(
      (el) =>
        el === document.activeElement &&
        getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)' &&
        getComputedStyle(el).boxShadow !== 'none',
    ),
  );
  await page.keyboard.type('Test one');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('Second line');
  assert.equal(await field.inputValue(), 'Test one\nSecond line');
  await page.locator('[data-ink-toggle]').click();
  await page.locator('[data-text-size]').selectOption('34');
  await page.locator('[data-color="#dc3340"]').click();
  assert(
    await field.evaluate(
      (el) => el === document.activeElement && getComputedStyle(el).color === 'rgb(220, 51, 64)',
    ),
  );
  await page.keyboard.press('Enter');
  await field.waitFor({ state: 'detached' });
  await count(1);
  const bounds = await inkBounds();
  assert(
    Math.abs(bounds[0] - 0.21) < 0.015 && Math.abs(bounds[1] - 0.32) < 0.03 && bounds[3] > 0.346,
    JSON.stringify(bounds),
  );
  await hit(0.23, 0.32);
  assert.equal(await field.inputValue(), 'Test one\nSecond line');
  await field.fill('Discard this edit');
  await page.keyboard.press('Escape');
  await count(1);
  assert.deepEqual(await inkBounds(), bounds);
  await hit(0.23, 0.32);
  await field.fill('Replacement');
  await hit(0.79, 0.8);
  await count(1);
  assert.equal(await field.count(), 0);
  await history('undo');
  await count(1);
  await hit(0.23, 0.32);
  assert.equal(await field.inputValue(), 'Test one\nSecond line');
  await page.keyboard.press('Escape');
  await history('undo');
  await count(0);
  await history('redo');
  await count(1);
  await tool('eraser');
  await hit(0.23, 0.32);
  await count(0);
  await history('undo');
  await count(1);
  await history('undo');
  await count(0);

  await page.locator('[data-rotate=right]').click();
  await tool('text');
  await canvas.waitFor();
  await hit(0.77, 0.55);
  await field.fill('ملاحظة هنا');
  assert.equal(await field.getAttribute('dir'), 'rtl');
  await page.keyboard.press('Enter');
  await count(1);
  const ar = await inkBounds();
  assert(Math.abs(ar[2] - 0.77) < 0.02 && Math.abs(ar[1] - 0.55) < 0.04 && ar[0] < ar[2], JSON.stringify(ar));
  await hit(0.75, 0.55);
  assert.equal(await field.inputValue(), 'ملاحظة هنا');
  await page.keyboard.press('Escape');
  await history('undo');
  await count(0);
  await history('undo');
  await canvas.waitFor();
  await hit(0.96, 0.98);
  await field.fill('Text near a page edge needs more than one line');
  const fits = await field.evaluate((el) => {
    const r = el.getBoundingClientRect(),
      box = el.closest('.reader-page').getBoundingClientRect();
    return (
      r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1
    );
  });
  assert(fits);
  await page.keyboard.press('Escape');
  await page.locator('[data-ink-toggle]').click();
  await page.locator('[data-text-size]').selectOption('23');
  await page.locator('[data-color="#4338ca"]').click();
  await tool('select');
  await page.locator('[data-reading-mode]').selectOption('continuous');
  await page.locator('.editor-tab[data-dirty]').waitFor({ state: 'hidden' });
  console.log(
    'Passed inline typing, page-mode spaces, formatting, edit/cancel, undo/redo, erasing, rotated Arabic text and page bounds.',
  );
}

// Save directly while the caret is still in the field. The editor must finalize
// the active text before it takes the snapshot for the PDF engine.
export async function checkInlineSave(page, calls) {
  await page.locator('[data-reader-index="0"]').click();
  await page.locator('[data-rotate=right]').click();
  await page.locator('[data-editor-mode=text]').click();
  await page.locator('[data-ink-toggle]').click();
  await page.locator('[data-text-size]').selectOption('34');
  await page.locator('[data-color="#dc3340"]').click();
  await page.locator('[data-fit=page]').click();
  const sheet = page.locator('[data-reader-scroll] [data-page="0"] canvas');
  const field = page.locator('.page-text-editor textarea');
  await sheet.waitFor();
  const b = await sheet.boundingBox();
  await page.mouse.click(Math.round(b.x + 0.26 * b.width), Math.round(b.y + 0.38 * b.height));
  await field.fill('First line\nSecond line');
  await field.press('Control+=');
  await page.waitForFunction(
    () => document.querySelector('[data-fit=page]').getAttribute('aria-pressed') === 'false',
  );
  assert.equal(await field.inputValue(), 'First line\nSecond line');
  await field.press('Control+0');
  await page.waitForFunction(
    () => document.querySelector('[data-fit=page]').getAttribute('aria-pressed') === 'true',
  );
  const before = calls.length;
  await field.press('Control+s');
  await field.waitFor({ state: 'detached' });
  await page.locator('.editor-tab[data-dirty]').waitFor({ state: 'hidden' });
  const saved = calls.slice(before).find(([name]) => name === 'save_pdf_edits');
  assert(saved, 'Missing PDF save');
  const { edits } = saved[1];
  assert.equal(edits[0].rotation, 90);
  assert(edits[0].overlay?.startsWith('iVBOR'));
  assert.equal(edits[1].overlay, null);
  const ink = await page.evaluate(async (png) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + png;
    await image.decode();
    const canvas = document.createElement('canvas');
    const w = (canvas.width = image.width),
      h = (canvas.height = image.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const rgba = ctx.getImageData(0, 0, w, h).data;
    const lines = [0, 0];
    let other = 0;
    for (let i = 0; i < rgba.length; i += 4) {
      if (rgba[i + 3] < 128) continue;
      const x = ((i / 4) % w) / w,
        y = Math.floor(i / 4 / w) / h;
      if (rgba[i] < 200 || rgba[i + 1] > 80 || x < 0.25 || x > 0.42 || y < 0.35 || y > 0.46) other++;
      else lines[y < 0.4 ? 0 : 1]++;
    }
    return { lines, other };
  }, edits[0].overlay);
  assert(ink.lines.every((n) => n > 100) && ink.other === 0, JSON.stringify(ink));
  console.log(
    'Passed Ctrl+S while typing, zoom, and two lines in the rotated PDF overlay without editor chrome.',
  );
  return edits;
}
