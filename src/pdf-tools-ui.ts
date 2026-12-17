import { desktop, escape, stem, type LocalFile } from './files.js';
import { localize, tr } from './i18n.js';
import { icon } from './icons.js';

import { pdfToolRoutes } from './catalog.js';
type ExtraRoute = keyof typeof pdfToolRoutes;
const extraOperations: Record<ExtraRoute, string> = {
  'crop-pdf': 'crop',
  'pdf-bookmarks': 'bookmarks',
  'pdf-contents': 'contents',
  'pdf-numbers': 'numbers',
  'pdf-watermark': 'watermark',
  'pdf-header-footer': 'header-footer',
  'pdf-invert': 'invert',
  'pdf-background': 'background',
  'pdf-text-color': 'text-color',
  'pdf-stamps': 'stamps',
  'pdf-remove-annotations': 'remove-annotations',
  'pdf-form-filler': 'form-filler',
  'pdf-form-creator': 'form-creator',
  'pdf-blank-pages': 'blank-pages',
  'pdf-deskew': 'deskew',
  'pdf-layers': 'layers',
};
export function extraPdfRoute(value: string): value is ExtraRoute {
  return Object.hasOwn(pdfToolRoutes, value);
}
type Bookmark = { title: string; page: number; depth: number };
type PdfFormField = {
  name: string;
  type: string;
  value: string | string[];
  flags: number;
  choices: (string | string[])[];
};
type PdfLayer = { id: number; name: string; visible: boolean };
type PdfToolInfo = { pages: number; bookmarks?: Bookmark[]; fields?: PdfFormField[]; layers?: PdfLayer[] };
type Artwork = { url: string; width: number; height: number };

