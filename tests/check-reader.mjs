import assert from 'node:assert/strict';
import { checkInlineText } from './check-inline-text.mjs';

// Run against both a desktop bridge fixture and a Windows WebView with two real PDFs.
export async function checkReader(page) {
  const view = page.locator('[data-reader-scroll]'),
    peer = page.locator('[data-peer-scroll]');
  const mode = page.locator('[data-reading-mode]'),
    split = page.locator('[data-compare]');
  const thumbs = page.locator('[data-toggle-pages]');
  const tab = page.locator('.editor-tab:has([aria-selected=true])');
  const current = async (n) =>
    page.waitForFunction((n) => Number(document.querySelector('[data-page-input]').value) === n, n);
  const peerOn = async (n) =>
    page.waitForFunction((n) => parseInt(document.querySelector('[data-peer-count]').textContent) === n, n);
  const wheel = async (target, delta) => {
    await target.hover();
    await page.mouse.wheel(0, delta);
  };
  const aligned = async () => {
    const layout = await page.evaluate(() => {
      const box = (selector) => document.querySelector(selector).getBoundingClientRect();
      const panel = box('.editor-panel'),
        rail = box('.rail-content'),
        head = box('.editor-heading');
      const controls = [...document.querySelectorAll('.editor-toolbar button,[data-ink-toggle]')];
      return {
        right: rail.left >= panel.right && rail.right <= innerWidth,
        centered: Math.abs(rail.top + rail.height / 2 - panel.top - panel.height / 2) < 1,
        fullWidth: Math.abs(head.left + head.width / 2 - innerWidth / 2) < 1 && head.bottom <= panel.top,
        fits: ['.editor-heading', '.document-actions', '.view-actions', '.editor-status'].every((s) => {
          const el = document.querySelector(s);
          return el.scrollWidth <= el.clientWidth + 1;
        }),
        visible:
          controls.length === 20 &&
          controls.every((el) => {
            const r = el.getBoundingClientRect();
            return r.width >= 25 && r.top >= panel.top - 1 && r.bottom <= panel.bottom + 1;
          }),
      };
    });
    assert(Object.values(layout).every(Boolean), JSON.stringify(layout));
  };
  await view.locator('img').first().waitFor();
  const read = page.locator('[data-reading-view]'),
    rail = page.locator('.rail-content'),
    dock = page.locator('.dock');
  const handle = page.locator('.dock-handle'),
    pen = page.locator('.rail-handle');
  assert.equal(await read.getAttribute('aria-pressed'), 'false');
  await aligned();
  if ((await thumbs.getAttribute('aria-expanded')) === 'false') await thumbs.click();
  const normal = await view.boundingBox();
  await dock.waitFor({ state: 'hidden' });
  await handle.hover();
  await dock.locator('a').first().hover();
  assert.deepEqual(await view.boundingBox(), normal);
  assert(
    await dock.evaluate(
      (el) => el.getBoundingClientRect().bottom <= innerHeight && el.scrollWidth <= el.clientWidth + 1,
    ),
  );
  await view.hover();
  await dock.waitFor({ state: 'hidden' });
  await read.click();
  await rail.waitFor({ state: 'hidden' });
  const expanded = await view.boundingBox();
  assert(expanded.height > normal.height && expanded.width > normal.width);
  assert.equal(await thumbs.getAttribute('aria-expanded'), 'false');
  assert(await page.locator('#command-palette-trigger').isHidden());
  assert(await page.locator('[data-window=close]').isVisible());
  assert(
    await pen.evaluate(
      (el) =>
        el.getBoundingClientRect().right <=
        document.querySelector('[data-reader-scroll]').getBoundingClientRect().right - 12,
    ),
  );
  await page.keyboard.press('Control+f');
  assert(await page.locator('#pdf-find').evaluate((el) => el === document.activeElement));
  await page.keyboard.press('Escape');
  await page.locator('[data-page-input]').fill('2');
  await page.locator('[data-page-input]').press('Enter');
  await current(2);
  await page.locator('#editor-status button').first().click();
  await current(1);
  await pen.hover();
  await rail.locator('[data-editor-mode=pan]').click();
  assert.deepEqual(await view.boundingBox(), expanded);
  await view.hover();
  await rail.waitFor({ state: 'hidden' });
  await page.keyboard.press('Escape');
  assert.equal(await read.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(await view.boundingBox(), normal);
  assert(await page.locator('#command-palette-trigger').isVisible());
  await page.locator('[data-editor-mode=select]').click();
  await checkInlineText(page);
  await page.locator('[data-editor-mode=pan]').click();
  const sheet = view.locator('.reader-page').first();
  const cursor = async (target) => target.evaluate((el) => getComputedStyle(el).cursor);
  const hand = await cursor(sheet);
  assert.match(hand, /^url\("data:image\/svg\+xml,.*\) 10 11, grab$/);
  await sheet.hover();
  await page.mouse.down();
  const grip = await cursor(view);
  assert.match(grip, /\) 10 11, grabbing$/);
  assert.equal(await cursor(sheet), grip);
  await page.mouse.up();
  assert.equal(await cursor(sheet), hand);
  await page.locator('[data-editor-mode=select]').click();
  assert.equal(await mode.inputValue(), 'continuous');
  await aligned();
  const bar = await page.locator('.editor-heading').boundingBox();
  await thumbs.click();
  await aligned();
  assert.deepEqual(await page.locator('.editor-heading').boundingBox(), bar);
  await thumbs.click();
  await aligned();
  const first = await tab.locator('bdi').innerText();
  for (const control of [tab.locator('[role=tab]'), tab.locator('button').last()]) {
    await control.hover();
    assert(
      await tab.evaluate((el) =>
        [...el.children].every((button) => getComputedStyle(button).backgroundColor === 'rgba(0, 0, 0, 0)'),
      ),
    );
  }
  await page.locator('[data-editor-mode=underline]').click();
  await page.locator('[data-ink-toggle]').click();
  const color = page.locator('[data-color="#66d09a"]');
  await color.click();
  for (const target of [color, view]) {
    await target.hover();
    const swatch = await color.evaluate((el) => {
      const s = getComputedStyle(el);
      return [s.backgroundColor, s.outlineColor, s.outlineStyle, el.getAttribute('aria-pressed')];
    });
    assert.equal(swatch[0], 'rgb(102, 208, 154)');
    assert.notEqual(swatch[1], 'rgba(0, 0, 0, 0)');
    assert.equal(swatch[2], 'solid');
    assert.equal(swatch[3], 'true');
  }
  await page.locator('[data-editor-mode=select]').click();
  await wheel(view, 75);
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-reader-scroll]');
    return el.scrollTop > 10 && el.scrollTop < el.clientHeight * 0.8;
  });
  await mode.selectOption('page');
  await wheel(view, 120);
  await current(2);
  await wheel(view, -120);
  await current(1);
  await view.press('PageDown');
  await current(2);
  await view.press('PageUp');
  await current(1);
  await wheel(view, 120);
  await current(2);
  await page.locator('[data-rotate=right]').click();
  await tab.and(page.locator('[data-dirty]')).waitFor();
  await page.locator('[data-editor-mode=rectangle]').click();
  const activeSheet = view.locator('[data-page="1"] canvas');
  await activeSheet.waitFor();
  const box = await activeSheet.boundingBox();
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.5, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction(() =>
    document.querySelector('[data-editor-position]').textContent.includes('1 annotation'),
  );
  await split.click();
  await peer.locator('img').first().waitFor();
  assert.equal(await cursor(peer.locator('.reader-page').first()), 'pointer');
  await peerOn(1);
  await current(2);
  await aligned();
  const left = await view.boundingBox(),
    right = await peer.boundingBox();
  assert(left.x < right.x && left.x + left.width <= right.x + 1 && Math.abs(left.width - right.width) < 1);
  await wheel(peer, 120);
  await peerOn(2);
  await wheel(peer, 120);
  await peerOn(3);
  await current(2);
  await page.keyboard.press('F11');
  await rail.waitFor({ state: 'hidden' });
  assert.equal(await read.getAttribute('aria-pressed'), 'true');
  assert.equal(await mode.inputValue(), 'page');
  assert.equal(await view.getAttribute('data-editor-tool'), 'select');
  await current(2);
  await peerOn(3);
  await page.keyboard.press('F11');
  await rail.waitFor();
  await current(2);
  await peerOn(3);
  assert(await tab.and(page.locator('[data-dirty]')).isVisible());
  await peer.locator('[data-peer-page="2"]').click({ button: 'right' });
  await current(3);
  await peerOn(2);
  const quickTools = page.locator('.quick-wheel');
  await quickTools.locator('[data-quick-tool="redact"]').waitFor();
  await quickTools.evaluate(async (el) => {
    await Promise.allSettled(el.getAnimations({ subtree: true }).map((a) => a.finished));
  });
  assert(await quickTools.isVisible());
  await page.keyboard.press('Escape');
  await quickTools.waitFor({ state: 'hidden' });
  assert.notEqual(await tab.locator('bdi').innerText(), first);
  assert((await view.boundingBox()).x > (await peer.boundingBox()).x);
  assert(await page.locator('[data-history=undo]').isDisabled());
  const painted = peer.locator('[data-peer-page="1"] canvas');
  await painted.waitFor();
  assert(
    await painted.evaluate((canvas) =>
      canvas
        .getContext('2d')
        .getImageData(0, 0, canvas.width, canvas.height)
        .data.some((v, i) => i % 4 === 3 && v > 0),
    ),
  );
  await page.locator('[data-edit-peer]').click();
  await current(2);
  await peerOn(3);
  assert.equal(await tab.locator('bdi').innerText(), first);
  assert(await page.locator('[data-history=undo]').isEnabled());
  await page.locator('[data-history=undo]').click();
  assert(await page.locator('[data-history=undo]').isEnabled());
  await page.locator('[data-history=undo]').click();
  await page.locator('.editor-tab[data-dirty]').waitFor({ state: 'hidden' });
  await mode.selectOption('continuous');
  await wheel(peer, -90);
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-peer-scroll]');
    return el.scrollTop < el.scrollHeight - el.clientHeight - 10;
  });
  await split.click();
  assert(!(await peer.isVisible()));
  await aligned();
  await page.locator('[data-fit=width]').click();
  await page.locator('[data-reader-index="0"]').click();
  await wheel(view, 110);
  await page.waitForFunction(() => document.querySelector('[data-reader-scroll]').scrollTop > 40);
  await page.locator('[data-fit=page]').click();
  console.log(
    'Passed reading mode, hover dock, tool rail, PDF wheel input, page mode, tab hover, color outline, split scrolling and undo isolation.',
  );
}
