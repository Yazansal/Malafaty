import assert from 'node:assert/strict';

export async function checkHome(page, address, calls) {
  await page.evaluate(() => {
    localStorage.setItem('malafaty:recent', '[]');
    localStorage.setItem('malafaty:settings', '{}');
    localStorage.removeItem('malafaty:pins');
  });
  await page.goto(address + '/?home-test#home');
  const banner = page.locator('.welcome-scene svg');
  const shelf = page.locator('main.home .shelf');
  const heading = page.locator('main.home h1');
  const files = (...names) =>
    page.evaluate((names) => (window.pickFiles = names.map((name) => 'C:\\Fixtures\\' + name)), names);
  const empty = async () => {
    await banner.waitFor();
    assert.equal(await heading.innerText(), 'Welcome to Malafaty');
    assert(!(await shelf.isVisible()));
    assert.equal(await shelf.locator('[data-recent]').count(), 0);
  };
  await empty();
  await files('Study notes.txt', 'Lecture slides.pdf');
  await page.getByRole('button', { name: 'Import Folder' }).click();
  await page.locator('#inline-import-card').waitFor();
  await empty();
  await page.getByRole('button', { name: 'Dismiss import' }).click();
  await files('Unreadable.pdf');
  await page.getByRole('button', { name: 'Browse Files' }).click();
  await page
    .locator('[data-reader-preview] .preview-message')
    .filter({ hasText: 'Cannot read this PDF.' })
    .waitFor();
  await page.locator('.dock-handle').hover();
  await page.locator('.dock a[href="#home"]').click();
  await empty();
  await files('First.PDF');
  await page.getByRole('button', { name: 'Browse Files' }).click();
  await page.locator('[data-reader-preview] img').first().waitFor();
  await page.locator('.dock-handle').hover();
  await page.locator('.dock a[href="#home"]').click();
  const image = shelf.locator('img.first-page');
  await image.waitFor();
  assert.equal(await heading.innerText(), 'Back to your files');
  assert(!(await banner.isVisible()));
  assert.equal(await shelf.locator('.volume').count(), 1);
  assert(await image.evaluate((el) => el.complete && el.naturalWidth > 0));
  assert(
    calls.some(
      ([cmd, args]) =>
        cmd === 'pdf_reader_preview' &&
        args.limit === 600 &&
        args.page === 1 &&
        args.rotation === 0 &&
        args.path.endsWith('First.PDF'),
    ),
  );
  await page.reload();
  await image.waitFor();
  const pins = page.locator('[data-flow]');
  const pairs = await pins.evaluateAll((buttons) =>
    buttons.map((b) => Array.from(b.querySelectorAll('svg path'), (path) => path.getAttribute('d'))),
  );
  assert.equal(pairs.length, 6);
  assert(pairs.every((p) => p.length === 3));
  assert.equal(new Set(pairs.map((p) => p.join('|'))).size, 6);
  for (const [width, height] of [
    [800, 600],
    [1060, 680],
    [1530, 810],
  ]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.allSettled(
        document
          .getAnimations()
          .filter((a) => a.effect.getTiming().iterations !== Infinity)
          .map((a) => a.finished),
      );
    });
    await page.mouse.move(1, 1);
    for (const pin of await pins.all()) {
      const text = pin.locator('.conversion-name');
      const before = await text.boundingBox();
      await pin.hover();
      assert.deepEqual(await text.boundingBox(), before);
      const icons = await pin.locator('.flow-icons').boundingBox();
      const unpin = await pin.locator('..').locator('[data-unpin]').boundingBox();
      assert(before.x + before.width <= unpin.x || before.y >= unpin.y + unpin.height);
      assert(icons.x + icons.width <= unpin.x || icons.y >= unpin.y + unpin.height);
      assert(await pin.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    }
  }
  await page.locator('[data-unpin="jpg-to-webp"]').click();
  assert.equal(await pins.count(), 5);
  await page.locator('a[href="#recent"]').click();
  await page.locator('#recent-grid .volume').filter({ hasText: 'First.PDF' }).locator('.forget').click();
  await page.locator('.dock a[href="#home"]').click();
  await empty();
  console.log(
    'Passed: welcome, mixed imports, failed opens, persisted page-one previews, conversion icons, stable hover, and clearing PDF history.',
  );
}
