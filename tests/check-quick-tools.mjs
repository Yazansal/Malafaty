import assert from 'node:assert/strict';

export async function checkQuickTools(page, calls) {
  const wheel = page.locator('.quick-wheel');
  const viewport = page.locator('[data-reader-scroll]');
  const sheet = viewport.locator('[data-page="0"] canvas');
  await sheet.waitFor();
  const box = await sheet.boundingBox();
  const x = box.x + box.width * 0.5,
    y = box.y + box.height * 0.6;
  const open = async () => {
    await page.mouse.click(x, y, { button: 'right' });
    await wheel.locator('.qw-tool').first().waitFor();
    await wheel.evaluate(async (el) => {
      await Promise.allSettled(el.getAnimations({ subtree: true }).map((a) => a.finished));
    });
  };
  const choose = async (mode) => {
    await wheel.locator('[data-quick-tool="' + mode + '"]').click();
    assert.equal(await viewport.getAttribute('data-editor-tool'), mode);
    assert(await page.locator('#ink-options').isHidden());
  };
  await open();
  assert.deepEqual(
    await wheel
      .locator('[data-quick-tool]')
      .evaluateAll((buttons) => buttons.map((b) => b.dataset.quickTool)),
    ['text', 'highlight', 'draw', 'eraser', 'redact'],
  );
  const grip = await wheel.locator('.qw-handle').boundingBox();
  await page.mouse.move(grip.x + 16, grip.y + 16);
  await page.mouse.down();
  await page.mouse.move(2, 2, { steps: 4 });
  await page.mouse.up();
  const view = await viewport.boundingBox(),
    moved = await wheel.boundingBox();
  assert(moved.x >= view.x && moved.x < view.x + 8 && moved.y >= view.y && moved.y < view.y + 8);
  await choose('draw');
  await wheel.locator('input[type=color]').fill('#137842');
  await wheel.getByRole('slider').press('End');
  assert.equal(await page.locator('#pen-width').inputValue(), '32');
  assert.equal(await page.locator('#pen-color').inputValue(), '#137842');
  await page.keyboard.press('Escape');
  await wheel.waitFor({ state: 'hidden' });
  assert.equal(await viewport.getAttribute('data-editor-tool'), 'draw');
  const stroke = async () => {
    await page.mouse.move(x - 45, y - 28);
    await page.mouse.down();
    await page.mouse.move(x + 45, y + 28, { steps: 4 });
    await page.mouse.up();
  };
  await stroke();
  await open();
  await choose('eraser');
  await page.mouse.click(x, y);
  await page.waitForFunction(() =>
    document.querySelector('[data-editor-position]').textContent.includes('0 annotations'),
  );
  await open();
  await choose('text');
  await wheel.getByRole('slider').press('End');
  assert.equal(await page.locator('[data-text-size]').inputValue(), '34');
  await page.keyboard.press('Escape');
  await open();
  await choose('highlight');
  await wheel.getByRole('button', { name: 'Yellow', exact: true }).click();
  assert.equal(await viewport.getAttribute('data-cursor-color'), '#f5ce42');
  await choose('redact');
  await wheel.waitFor({ state: 'hidden' });
  await stroke();
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => !document.querySelector('[data-dirty]'));
  const saved = calls.findLast(([cmd]) => cmd === 'save_pdf_edits')[1].edits[0];
  assert(saved.redact && saved.overlay && !saved.vectors.length);
  console.log(
    'Passed compact quick tools, dragging, shared pen and text settings, erasing and redacted export.',
  );
}