export async function loadArtwork(src: string, clean = false): Promise<Artwork> {
  const image = new Image();
  image.src = src;
  await image.decode();
  const scale = Math.min(1, 1400 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d')!;
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  if (clean) {
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    let left = canvas.width,
      top = canvas.height,
      right = -1,
      bottom = -1;
    for (let i = 0; i < pixels.data.length; i += 4) {
      const luminance = 0.2126 * pixels.data[i] + 0.7152 * pixels.data[i + 1] + 0.0722 * pixels.data[i + 2];
      pixels.data[i + 3] *= Math.max(0, Math.min(1, (220 - luminance) / 156));
      pixels.data[i] = 22;
      pixels.data[i + 1] = 28;
      pixels.data[i + 2] = 42;
      if (pixels.data[i + 3] > 36) {
        const index = i / 4,
          x = index % canvas.width,
          y = Math.floor(index / canvas.width);
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
    if (right < left) throw new Error(tr('No signature ink was detected.'));
    context.putImageData(pixels, 0, 0);
    const cropped = document.createElement('canvas');
    cropped.width = right - left + 1;
    cropped.height = bottom - top + 1;
    cropped
      .getContext('2d')!
      .drawImage(canvas, left, top, cropped.width, cropped.height, 0, 0, cropped.width, cropped.height);
    return { url: cropped.toDataURL('image/png'), width: cropped.width, height: cropped.height };
  }
  return { url: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height };
}
export async function chooseArtwork(clean = false): Promise<Artwork | undefined> {
  if (!desktop) throw new Error(tr('Open Malafaty Desktop to choose a local image.'));
  const [path] = await desktop.core.invoke<string[]>('choose_input', {
    folder: false,
    extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'],
  });
  if (!path) return;
  return loadArtwork(await desktop.core.invoke<string>('preview_data', { path }), clean);
}

function pdfField(title: string, control: string): string {
  return '<label><span>' + title + '</span>' + control + '</label>';
}
function pdfInput(title: string, name: string, value: string, attributes = ''): string {
  return pdfField(
    title,
    '<input class="field" name="' + name + '" value="' + escape(value) + '" ' + attributes + '>',
  );
}
function pdfNumber(title: string, name: string, value: number, min: number, max: number): string {
  return pdfInput(title, name, String(value), 'type="number" required min="' + min + '" max="' + max + '"');
}
function pdfSelect(title: string, name: string, options: [string, string][]): string {
  return pdfField(
    title,
    '<select class="field" name="' +
      name +
      '">' +
      options
        .map(([value, label]) => '<option value="' + escape(value) + '">' + escape(label) + '</option>')
        .join('') +
      '</select>',
  );
}
const colorInput = (value: string) => pdfInput('Color', 'color', value, 'type="color"');
const actionButton = (title: string, command: string) =>
  '<button type="button" class="inline-button" data-pdf-action="' + command + '">' + title + '</button>';
const descriptions: Record<string, string> = {
  crop: 'Trim the visible page area. Margins are measured in PDF points (72 points per inch).',
  bookmarks:
    'Edit bookmark titles and destinations. Increase nesting to make a bookmark a child of the preceding entry.',
  contents: 'Insert linked contents pages at the start of the document using its bookmarks.',
  numbers:
    'Set a starting number and position. Use {page} for the page number and {total} for the number of selected pages.',
  watermark: 'Place a centered text or image watermark over the selected pages.',
  'header-footer':
    'Use {page} for the page number, {total} for the selected page count, and {date} for today’s date.',
  invert: 'Invert the colors of the selected PDF pages.',
  background: 'Place a color behind page content. Existing opaque backgrounds can cover it.',
  'text-color': 'Recolor text in the entire PDF. Text in scanned images stays part of the image.',
  stamps: 'Place a preset or custom stamp near the top of the page.',
  'remove-annotations': 'Remove comments, highlights, and other markup while keeping links and form fields.',
  'form-filler': 'Fill interactive fields and save an editable copy of the form.',
  'form-creator': 'Place interactive fields using percentages measured from the top-left of each page.',
  'blank-pages': 'Detect and remove visually blank pages from the selected range.',
  deskew: 'Straighten scanned pages. Pages that need correction are saved as images.',
  layers: 'Rename PDF layers and choose which are visible when the document opens.',
};
const perPage = new Set([
  'crop',
  'numbers',
  'watermark',
  'header-footer',
  'invert',
  'background',
  'stamps',
  'remove-annotations',
  'blank-pages',
  'deskew',
]);

export function populatePdfTool(
  host: HTMLElement,
  route: ExtraRoute,
  file: LocalFile | undefined,
  onSave: (path: string) => void,
  onError: (error: unknown) => void,
): void {
  const tool = extraOperations[route];
  const select = host.querySelector<HTMLElement>('[data-extra-file]')!;
  const workspace = host.querySelector<HTMLElement>('[data-extra-form]')!;
  const key = file?.key || '';
  if (workspace.dataset.file === key) return;
  workspace.dataset.file = key;
  select.textContent = file?.name || tr('Open a PDF to get started.');
  workspace.replaceChildren();
  if (!file) {
    workspace.innerHTML = '<h2>' + pdfToolRoutes[route][0] + '</h2><p>' + descriptions[tool] + '</p>';
    return;
  }
  if (!desktop || !file.path) {
    workspace.textContent = tr('Open Malafaty Desktop to use this PDF tool.');
    return;
  }
  const api = desktop.core,
    path = file.path;
  workspace.textContent = tr('Reading PDF…');
  void api
    .invoke<PdfToolInfo>('pdf_tool_info', { path, tool })
    .then((info) => {
      if (!host.isConnected || workspace.dataset.file !== key) return;
      host
        .querySelector('[data-pdf-preview]')
        ?.dispatchEvent(new CustomEvent('page-count', { detail: info.pages }));
      const form = document.createElement('form');
      form.className = 'pdf-tool-form';
      let image: Artwork | undefined;
      const bookmarks = info.bookmarks || [];
      const layers = info.layers || [];
      const fields = info.fields || [];
      const editable = fields.filter((field) => !(field.flags & 1) && !(field.flags & 65536));
      const position = ['bottom', 'top'].flatMap((edge) =>
        ['center', 'left', 'right'].map((side) => [edge + '-' + side, edge + ' ' + side] as [string, string]),
      );
      const controls: Record<string, string> = {
        crop: ['Left', 'Top', 'Right', 'Bottom']
          .map((title) => pdfNumber(title, title.toLowerCase(), 0, 0, 4000))
          .join(''),
        bookmarks: '<div data-pdf-rows></div>' + actionButton('Add Bookmark', 'add'),
        contents:
          '<p>' +
          escape(String(bookmarks.length)) +
          ' ' +
          tr('bookmarks found') +
          '</p>' +
          actionButton('Edit Bookmarks', 'bookmarks'),
        numbers:
          pdfInput('Number format', 'text', '{page}', 'required maxlength="100"') +
          pdfNumber('Start at', 'start', 1, 0, 100000) +
          pdfSelect('Position', 'position', position) +
          pdfNumber('Text size', 'size', 12, 7, 144) +
          colorInput('#343740'),
        watermark:
          pdfInput('Watermark text', 'text', '', 'maxlength="200"') +
          actionButton('Choose Image', 'image') +
          '<output data-artwork></output>' +
          pdfNumber('Opacity (%)', 'opacity', 25, 5, 100) +
          pdfNumber('Angle (°)', 'angle', 35, -180, 180) +
          pdfNumber('Text size', 'size', 48, 7, 144) +
          colorInput('#343740'),
        'header-footer':
          pdfInput('Header', 'header', '', 'maxlength="500"') +
          pdfInput('Footer', 'footer', '{page}', 'maxlength="500"') +
          pdfSelect('Alignment', 'align', [
            ['center', 'Center'],
            ['left', 'Left'],
            ['right', 'Right'],
          ]) +
          pdfNumber('Text size', 'size', 12, 7, 144) +
          colorInput('#343740'),
        background: colorInput('#f5efdf'),
        'text-color': colorInput('#203f71'),
        stamps:
          pdfSelect('Preset', 'preset', [
            ['Approved', 'Approved'],
            ['Rejected', 'Rejected'],
            ['Draft', 'Draft'],
            ['Confidential', 'Confidential'],
            ['', 'Custom'],
          ]) +
          pdfInput('Stamp text', 'text', 'Approved', 'maxlength="200" required') +
          pdfNumber('Text size', 'size', 32, 7, 144) +
          pdfNumber('Opacity (%)', 'opacity', 75, 5, 100) +
          colorInput('#17744f'),
        'form-filler': '<div data-pdf-rows></div>',
        'form-creator': '<div data-pdf-rows></div>' + actionButton('Add Field', 'add'),
        layers: '<div data-pdf-rows></div>',
      };
      const valid =
        tool === 'contents'
          ? bookmarks.length > 0
          : tool === 'layers'
            ? layers.length > 0
            : tool === 'form-filler'
              ? editable.length > 0
              : true;
      form.innerHTML =
        '<div class="form-fields"><p>' +
        descriptions[tool] +
        '</p>' +
        (perPage.has(tool) ? pdfInput('Pages', 'pages', '', 'placeholder="All pages · e.g. 1-3, 5"') : '') +
        (controls[tool] || '') +
        '</div><div class="form-actions">' +
        '<button type="button" class="inline-button" data-review ' +
        (valid ? '' : 'disabled') +
        '>' +
        icon('visibility') +
        ' Review</button>' +
        '<button type="submit" class="primary" ' +
        (valid ? '' : 'disabled') +
        '>' +
        icon('save') +
        ' Save PDF</button></div>';
      workspace.replaceChildren(form);
      const rows = form.querySelector<HTMLElement>('[data-pdf-rows]');
      const addRow = (html: string, remove = true) => {
        const row = document.createElement('div');
        row.className = 'pdf-tool-row';
        row.innerHTML = html;
        if (remove) {
          row.insertAdjacentHTML('beforeend', actionButton('Remove', 'remove'));
          row.querySelector<HTMLButtonElement>('[data-pdf-action="remove"]')!.onclick = () => row.remove();
        }
        rows!.append(row);
        localize(row);
        return row;
      };
      const addBookmark = (item: Bookmark) => {
        const row = addRow(
          pdfInput('Title', 'title', item.title, 'required maxlength="500"') +
            pdfNumber('Page', 'page', item.page, 1, info.pages) +
            pdfNumber('Nesting', 'depth', item.depth, 0, 20) +
            actionButton('Move up', 'up') +
            actionButton('Move down', 'down'),
        );
        row.querySelector<HTMLButtonElement>('[data-pdf-action="up"]')!.onclick = () =>
          row.previousElementSibling?.before(row);
        row.querySelector<HTMLButtonElement>('[data-pdf-action="down"]')!.onclick = () =>
          row.nextElementSibling?.after(row);
      };
      function addField() {
        const row = addRow(
          pdfInput('Field name', 'name', '', 'required maxlength="120"') +
            pdfSelect('Field type', 'type', [
              ['text', 'Text'],
              ['checkbox', 'Checkbox'],
              ['dropdown', 'Dropdown'],
            ]) +
            pdfNumber('Page', 'page', 1, 1, info.pages) +
            pdfNumber('Left (%)', 'x', 10, 0, 99) +
            pdfNumber('Top (%)', 'y', 10, 0, 99) +
            pdfNumber('Width (%)', 'w', 35, 1, 100) +
            pdfNumber('Height (%)', 'h', 5, 1, 100) +
            pdfInput('Dropdown options, separated by commas', 'choices', ''),
        );
        const type = row.querySelector<HTMLSelectElement>('select')!;
        const choices = row.querySelector<HTMLInputElement>('[name=choices]')!;
        type.onchange = () => {
          choices.required = type.value === 'dropdown';
          choices.parentElement!.hidden = !choices.required;
        };
        type.dispatchEvent(new Event('change'));
      }
      if (tool === 'bookmarks') bookmarks.forEach(addBookmark);
      if (tool === 'form-creator') addField();
      if (tool === 'form-filler') {
        for (const [index, field] of editable.entries()) {
          const name = 'field-' + index;
          const options = field.choices.map((value) =>
            Array.isArray(value) ? value.map(String) : [String(value), String(value)],
          ) as [string, string][];
          const row = addRow(
            field.type === '/Tx'
              ? field.flags & 4096
                ? pdfField(
                    escape(field.name),
                    '<textarea class="field" name="' +
                      name +
                      '">' +
                      escape(String(field.value)) +
                      '</textarea>',
                  )
                : pdfInput(escape(field.name), name, String(field.value))
              : pdfSelect(
                  escape(field.name),
                  name,
                  options.length
                    ? options
                    : field.type === '/Btn'
                      ? [
                          ['/Off', 'Off'],
                          ['/Yes', 'On'],
                        ]
                      : [['', '']],
                ),
            false,
          );
          const control = row.querySelector('select');
          if (control) {
            if (field.type === '/Ch' && field.flags & 2097152) {
              control.multiple = true;
              const values = Array.isArray(field.value) ? field.value : [field.value];
              for (const option of control.options) option.selected = values.includes(option.value);
            } else if ([...control.options].some((option) => option.value === field.value))
              control.value = String(field.value);
          }
        }
        if (!valid) rows!.textContent = tr('This PDF has no supported editable form fields.');
      }
      if (tool === 'layers') {
        for (const layer of layers)
          addRow(
            pdfInput('Layer name', 'layer-name-' + layer.id, layer.name, 'required maxlength="200"') +
              pdfField(
                'Visible',
                '<input type="checkbox" name="layer-visible-' +
                  layer.id +
                  '" ' +
                  (layer.visible ? 'checked' : '') +
                  '>',
              ),
            false,
          );
        if (!valid) rows!.textContent = tr('This PDF has no optional content layers.');
      }
      const add = form.querySelector<HTMLButtonElement>('[data-pdf-action="add"]');
      if (add)
        add.onclick = () =>
          tool === 'bookmarks' ? addBookmark({ title: '', page: 1, depth: 0 }) : addField();
      const pick = form.querySelector<HTMLButtonElement>('[data-pdf-action="image"]');
      if (pick)
        pick.onclick = () =>
          void chooseArtwork()
            .then((art) => {
              if (!art) return;
              image = art;
              const preview = new Image();
              preview.src = art.url;
              preview.alt = tr('Watermark image');
              const clear = document.createElement('button');
              clear.type = 'button';
              clear.className = 'inline-button';
              clear.textContent = tr('Remove image');
              const output = form.querySelector('[data-artwork]')!;
              clear.onclick = () => {
                image = undefined;
                output.replaceChildren();
              };
              output.replaceChildren(preview, clear);
            })
            .catch(onError);
      const preset = form.querySelector<HTMLSelectElement>('[name=preset]');
      if (preset)
        preset.onchange = () => {
          form.querySelector<HTMLInputElement>('[name=text]')!.value = preset.value;
        };
      function rowValues(row: Element): Record<string, string> {
        return Object.fromEntries(
          [...row.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input,select')].map((control) => [
            control.name,
            control.value,
          ]),
        );
      }
      function readOptions(): Record<string, unknown> {
        const data = new FormData(form),
          options: Record<string, unknown> = Object.fromEntries(data);
        if (image) options.image = image.url.split(',')[1];
        if (tool === 'bookmarks') options.bookmarks = [...rows!.children].map(rowValues);
        if (tool === 'form-creator')
          options.fields = [...rows!.children].map((row) => {
            const values = rowValues(row);
            return {
              ...values,
              choices: values.choices
                .split(',')
                .map((value) => value.trim())
                .filter(Boolean),
            };
          });
        if (tool === 'layers') {
          options.visible = Object.fromEntries(
            layers.map((layer) => [layer.id, data.has('layer-visible-' + layer.id)]),
          );
          options.names = Object.fromEntries(
            layers.map((layer) => [layer.id, data.get('layer-name-' + layer.id)]),
          );
        }
        if (tool === 'form-filler')
          options.values = Object.fromEntries(
            editable.map((field, index) => {
              const entries = data.getAll('field-' + index);
              return [field.name, field.flags & 2097152 ? entries : (entries[0] ?? '')];
            }),
          );
        return options;
      }
      const review = form.querySelector<HTMLButtonElement>('[data-review]')!;
      const submit = form.querySelector<HTMLButtonElement>('[type=submit]')!;
      review.onclick = async () => {
        if (!form.reportValidity()) return;
        const page =
          tool === 'contents'
            ? 1
            : Number(host.querySelector<HTMLElement>('[data-pdf-preview]')?.dataset.page) || 1;
        const dialog = document.createElement('dialog');
        dialog.className = 'app-dialog review-dialog';
        dialog.innerHTML =
          '<div class="spread"><h2>Review changes</h2>' +
          actionButton('Close', 'close') +
          '</div><div class="review-page" role="status">Loading preview…</div>';
        dialog.querySelector('button')!.onclick = () => dialog.close();
        dialog.onclose = () => dialog.remove();
        document.body.append(dialog);
        localize(dialog);
        dialog.showModal();
        review.disabled = true;
        const surface = dialog.querySelector<HTMLElement>('.review-page')!;
        try {
          const [number, total, src] = await api.invoke<[number, number, string]>('preview_pdf_tool', {
            path,
            tool,
            options: readOptions(),
            page,
          });
          if (!dialog.open) return;
          const preview = new Image();
          preview.src = src;
          preview.alt = tr('Page') + ' ' + number;
          surface.replaceChildren(preview);
          const count = document.createElement('bdi');
          count.textContent = number + ' / ' + total;
          dialog.querySelector('h2')!.after(count);
        } catch (error) {
          surface.textContent = String(error);
        } finally {
          review.disabled = false;
        }
      };
      form.onsubmit = (event) => {
        event.preventDefault();
        if (submit.disabled) return;
        const options = readOptions();
        submit.disabled = true;
        void api
          .invoke<string | null>('choose_save', { name: stem(file.name) + '_' + tool + '.pdf' })
          .then((output) =>
            output ? api.invoke<string>('apply_pdf_tool', { path, output, tool, options }) : null,
          )
          .then((saved) => {
            if (saved) onSave(saved);
          })
          .catch(onError)
          .finally(() => {
            submit.disabled = false;
          });
      };
      localize(form);
    })
    .catch((error) => {
      if (!host.isConnected || workspace.dataset.file !== key) return;
      workspace.textContent = String(error);
      onError(error);
    });
}
