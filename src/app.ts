// This entry point owns the active workspace, document tabs and job queue.
// Start with bootstrap(), render() and bindView() to follow a navigation.
import {
  routes,
  shortcuts,
  aliases,
  targets,
  defaultPins,
  toolGroups,
  shortNames,
  type Route,
} from './catalog.js';
import {
  annotationAt,
  defaultStrokeWidth,
  drawAnnotations,
  editorTools,
  highlightColors,
  markPath,
  type EditorTool,
  type Point,
  type Mark,
  type Page,
} from './pdf-canvas.js';
import { bindReaderInput, pageAt, readingIndex, sheetTop, pointRotation } from './reader-view.js';
import { bindReaderLayout } from './reader-layout.js';
import { bindQuickTools } from './quick-tools.js';
import { editPageText } from './pdf-text.js';
import { pdfCursor } from './pdf-cursors.js';
import { coast, cover } from './folio.js';
import { landscape, landscapes } from './landscapes.js';
import { hydrateIcons, icon } from './icons.js';
import { bindPageOrder, moved } from './page-order.js';
import { canonicalAttribute, canonicalText, localize, setLanguage, tr } from './i18n.js';
import {
  accepts,
  basename,
  desktop,
  escape,
  execute,
  ext,
  extensions,
  fileIcon,
  fileSize,
  fromFile,
  fromPath,
  htmlDocument,
  isImage,
  markdown,
  saveText,
  stem,
} from './files.js';
import type { LocalFile, Result, Task } from './files.js';
import { chooseArtwork, extraPdfRoute, populatePdfTool } from './pdf-tools-ui.js';
import {
  bindTextSelection,
  findTextQuads,
  inkStroke,
  signaturePanel,
  textLayer,
  markMatches,
  selectedQuads,
} from './pdf-marks.js';
import type { ArtworkMark, Glyph } from './pdf-marks.js';

type Recent = { name: string; path?: string; key: string; size?: number; date: number; pdfOpened?: boolean };
type JobState = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
type Job = {
  task: Task;
  state: JobState;
  date: number;
  name: string;
  controller: AbortController;
  result?: Result;
  error?: string;
  view: Route;
};
type EditorStep = { pages: Page[]; index: number };
type ShellLaunch = { files: string[]; convert: boolean; target: string | null };
const defaults = {
  minimizeToTray: false,
  theme: 'light',
  palette: 'violet',
  borderless: false,
  material: 'mica',
  folder: '',
  naming: '{filename}_converted',
  reveal: false,
  workers: '0',
  language: 'en',
};

// Preferences and session state

function stored<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem('malafaty:' + key) || 'null') ?? fallback;
  } catch {
    return fallback;
  }
}
function store<T>(key: string, value: T): void {
  try {
    localStorage.setItem('malafaty:' + key, JSON.stringify(value));
  } catch {
    /* Storage is optional. */
  }
}
const savedSettings = stored<Record<string, unknown>>('settings', {});
const settings = { ...defaults };
for (const key of Object.keys(defaults)) {
  if (
    Object.hasOwn(savedSettings, key) &&
    typeof savedSettings[key] === typeof defaults[key as keyof typeof defaults]
  ) {
    Object.assign(settings, { [key]: savedSettings[key] });
  }
}
if (!Object.hasOwn(landscapes, settings.palette)) settings.palette = defaults.palette;
let pins = stored<string[]>('pins', defaultPins)
  .map((key) => (key === 'word-to-pdf' ? 'pdf-to-text' : key))
  .filter((key) => Object.hasOwn(shortcuts, key));
let recent = stored<Recent[]>('recent', []);
const historical = stored<
  { name: string; operation: string; state: JobState; date: number; outputs: string[]; error?: string }[]
>('history', []);
recent = recent.filter((entry) => accepts(entry.name));
const recentFiles = new Map<string, LocalFile>();
const staged = new Map<Route, LocalFile[]>();
const fileRanges = new Map<string, string>();
const history: Job[] = [];
const splitExcluded = new Set<number>();
let current: Route = 'home',
  requestedTarget = '',
  renderId = 0;
let main: HTMLElement, root: HTMLElement, palette: HTMLDialogElement;
let readerLayout: ReturnType<typeof bindReaderLayout> | undefined;
let quickTools: ReturnType<typeof bindQuickTools> | undefined;
let targetFormat = 'docx',
  filterRecent = 'all',
  filterHistory = 'all',
  recentGrid = true;
let filterText = '',
  filterHistoryText = '',
  preset = 'recommended',
  splitMode = 'ranges',
  outputMode = 'protect';
let previewIndex = 0,
  zoom = 100,
  pageIndex = 0,
  pdfInfoId = 0,
  pageCount = 0,
  pages: Page[] = [];
let pdfSource = '',
  paletteIndex = 0;
let queuePaused = false,
  active: Job | undefined,
  draft = '';
let ocrText = '',
  ocrFileKey = '';
const savedInk = stored('inkColor', '#4338ca');
const savedWidth = stored('penWidth', 4);
let penWidth = Number.isInteger(savedWidth) && savedWidth >= 1 && savedWidth <= 32 ? savedWidth : 4;
let highlighterWidth = 22;
let annotationMode: EditorTool = 'select',
  highlightColor = highlightColors[0].value,
  inkColor = /^#[0-9a-f]{6}$/.test(savedInk) ? savedInk : '#4338ca',
  nextPageId = 0,
  editorSaving = false;
let smartInk = true,
  placement: HTMLImageElement | undefined;

const textModes = new Set<EditorTool>(['highlight', 'underline', 'strikeout']);
let pageThumbnails: IntersectionObserver | undefined;
let editorUndo: EditorStep[] = [],
  editorRedo: EditorStep[] = [];
let pendingMarkup: Promise<boolean> | undefined;
let undoAfterMarkup: Promise<boolean> | undefined;
let activeStroke: { sheet: HTMLCanvasElement; cancel: () => void } | undefined;
let activeText: (ReturnType<typeof editPageText> & { original?: Mark }) | undefined;
type EditorTab = {
  file: LocalFile;
  state?: EditorStep;
  saved?: Page[];
  undo: EditorStep[];
  redo: EditorStep[];
  zoom: number;
  fitPage: boolean;
  offset: number;
  left: number;
  query: string;
  search?: { needle: string; hits: Map<string, Promise<Set<number>>> };
  text: Map<string, Promise<Glyph[]>>;
  ocr: Map<string, Promise<Glyph[]>>;
  tried: Set<string>;
};
const editorTabs = new Map<string, EditorTab>();
let fitPage = false;
let paged = stored('pdfPageByPage', false);
let peerTab: EditorTab | undefined,
  editingRight = false;
let peerView: { tab: EditorTab; jump: (index: number) => void; dispose: () => void } | undefined;
const activeTab = () => editorTabs.get(selection('edit-pdf')[0]?.key);
const unsaved = (tab: EditorTab) => Boolean(tab.state && tab.state.pages !== tab.saved);
let sheetGeneration = 0;
const paintedPages = new WeakMap<HTMLCanvasElement, Page>();
let readerResize: ResizeObserver | undefined,
  readerFrame = 0;
let readerJump: { scroller: HTMLElement; top: number; index: number } | undefined;
const readerImages = new Map<string, string>();
const readerPending = new Map<string, Promise<string>>();
const urls = new Set<string>();
const templateCache = new Map<Route, string>();
const embedded = document.getElementById('embedded-screens');
const screenData: Record<string, string> = embedded?.textContent ? JSON.parse(embedded.textContent) : {};
const sample = !desktop && new URLSearchParams(location.search).has('sample');
const $ = <T extends HTMLElement = HTMLElement>(selector: string, scope: ParentNode = document) =>
  scope.querySelector<T>(canonicalAttribute(selector));
const $$ = <T extends HTMLElement = HTMLElement>(selector: string, scope: ParentNode = document) =>
  Array.from(scope.querySelectorAll<T>(canonicalAttribute(selector)));
const section = (label: string) => $('section[aria-label="' + label + '"]', main);
const label = (element: Element) => canonicalText(element).trim().replace(/\s+/g, ' ');
const buttons = (scope: ParentNode = main) => $$<HTMLButtonElement>('button', scope);

// Shared controls, dialogs and desktop commands

function button(text: string, scope: ParentNode = main): HTMLButtonElement | undefined {
  return buttons(scope).find(
    (b) => label(b) === text || (b.dataset.originalAriaLabel || b.getAttribute('aria-label')) === text,
  );
}
function leading(text: string, scope: ParentNode = main): HTMLButtonElement | undefined {
  return buttons(scope).find((b) => label(b).startsWith(text));
}
function click(element: HTMLElement | undefined | null, callback: () => void | Promise<void>): void {
  if (element)
    element.onclick = () => {
      void Promise.resolve()
        .then(callback)
        .catch((error) => notice(message(error), true));
    };
}
const action = (text: string, callback: () => void | Promise<void>, scope: ParentNode = main) =>
  click(button(text, scope), callback);
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
let toastTimer = 0;
function notice(text: string, error = false, output?: string): void {
  const toast = $('#toast')!;
  toast.replaceChildren();
  toast.hidden = false;
  toast.dataset.error = String(error);
  clearTimeout(toastTimer);
  if (output && desktop) {
    const control = document.createElement('button');
    control.textContent = tr(text) + ' · ' + tr('Open output folder');
    control.setAttribute('translate', 'no');
    control.onclick = () => void reveal(output).catch((e) => notice(message(e), true));
    const dismiss = document.createElement('button');
    dismiss.innerHTML = icon('close');
    dismiss.setAttribute('aria-label', 'Dismiss notification');
    dismiss.onclick = () => {
      toast.hidden = true;
    };
    toast.append(control, dismiss);
  } else {
    toast.textContent = text;
    toastTimer = window.setTimeout(
      () => {
        toast.hidden = true;
      },
      error ? 8000 : 3600,
    );
  }
}
function showDialog(
  title: string,
  body: string | HTMLElement,
  actions: [string, () => void | Promise<void>][],
  dismissLabel = 'Cancel',
): HTMLDialogElement {
  const dialog = document.createElement('dialog');
  dialog.className = 'app-dialog';
  const heading = document.createElement('h2');
  heading.textContent = title;
  const content = document.createElement('div');
  content.className = 'dialog-content';
  content.append(body);
  const buttons = document.createElement('div');
  buttons.className = 'dialog-buttons';
  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.textContent = dismissLabel;
  dismiss.onclick = () => dialog.close();
  buttons.append(dismiss);
  for (const [name, callback] of actions) {
    const control = document.createElement('button');
    control.type = 'button';
    control.textContent = name;
    control.className = 'primary';
    click(control, () => {
      dialog.close();
      return callback();
    });
    buttons.append(control);
  }
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.append(heading, content, buttons);
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

async function engineInventory() {
  const api = desktop!.core;
  const [engines, canInstall] = await Promise.all([
    api.invoke<string[]>('detect_engines'),
    api.invoke<boolean>('supports_component_install'),
  ]);
  return { engines, canInstall };
}
function updateComponentRows(scope: HTMLElement, engines: string[], canInstall: boolean): void {
  for (const row of $$('[data-component]', scope)) {
    row.hidden = !canInstall || engines.includes(row.dataset.component!);
  }
}
async function manageEngines(component?: string): Promise<void> {
  if (!desktop) {
    notice('Open Malafaty Desktop to view installed engines.');
    return;
  }
  const api = desktop.core;
  const view = main;
  const { engines, canInstall } = await engineInventory();
  if (!view.isConnected || $('.engine-dialog[open]')) return;
  const ar = settings.language === 'ar';
  const dialog = document.createElement('dialog');
  dialog.className = 'app-dialog pref-dialog engine-dialog';
  dialog.innerHTML =
    '<h2></h2><div class="dialog-content"></div><p role="status"></p><div class="dialog-buttons"><button class="primary"></button></div>';
  $('h2', dialog)!.textContent = ar ? 'أدوات التحويل' : 'Conversion tools';
  const content = $('.dialog-content', dialog)!;
  const status = $('p', dialog)!;
  const close = $('button', dialog)!;
  close.textContent = ar ? 'تم' : 'Done';
  close.onclick = () => dialog.close();
  let busy = false;
  dialog.oncancel = (event) => {
    if (busy) event.preventDefault();
  };
  dialog.onclose = () => dialog.remove();
  const list = document.createElement('p');
  const refresh = () => {
    list.textContent = engines.length
      ? (ar ? 'المثبتة — ' : 'Installed — ') + engines.join(', ')
      : tr('No optional engines detected.');
    updateComponentRows(view, engines, canInstall);
  };
  refresh();
  content.append(list);
  if (canInstall)
    for (const [id, name, formats] of [
      ['pandoc', 'Pandoc', 'Markdown, HTML, DOCX · 42 MiB'],
      ['magick', 'ImageMagick', 'SVG, AVIF · 12 MiB'],
    ]) {
      if (engines.includes(name) || (component && component !== id)) continue;
      const row = document.createElement('p');
      const install = document.createElement('button');
      install.className = 'inline-button';
      install.textContent = (ar ? 'تنزيل وتثبيت ' : 'Download and install ') + name;
      row.append(install, document.createElement('br'), formats);
      content.append(row);
      install.onclick = async () => {
        if (busy) return;
        busy = true;
        buttons(dialog).forEach((b) => (b.disabled = true));
        status.textContent = (ar ? 'جارٍ تنزيل وتثبيت ' : 'Downloading and installing ') + name + '…';
        try {
          await api.invoke('install_component', { component: id });
          row.remove();
          engines.push(name);
          refresh();
          status.textContent = name + (ar ? ' جاهز.' : ' is ready.');
        } catch (error) {
          status.textContent = message(error);
        } finally {
          busy = false;
          buttons(dialog).forEach((b) => (b.disabled = false));
        }
      };
    }
  document.body.append(dialog);
  dialog.showModal();
}

async function announceUpdate(manual = false): Promise<void> {
  if (!desktop) {
    if (manual) notice('Open Malafaty Desktop to check for updates.');
    return;
  }
  const api = desktop.core;
  try {
    const update = await api.invoke<{ version: string; url: string } | null>('check_update');
    if (update)
      showDialog(
        'Malafaty ' + update.version + ' is available',
        'Download the new version from GitHub when you’re ready.',
        [['Download update', () => api.invoke<void>('open_update', { url: update.url })]],
        'Later',
      );
    else if (manual) notice('No newer release found.');
  } catch {
    if (manual) notice('Could not check for updates. Try again when online.', true);
  }
}
async function handleShellLaunches(): Promise<boolean> {
  if (!desktop) return false;
  const launches = (await desktop.core.invoke<ShellLaunch[]>('take_launches')) || [];
  for (const launch of launches) {
    const files = launch.files.map(fromPath);
    if (!files.length) continue;
    if (launch.convert || files.some((file) => ext(file.name) !== 'pdf')) rememberFiles(files);
    if (launch.convert && launch.target && Object.hasOwn(targets, launch.target)) {
      const parents = files.map((file) => file.path?.replace(/[^\\/]+$/, ''));
      const sameFolder = parents.length && parents.every((folder) => folder === parents[0]);
      go('queue');
      addJob(
        {
          id: jobId(),
          operation: 'convert',
          files,
          target: launch.target,
          folder: settings.folder || (sameFolder ? parents[0] : undefined),
          name: settings.naming,
          quality: 85,
          preset: 'word-editable',
        },
        'convert',
      );
    } else if (!launch.convert && files.every((file) => ext(file.name) === 'pdf')) {
      transfer('edit-pdf', files);
    } else {
      if (launch.convert) targetFormat = files.every((file) => isImage(file.name)) ? 'pdf' : 'docx';
      transfer('convert', files);
    }
  }
  return launches.some((launch) => launch.files.length > 0);
}
function setVisible(element: HTMLElement | null, visible: boolean): void {
  element?.classList.toggle('hidden', !visible);
}
function empty(text: string): string {
  return '<div class="route-empty">' + escape(text) + '</div>';
}
function quick(text: string, glyph?: string, attr = ''): string {
  return (
    '<button type="button" class="inline-button" ' +
    attr +
    '>' +
    (glyph ? icon(glyph) : '') +
    escape(text) +
    '</button>'
  );
}
const quitOnClose = !!desktop && navigator.platform.startsWith('Linux');
let trayLanguage: string | undefined;
async function syncTray(): Promise<void> {
  if (!desktop || trayLanguage === settings.language) return;
  trayLanguage = settings.language;
  try {
    await desktop.core.invoke('configure_tray', { arabic: settings.language === 'ar' });
  } catch (error) {
    trayLanguage = undefined;
    console.warn('Tray unavailable', error);
    notice('The system tray is unavailable. Malafaty will minimize to the taskbar.');
  }
}
async function requestQuit(): Promise<void> {
  if (!desktop) return;
  activeText?.finish();
  const api = desktop.core;
  const quit = () => api.invoke<void>('quit_application');
  const dirty = Array.from(editorTabs.values()).some(unsaved);
  if (active || history.some((job) => job.state === 'queued') || editorSaving || dirty || pendingMarkup) {
    await api.invoke('show_main_window');
    if (!document.querySelector('dialog[open][data-quit]')) {
      showDialog(
        'Quit Malafaty',
        dirty ? 'Discard unsaved PDF changes and quit?' : 'Work is still in progress. Quit anyway?',
        [['Quit Malafaty', quit]],
      ).dataset.quit = '';
    }
    return;
  }
  await quit();
}
let nativeBorderless = false;
function settingsChanged(): void {
  document.documentElement.dataset.theme =
    settings.theme === 'system'
      ? matchMedia('(prefers-color-scheme: light)').matches
        ? 'light'
        : 'dark'
      : settings.theme;
  document.documentElement.dataset.palette = settings.palette;
  document.documentElement.toggleAttribute('data-borderless', settings.borderless);
  document.documentElement.dataset.material = settings.material;
  if (main?.matches('.preferences,.about')) updateLandscapes();
  if (desktop && nativeBorderless !== settings.borderless) {
    nativeBorderless = settings.borderless;
    void desktop.core
      .invoke('set_borderless', { enabled: nativeBorderless })
      .catch((error) => notice(message(error), true));
  }
  setLanguage(settings.language);
  store('settings', settings);
  if (trayLanguage !== undefined) void syncTray();
}
function languagePicker(): HTMLSelectElement {
  const select = document.createElement('select');
  select.className = 'field';
  select.translate = false;
  select.add(new Option('English', 'en'));
  select.add(new Option('العربية', 'ar'));
  select.value = settings.language === 'ar' ? 'ar' : 'en';
  select.onchange = () => {
    settings.language = select.value;
    settingsChanged();
    document.title = tr(routes[current][0]) + ' · Malafaty';
  };
  return select;
}
async function welcome(): Promise<void> {
  const steps = [
    {
      tab: 'Welcome',
      title: 'Welcome to Malafaty',
      text: 'Convert files, edit and organize PDFs, and extract text from scans in one app.',
      links: [
        ['code', 'Open source', 'Malafaty’s source code is available under the MIT License.'],
        [
          'shield_plus',
          'Fully offline tools',
          'Your files stay on this device. Conversion, PDF editing, and OCR work offline.',
        ],
      ],
    },
    {
      tab: 'PDF Tools',
      title: 'Work with PDFs',
      text: 'Choose All tools to see every PDF tool.',
      links: [
        ['edit_document', 'Edit PDF', 'Choose a tool on the right or press F11 for Reading mode.'],
        ['sign_pdf', 'Sign PDF', 'Draw, type, or import a signature and click where it belongs.'],
        [
          'view_agenda',
          'Organize and prepare',
          'Reorder pages, fill forms, add bookmarks, or crop a document.',
        ],
      ],
    },
    {
      tab: 'Convert & Batch',
      title: 'Convert one file or a batch',
      text: 'Drag files into Malafaty or browse for them.',
      links: [
        ['sync_alt', 'File Converter', 'Pick an output format and convert your selected files.'],
        ['batch_tools', 'Batch Tools', 'Resize, compress, or convert several images together.'],
        ['queue', 'Conversion Queue & History', 'Check progress and open the finished files from the queue.'],
      ],
    },
    {
      tab: 'Shortcuts',
      title: 'Find tools and keep work running',
      text: 'Press Ctrl+K to find a tool or recent file.',
      links: [
        ['settings', 'Settings', 'Change the app language, theme, and output folder.'],
        [
          'minimize',
          'Keep Malafaty running',
          quitOnClose
            ? 'Minimize to keep working in the background. Closing the window quits Malafaty.'
            : 'Closing the window keeps Malafaty running in the background. Use Quit Malafaty to exit.',
        ],
      ],
    },
  ] as const;
  const dialog = document.createElement('dialog');
  dialog.className = 'app-dialog welcome-dialog';
  dialog.setAttribute('aria-labelledby', 'welcome-title');
  dialog.innerHTML =
    '<div class="welcome-art">' +
    coast(1) +
    '</div>' +
    '<div class="welcome-tabs" role="tablist" aria-label="Welcome tour">' +
    steps
      .map(
        (step, i) =>
          '<button type="button" role="tab" aria-controls="welcome-panel" id="welcome-tab-' +
          i +
          '">' +
          step.tab +
          '</button>',
      )
      .join('') +
    '</div>' +
    '<section id="welcome-panel" role="tabpanel"></section>' +
    '<div class="welcome-actions"><label><span>App language</span> </label><div><button type="button" class="inline-button" data-tour-skip>Skip tour</button><button type="button" class="inline-button" data-tour-back>Back</button>' +
    '<button type="button" class="primary" data-tour-next></button></div></div>' +
    '<div class="welcome-confetti" aria-hidden="true"></div>';
  $('label', dialog)!.append(languagePicker());
  const tabs = $$<HTMLButtonElement>('[role=tab]', dialog);
  const panel = $('#welcome-panel', dialog)!,
    next = $<HTMLButtonElement>('[data-tour-next]', dialog)!,
    back = $<HTMLButtonElement>('[data-tour-back]', dialog)!;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let index = 0;
  function tourPage(page: number) {
    const direction = page >= index ? 1 : -1;
    index = page;
    const step = steps[index];
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
    });
    panel.setAttribute('aria-labelledby', tabs[index].id);
    panel.innerHTML =
      '<h1 id="welcome-title">' +
      step.title +
      '</h1><p>' +
      step.text +
      '</p><ul class="welcome-features">' +
      step.links
        .map(
          ([glyph, title, text]) =>
            '<li>' + icon(glyph) + '<div><strong>' + title + '</strong><p>' + text + '</p></div></li>',
        )
        .join('') +
      '</ul>';
    back.disabled = index === 0;
    next.textContent = index === steps.length - 1 ? 'Finish' : 'Next';
    localize(dialog);
    if (!reduced.matches) {
      panel.animate(
        [
          { opacity: 0, transform: 'translateX(' + 16 * direction + 'px)' },
          { opacity: 1, transform: 'translateX(0)' },
        ],
        { duration: 240, easing: 'ease-out' },
      );
      [...panel.querySelectorAll('li')].forEach((item, i) =>
        item.animate(
          [
            { opacity: 0, transform: 'translateY(8px)' },
            { opacity: 1, transform: 'translateY(0)' },
          ],
          { duration: 220, delay: 40 + i * 45, fill: 'backwards', easing: 'ease-out' },
        ),
      );
    }
  }
  tabs.forEach((tab, i) => {
    tab.onclick = () => tourPage(i);
    tab.onkeydown = (event) => {
      const value =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? tabs.length - 1
            : event.key === 'ArrowRight'
              ? (i + 1) % tabs.length
              : event.key === 'ArrowLeft'
                ? (i + tabs.length - 1) % tabs.length
                : -1;
      if (value < 0) return;
      event.preventDefault();
      tourPage(value);
      tabs[value].focus();
    };
  });
  back.onclick = () => tourPage(index - 1);
  document.body.append(dialog);
  tourPage(0);
  dialog.oncancel = (event) => {
    event.preventDefault();
    $('[data-tour-skip]', dialog)?.click();
  };
  dialog.showModal();
  await new Promise<void>((resolve) => {
    click($('[data-tour-skip]', dialog), () => {
      store('welcomed', true);
      dialog.close();
      dialog.remove();
      resolve();
    });
    click(next, async () => {
      if (index + 1 < steps.length) {
        tourPage(index + 1);
        return;
      }
      for (const control of buttons(dialog)) control.disabled = true;
      dialog.querySelector('select')!.disabled = true;
      store('welcomed', true);
      if (!reduced.matches) {
        const particles = $('.welcome-confetti', dialog)!;
        const colors = ['#ff72b2', '#ffc65b', '#7aefba', '#66b9ff', '#b696ff', '#f7f8fd'];
        for (let i = 0; i < 64; i++) {
          const piece = document.createElement('i');
          const angle = (2 * Math.PI * i) / 64,
            distance = 120 + Math.random() * 260;
          piece.style.setProperty('--x', Math.cos(angle) * distance + 'px');
          piece.style.setProperty('--y', Math.sin(angle) * distance - 80 + 'px');
          piece.style.setProperty('--spin', (Math.random() - 0.5) * 1200 + 'deg');
          piece.style.setProperty('--delay', Math.random() * 110 + 'ms');
          piece.style.background = colors[i % colors.length];
          particles.append(piece);
        }
        await new Promise((done) => setTimeout(done, 1000));
      }
      dialog.close();
      dialog.remove();
      resolve();
    });
  });
}
const selection = (view = current) => staged.get(view) || [];

// Navigation and file transfers between workspaces

function go(key: string): void {
  if (current === 'convert' && (key === 'convert' || shortcuts[key])) {
    if (shortcuts[key]) targetFormat = shortcuts[key].target;
  }
  if (location.hash.slice(1) === key) {
    void render().catch((e) => notice(message(e), true));
    return;
  }
  location.hash = key;
}
function transfer(view: Route, files: LocalFile[], to: string = view): void {
  if (view === 'edit-pdf' && files.length) {
    openDocuments(files);
    return;
  }
  if (files.length) staged.set(view, files.slice());
  previewIndex = 0;
  go(to);
}
async function choose(folder = false): Promise<void> {
  if (desktop) {
    const paths = await desktop.core.invoke<string[]>('choose_input', {
      folder,
      extensions: current === 'edit-pdf' ? ['pdf'] : extensions,
    });
    if (paths.length) await ingest(paths.map(fromPath));
  } else $(folder ? '#folder-input' : '#file-input')?.click();
}
async function chooseFolder(): Promise<void> {
  if (!desktop) {
    notice('The browser saves converted files to its download location.');
    return;
  }
  const result = await desktop.core.invoke<string | null>('choose_folder');
  if (result) {
    settings.folder = result;
    settingsChanged();
    $$<HTMLInputElement>('input[data-output-folder]', main).forEach((input) => {
      input.value = result;
      input.title = result;
    });
  }
}
// File pickers, drops and operating system launches share one recent-file list.
// Older versions recorded PDFs directly in recents. Imports in a mixed folder
// can now stay in Recent files without being shown as opened documents.
function openedPdf(entry: Recent): boolean {
  return ext(entry.name) === 'pdf' && entry.pdfOpened !== false;
}
function confirmPdfOpen(key: string): void {
  const item = recent.find((entry) => entry.key === key);
  if (item?.pdfOpened !== false) return;
  item.pdfOpened = true;
  store('recent', recent);
  if (current === 'home') renderRecent();
}
function rememberFiles(files: LocalFile[], openPdfs = false): void {
  const next = new Map<string, Recent>();
  const date = Date.now();
  for (const file of files) {
    if (next.size === 75) break;
    if (file.file) recentFiles.set(file.key, file);
    const pdfOpened =
      ext(file.name) === 'pdf'
        ? openPdfs || recent.some((item) => item.key === file.key && openedPdf(item))
        : undefined;
    next.set(file.key, {
      key: file.key,
      name: file.name,
      path: file.path,
      size: file.file?.size,
      date,
      pdfOpened,
    });
  }
  for (const entry of recent) {
    if (next.size === 75) break;
    if (!next.has(entry.key)) next.set(entry.key, entry);
  }
  for (const key of recentFiles.keys()) if (!next.has(key)) recentFiles.delete(key);
  recent = Array.from(next.values());
  store('recent', recent);
}
async function ingest(items: LocalFile[]): Promise<void> {
  const view = current;
  const valid = items.filter((item) => accepts(item.name));
  const pdfOnly =
    extraPdfRoute(view) ||
    ['edit-pdf', 'organize-pages', 'split-pdf', 'merge-pdf', 'compress-pdf', 'protect-pdf'].includes(view);
  const allowed = valid.filter((item) =>
    pdfOnly
      ? ext(item.name) === 'pdf'
      : view === 'batch'
        ? isImage(item.name)
        : view === 'ocr-pdf'
          ? isImage(item.name) || ext(item.name) === 'pdf'
          : view === 'markdown'
            ? ['md', 'markdown', 'txt'].includes(ext(item.name))
            : true,
  );
  if (!allowed.length) {
    notice(
      pdfOnly
        ? 'Choose a PDF file.'
        : view === 'batch'
          ? 'Choose an image file.'
          : 'No supported files were selected.',
      true,
    );
    return;
  }
  if (allowed.length < items.length)
    notice('Imported ' + allowed.length + ' supported file' + (allowed.length === 1 ? '' : 's') + '.');
  if (
    view === 'edit-pdf' ||
    (['home', 'tools', 'recent', 'import', 'queue', 'about', 'settings'].includes(view) &&
      allowed.every((file) => ext(file.name) === 'pdf'))
  ) {
    openDocuments(allowed);
    return;
  }
  rememberFiles(allowed, pdfOnly || view === 'ocr-pdf' || view === 'convert');
  if (['tools', 'recent', 'queue', 'about', 'settings'].includes(view)) {
    transfer('import', allowed);
    return;
  }
  if (view === 'markdown') {
    const file = allowed[0];
    draft = file.file
      ? await file.file.text()
      : await desktop!.core.invoke<string>('read_text', { path: file.path });
    updateMarkdown();
  } else {
    const single =
      extraPdfRoute(view) || ['split-pdf', 'organize-pages', 'protect-pdf', 'ocr-pdf'].includes(view);
    const merged = single
      ? allowed.slice(0, 1)
      : [...new Map([...selection(view), ...allowed].map((file) => [file.key, file])).values()];
    if (single && pdfLoadError && pdfSource === view + '|' + merged[0].key) pdfSource = '';
    staged.set(view, merged);
    previewIndex = 0;
    refreshFiles();
  }
}
async function loadTemplate(view: Route): Promise<string> {
  if (extraPdfRoute(view)) {
    const [title, glyph] = routes[view];
    return (
      '<main class="tool extra-tool"><section class="toolhead"><div class="line">' +
      icon(glyph) +
      '<h1>' +
      title +
      '</h1><p data-extra-file></p></div>' +
      quick('Open PDF', 'upload_file', 'data-extra-open') +
      '</section><div class="split"><section class="viewer"><button class="drop-target" data-browse>' +
      icon(glyph) +
      '<strong>' +
      title +
      '</strong><span>Drop a PDF here or browse</span></button><div class="document-media" data-pdf-preview hidden></div>' +
      '<div class="preview-foot line" hidden>' +
      quick('Previous page', 'chevron_left', 'data-prev') +
      '<bdi data-position></bdi>' +
      quick('Next page', 'chevron_right', 'data-next') +
      '</div></section>' +
      '<aside class="inspector"><div class="controls" data-extra-form></div></aside></div></main>'
    );
  }
  if (screenData[view]) return screenData[view];
  const cached = templateCache.get(view);
  if (cached) return cached;
  const response = await fetch('./screens/' + view + '.html');
  if (!response.ok) throw new Error('Could not load ' + routes[view][0] + '.');
  const html = await response.text();
  templateCache.set(view, html);
  return html;
}

// Persistent window controls and search

function setupShell(): void {
  // Use the same transfer path for the dock, bookshelf, library and tool search.
  root.addEventListener('click', (event) => {
    if (
      !(event.target instanceof Element) ||
      event.defaultPrevented ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;
    const anchor = event.target.closest<HTMLAnchorElement>('.dock a,.book-link[href],.tiles a');
    if (!anchor || !['home', 'tools', 'import'].includes(current)) return;
    event.preventDefault();
    openTool(anchor.hash.slice(1));
  });
  click(button('Back', root), () => historyBack(-1));
  click(button('Forward', root), () => historyBack(1));
  click($('#command-palette-trigger'), () => openPalette());
  click($('[data-title-queue]'), () => go('queue'));
  action('Settings', () => go('settings'), root);
  action('About Malafaty', () => go('about'), root);
  const paletteInput = $<HTMLInputElement>('#palette-input')!;
  paletteInput.setAttribute('aria-label', 'Search tools and recent files');
  paletteInput.oninput = () => {
    paletteIndex = 0;
    populatePalette();
  };
  palette.onclick = (e) => {
    if (e.target === palette) closePalette();
  };
  click(button('ESC', palette), closePalette);
  const win = desktop?.window.getCurrentWindow();
  if (win && quitOnClose) {
    const close = $('[data-window="close"]', root)!;
    close.title = 'Quit Malafaty';
    close.setAttribute('aria-label', close.title);
    // Window-manager actions such as Alt+F4 need the same unsaved-work check as X.
    void win
      .onCloseRequested((event) => {
        event.preventDefault();
        void requestQuit().catch((error) => notice(message(error), true));
      })
      .catch((error) => notice(message(error), true));
  }
  for (const control of $$<HTMLButtonElement>('[data-window]', root)) {
    control.disabled = !win;
    click(control, async () => {
      if (!win || !desktop) return;
      switch (control.dataset.window) {
        case 'minimize':
          if (settings.minimizeToTray) await desktop.core.invoke('minimize_to_tray');
          else await win.minimize();
          break;
        case 'maximize':
          await win.toggleMaximize();
          break;
        case 'close':
          if (quitOnClose) await requestQuit();
          else await win.close();
          break;
      }
    });
  }
  $('header')?.setAttribute('data-tauri-drag-region', '');
  if (win)
    void win
      .onDragDropEvent((event) => {
        const { type, paths } = event.payload;
        const drop = $('#quick-import-zone') || main;
        drop?.toggleAttribute('data-drop-active', type === 'over' || type === 'enter');
        if (type === 'drop' && paths) void ingest(paths.map(fromPath)).catch((e) => notice(message(e), true));
      })
      .catch((e) => notice(message(e), true));
}
let trail = ['home'],
  trailIndex = 0,
  skipTrail = false;
function historyBack(offset: number): void {
  const next = trailIndex + offset;
  if (next < 0 || next >= trail.length) return;
  trailIndex = next;
  skipTrail = true;
  location.hash = trail[next];
}
function updateHistoryNav(): void {
  const back = button('Back', root),
    forward = button('Forward', root);
  if (back) back.disabled = trailIndex === 0;
  if (forward) forward.disabled = trailIndex === trail.length - 1;
}
function openPalette(query = ''): void {
  if (palette.open || document.querySelector('dialog[open]')) return;
  paletteIndex = 0;
  const input = $<HTMLInputElement>('#palette-input')!;
  input.value = query;
  populatePalette();
  palette.showModal();
  input.focus();
}
function closePalette(): void {
  palette.close();
}
function populatePalette(): void {
  const query = $<HTMLInputElement>('#palette-input')!.value.toLowerCase().trim();
  const routeEntries = Object.entries(routes).map(([key, [title, glyph]]) => ({ key, title, glyph }));
  const convertEntries = Object.entries(shortcuts).map(([key, entry]) => ({
    key,
    title: entry.name,
    glyph: entry.icons[1],
  }));
  const fileEntries = recent.map((file) => ({
    key: 'file:' + file.key,
    title: file.name,
    glyph: fileIcon(file.name)[0],
  }));
  const matches = (entry: { title: string; key: string }) =>
    !query ||
    [entry.title, tr(entry.title), entry.key.replaceAll('-', ' ')].some((text) =>
      text.toLowerCase().includes(query),
    );
  const list = $('#palette-results', palette)!;
  const groups = [
    ['Quick Actions', [...routeEntries, ...convertEntries].filter(matches)],
    ['Recent Local Files', fileEntries.filter(matches).slice(0, 8)],
  ] as const;
  let index = 0;
  list.innerHTML =
    groups
      .map(([title, entries]) =>
        entries.length
          ? '<div class="px-2 py-1 text-label-sm text-dark-on-surface-variant">' +
            title +
            '</div>' +
            entries
              .map(
                (entry) =>
                  '<button type="button" data-picked="' +
                  (index++ === paletteIndex) +
                  '" data-command="' +
                  escape(entry.key) +
                  '" class="palette-item w-full flex items-center gap-2.5 px-3 py-2 rounded hover:bg-dark-surface-hover text-left">' +
                  (Object.hasOwn(shortcuts, entry.key) ? conversionIcons(entry.key) : icon(entry.glyph)) +
                  '<span' +
                  (entry.key.startsWith('file:')
                    ? ' translate="no" dir="auto"'
                    : Object.hasOwn(shortcuts, entry.key)
                      ? ' class="conversion-name"'
                      : '') +
                  '>' +
                  escape(entry.title) +
                  '</span></button>',
              )
              .join('')
          : '',
      )
      .join('') || empty('No matching tools or files.');
  $$<HTMLButtonElement>('[data-command]', list).forEach((el) =>
    click(el, () => {
      closePalette();
      const key = el.dataset.command!;
      if (key.startsWith('file:')) openRecent(key.slice(5));
      else openTool(key);
    }),
  );
}
function keybindings(event: KeyboardEvent): void {
  if ((event.ctrlKey || event.metaKey) && (event.code === 'KeyK' || event.key.toLowerCase() === 'k')) {
    event.preventDefault();
    if (palette.open) closePalette();
    else openPalette();
  } else if (palette.open) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closePalette();
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const items = $$('[data-command]', palette);
      const count = items.length;
      if (count) paletteIndex = (paletteIndex + (event.key === 'ArrowDown' ? 1 : -1) + count) % count;
      items.forEach((item, index) => {
        item.dataset.picked = String(index === paletteIndex);
      });
      items[paletteIndex]?.scrollIntoView({ block: 'nearest' });
    }
    if (event.key === 'Enter' && event.target === $('#palette-input')) {
      event.preventDefault();
      $$('[data-command]', palette)[paletteIndex]?.click();
    }
    if (event.key === 'Tab') {
      const focusable = $$<HTMLElement>('input,button', palette);
      const offset = event.shiftKey ? -1 : 1;
      const currentIndex = focusable.indexOf(document.activeElement as HTMLElement);
      event.preventDefault();
      focusable[(currentIndex + offset + focusable.length) % focusable.length]?.focus();
    }
  } else if (current === 'edit-pdf' && !document.querySelector('dialog[open]') && editorShortcut(event)) {
    event.preventDefault();
  } else if (
    (current === 'edit-pdf' || current === 'organize-pages') &&
    (event.ctrlKey || event.metaKey) &&
    !document.querySelector('dialog[open]') &&
    !(
      event.target instanceof HTMLElement &&
      event.target.closest('input,textarea,select,dialog,[contenteditable]')
    )
  ) {
    if (event.altKey || event.isComposing) return;
    const key = event.key.toLowerCase();
    // Prefer the character on this layout. Fall back to the physical key for non-Latin layouts.
    const command = /^[a-z]$/.test(key)
      ? key
      : event.code === 'KeyZ'
        ? 'z'
        : event.code === 'KeyY'
          ? 'y'
          : '';
    if (command === 'z' || command === 'y') {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) restoreEditorStep(command === 'y' || event.shiftKey);
    }
  }
}
async function render(): Promise<void> {
  const id = ++renderId;
  const key = location.hash.slice(1) || 'home';
  previewIndex = 0;
  const view = Object.hasOwn(shortcuts, key)
    ? shortcuts[key].route
    : key === 'sign-pdf'
      ? 'edit-pdf'
      : Object.hasOwn(aliases, key)
        ? aliases[key]
        : Object.hasOwn(routes, key)
          ? (key as Route)
          : 'home';
  const html = await loadTemplate(view);
  if (current === 'edit-pdf' && pendingMarkup) await pendingMarkup;
  if (id !== renderId) return;
  activeText?.finish();
  activeStroke?.cancel();
  if (current === 'edit-pdf') {
    readerLayout?.dispose();
    readerLayout = undefined;
    quickTools = undefined;
    rememberEditor();
    detachPeer();
    cancelAnimationFrame(readerFrame);
    window.clearTimeout(scanTimer);
    readerJump = undefined;
    editorControls.clear();
    pdfInfoId++;
    pdfSource = '';
  }
  readerResize?.disconnect();
  pageThumbnails?.disconnect();
  if (!skipTrail && key !== trail[trailIndex]) {
    trail = trail.slice(0, trailIndex + 1);
    trail.push(key);
    trailIndex++;
  }
  skipTrail = false;
  updateHistoryNav();
  if (view !== current && $('#toast button')) $('#toast')!.hidden = true;
  current = view;
  requestedTarget = shortcuts[key]?.target || '';
  if (requestedTarget) targetFormat = requestedTarget;
  document.title = tr(routes[view][0]) + ' · Malafaty';
  for (const url of urls) URL.revokeObjectURL(url);
  urls.clear();
  const workspace = $('#workspace')!;
  workspace.innerHTML = html;
  main = $('main', workspace)!;
  main.setAttribute('aria-label', routes[view][0]);
  main.dataset.view = view;
  const sectionKey =
    view === 'recent'
      ? 'home'
      : (
            ['home', 'convert', 'batch', 'edit-pdf', 'import', 'queue', 'settings', 'about'] as string[]
          ).includes(view)
        ? view
        : 'tools';
  for (const a of $$('.dock a')) {
    if (a.getAttribute('href') === '#' + sectionKey) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  for (const [name, selector] of Object.entries({
    settings: '[aria-label="Settings"]',
    about: '[aria-label="About Malafaty"]',
    queue: '[data-title-queue]',
  }))
    $(selector, $('header')!)?.toggleAttribute('data-active', name === view);
  if (id > 1) main.scrollTop = 0;
  bindView(view);
  hydrateIcons(main);
  refreshFiles();
  localize(main);
}
async function bootstrap(): Promise<void> {
  root = $('#root')!;
  if (screenData.shell) root.innerHTML = screenData.shell;
  else {
    const response = await fetch('./screens/shell.html');
    if (!response.ok) throw new Error('Could not load the app shell.');
    root.innerHTML = await response.text();
  }
  palette = $<HTMLDialogElement>('#command-palette')!;
  document.body.append(palette);
  setupShell();
  hydrateIcons(root);
  hydrateIcons(palette);
  const fileInput = $<HTMLInputElement>('#file-input')!,
    folderInput = $<HTMLInputElement>('#folder-input')!;
  fileInput.accept = extensions.map((x) => '.' + x).join(',');
  for (const input of [fileInput, folderInput])
    input.onchange = () => {
      const items = Array.from(input.files || [], fromFile);
      input.value = '';
      if (items.length) void ingest(items).catch((e) => notice(message(e), true));
    };
  const workspace = $('#workspace')!;
  workspace.ondragover = (event) => {
    if (event.dataTransfer?.types.includes('Files')) {
      event.preventDefault();
      ($('#quick-import-zone') || main)?.setAttribute('data-drop-active', '');
    }
  };
  workspace.ondragleave = (event) => {
    if (!(event.relatedTarget instanceof Node) || !workspace.contains(event.relatedTarget))
      ($('#quick-import-zone') || main)?.removeAttribute('data-drop-active');
  };
  workspace.ondrop = (event) => {
    event.preventDefault();
    ($('#quick-import-zone') || main)?.removeAttribute('data-drop-active');
    if (!desktop && event.dataTransfer?.files.length)
      void ingest(Array.from(event.dataTransfer.files, fromFile)).catch((e) => notice(message(e), true));
  };
  window.addEventListener('hashchange', () => {
    void render().catch((e) => notice(message(e), true));
  });
  window.addEventListener('keydown', keybindings, true);
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', settingsChanged);
  settingsChanged();
  updateQueueCount();
  await render();
  root.removeAttribute('aria-busy');
  let openedFromShell = false;
  if (desktop) {
    await desktop.event?.listen('malafaty://quit-requested', () => {
      void requestQuit().catch((error) => notice(message(error), true));
    });
    void syncTray();
    await desktop.event?.listen('malafaty://launch', () => {
      void handleShellLaunches().catch((e) => notice(message(e), true));
    });
    openedFromShell = await handleShellLaunches().catch((e) => {
      notice(message(e), true);
      return false;
    });
  }
  if (!sample && !openedFromShell && !stored('welcomed', false)) await welcome();
  if (desktop) void announceUpdate();
}
void bootstrap().catch((e) => notice(message(e), true));

function bindView(view: Route): void {
  click($('[data-browse]', main), () => choose());
  if (view === 'import' || view === 'batch') action('Import Folder', () => choose(true));
  if (view === 'home') bindHome();
  if (view === 'tools') bindLibrary();
  if (view === 'recent') bindRecent();
  if (view === 'convert') bindConverter();
  if (view === 'settings') bindSettings();
  if (view === 'queue') bindQueue();
  if (view === 'import') bindImport();
  if (view === 'batch') bindBatch();
  if (view === 'markdown') bindMarkdown();
  if (view === 'about') bindAbout();
  if (['merge-pdf', 'split-pdf', 'compress-pdf', 'protect-pdf', 'organize-pages'].includes(view))
    bindPdfTool(view);
  if (view === 'edit-pdf') bindEditor();
  if (view === 'ocr-pdf') bindOcr();
  if (extraPdfRoute(view)) {
    click($('[data-extra-open]', main), () => choose());
    main.addEventListener('click', (event) => {
      if (event.target instanceof Element && event.target.closest('[data-pdf-action=bookmarks]'))
        transfer('pdf-bookmarks', selection());
    });
  }
}

// Home, tool library and recent files

function tiles(tools: Route[]): string {
  return tools
    .map((key) => {
      const [title, glyph] = routes[key];
      return (
        '<a href="#' +
        key +
        '" title="' +
        title +
        '" aria-label="' +
        title +
        '">' +
        icon(glyph) +
        '<span>' +
        (shortNames[key] || title) +
        '</span></a>'
      );
    })
    .join('');
}
function bindLibrary(): void {
  const groups = $('[data-groups]', main)!;
  groups.innerHTML = toolGroups
    .map(
      ([name, tools]) =>
        '<section><h2>' + name + '</h2><div class="tiles">' + tiles(tools) + '</div></section>',
    )
    .join('');
  const input = $<HTMLInputElement>('#library-filter', main)!;
  input.oninput = () => {
    const query = input.value.trim().toLowerCase();
    for (const group of $$('section', groups)) {
      for (const link of $$<HTMLAnchorElement>('a', group)) {
        const key = link.hash.slice(1) as Route;
        const title = routes[key][0];
        link.hidden = ![title, tr(title), label(link), tr(label(link)), key.replaceAll('-', ' ')].some((s) =>
          s.toLowerCase().includes(query),
        );
      }
      group.hidden = !$('a:not([hidden])', group);
    }
    $('.route-empty', main)!.hidden = !!$('section:not([hidden])', groups);
  };
  input.onkeydown = (e) => {
    if (e.key === 'Enter') $('a:not([hidden])', groups)?.click();
  };
}
function openTool(key: string): void {
  const source =
    current === 'import' ? selection() : current === 'home' || current === 'tools' ? selection('home') : [];
  if (!source.length) {
    go(key);
    return;
  }
  if (Object.hasOwn(shortcuts, key)) {
    transfer('convert', source, key);
    return;
  }
  if (key === 'convert' || key === 'import') {
    transfer(key, source);
    return;
  }
  if (key === 'batch') {
    transfer(
      key,
      source.filter((file) => isImage(file.name)),
    );
    return;
  }
  if (key === 'ocr-pdf') {
    transfer(key, source.filter((file) => isImage(file.name) || ext(file.name) === 'pdf').slice(0, 1));
    return;
  }
  const pdfs = source.filter((file) => ext(file.name) === 'pdf');
  if (pdfs.length && key === 'sign-pdf') {
    openDocuments(pdfs, true);
    return;
  }
  if (extraPdfRoute(key) || key === 'organize-pages' || key === 'split-pdf' || key === 'protect-pdf') {
    transfer(key, pdfs.slice(0, 1));
    return;
  }
  if (key === 'merge-pdf' || key === 'edit-pdf' || key === 'compress-pdf') {
    transfer(key, pdfs);
    return;
  }
  go(key);
}
function bindHome(): void {
  action('Browse Files', () => choose());
  action('Import Folder', () => choose(true));
  action('Customize', openPinEditor);
  $('.tiles', main)!.innerHTML = tiles([
    'edit-pdf',
    'merge-pdf',
    'compress-pdf',
    'pdf-contents',
    'sign-pdf',
    'ocr-pdf',
  ]);
  syncPins();
  action('Dismiss import', () => {
    staged.delete('home');
    refreshFiles();
  });
  action('Open Workspace', () => transfer('convert', selection('home')));
}
function bindRecent(): void {
  const filter = $<HTMLInputElement>('#recent-search', main)!;
  filter.value = filterText;
  filter.oninput = () => {
    filterText = filter.value;
    renderRecent();
  };
  const categories = ['all', 'pdf', 'doc', 'image'];
  $$<HTMLButtonElement>('[role=tab]', main).forEach((tab, index) => {
    if (categories[index] === filterRecent) selectTab(tab);
    click(tab, () => {
      filterRecent = categories[index];
      selectTab(tab);
      renderRecent();
    });
  });
  action('List view', () => {
    recentGrid = false;
    renderRecent();
  });
  action('Grid view', () => {
    recentGrid = true;
    renderRecent();
  });
}
function conversionIcons(key: string): string {
  const [source, destination] = shortcuts[key].icons;
  const glyph = (name: string) => '<span data-format="' + name + '">' + icon(name) + '</span>';
  return (
    '<span class="flow-icons" aria-hidden="true">' +
    glyph(source) +
    icon('arrow_forward') +
    glyph(destination) +
    '</span>'
  );
}
function syncPins(): void {
  const flows = $('.flows', main);
  if (!flows) return;
  flows.innerHTML =
    pins
      .map(
        (key) =>
          '<div><button class="flow" data-flow="' +
          key +
          '">' +
          conversionIcons(key) +
          '<bdi class="conversion-name">' +
          shortcuts[key].name +
          '</bdi></button>' +
          '<button class="unpin" data-unpin="' +
          key +
          '" title="Unpin" aria-label="' +
          tr('Unpin') +
          ' ' +
          shortcuts[key].name +
          '">' +
          icon('close') +
          '</button></div>',
      )
      .join('') || quick('Add Conversion', 'add');
  $$('[data-flow]', flows).forEach((control) =>
    click(control, () => transfer('convert', selection('home'), control.dataset.flow!)),
  );
  $$('[data-unpin]', flows).forEach((control) =>
    click(control, () => {
      pins = pins.filter((key) => key !== control.dataset.unpin);
      store('pins', pins);
      syncPins();
    }),
  );
  action('Add Conversion', openPinEditor, flows);
}
function openPinEditor(): void {
  const editor = document.createElement('dialog');
  editor.className = 'app-dialog pin-editor';
  editor.innerHTML =
    '<h2 class="text-title-lg">Pinned conversions</h2><div class="flex flex-col gap-2 py-3">' +
    defaultPins
      .map(
        (key) =>
          '<label class="flex items-center gap-2"><input type="checkbox" value="' +
          key +
          '" ' +
          (pins.includes(key) ? 'checked' : '') +
          '>' +
          conversionIcons(key) +
          '<bdi dir="ltr">' +
          escape(shortcuts[key].name) +
          '</bdi></label>',
      )
      .join('') +
    '</div>' +
    quick('Done');
  root.append(editor);
  editor.showModal();
  editor.onclose = () => {
    pins = $$<HTMLInputElement>('input:checked', editor).map((input) => input.value);
    store('pins', pins);
    editor.remove();
    syncPins();
  };
  click(button('Done', editor), () => editor.close());
}
function selectTab(tab: HTMLElement): void {
  const group = tab.parentElement;
  if (!group) return;
  $$('[role=tab]', group).forEach((t) => {
    t.setAttribute('aria-selected', String(t === tab));
    t.classList.toggle('bg-dark-primary-container/50', t === tab);
    t.classList.toggle('text-accent-highlight', t === tab);
  });
}
function openRecent(key: string): void {
  const entry = recent.find((item) => item.key === key);
  if (!entry) return;
  const file = recentFiles.get(key) || (entry.path ? fromPath(entry.path) : undefined);
  if (!file) {
    notice('Select this file again to reopen it.');
    void choose();
    return;
  }
  transfer(ext(file.name) === 'pdf' ? 'edit-pdf' : 'convert', [file]);
}
function fileBadge(name: string): string {
  const [glyph, type] = fileIcon(name);
  return '<span class="text-format-' + type + ' text-title-lg">' + icon(glyph) + '</span>';
}
function renderShelf(host: HTMLElement, entries: Recent[], home = false): void {
  host.innerHTML = entries
    .map((item, index) => {
      const type = ext(item.name).toUpperCase();
      const preview =
        type === 'PDF'
          ? '<span class="bookwrap pdf-cover" data-thumbnail="' +
            index +
            '" aria-hidden="true"><span class="sheet-placeholder"></span></span>'
          : '<span class="bookwrap"><span class="book" aria-hidden="true" translate="no" dir="ltr">' +
            cover(index, escape(type.slice(0, 11))) +
            '</span></span>';
      return (
        '<div class="volume"><button class="book-link" data-recent="' +
        escape(item.key) +
        '" title="' +
        escape(item.path || item.name) +
        '">' +
        preview +
        '<span class="line">' +
        fileBadge(item.name) +
        '<bdi class="truncate" translate="no">' +
        escape(item.name) +
        '</bdi></span></button>' +
        (home
          ? ''
          : '<button class="round forget" data-forget="' +
            escape(item.key) +
            '" aria-label="' +
            tr('Remove from recent files') +
            ' · ' +
            escape(item.name) +
            '">' +
            icon('close') +
            '</button>') +
        '</div>'
      );
    })
    .join('');
  if (!home && !entries.length) host.innerHTML = empty('Your recently opened files will appear here.');
  // Render the local file each visit so a replaced PDF never inherits a stale cover.
  observeThumbnails(host, async (target, index) => {
    const { path } = entries[index];
    if (!desktop || !path) {
      target.textContent = 'Preview unavailable';
      return;
    }
    const src = await desktop.core.invoke<string>('pdf_reader_preview', {
      path,
      page: 1,
      rotation: 0,
      limit: 600,
    });
    if (!target.isConnected) return;
    const image = new Image();
    image.alt = '';
    image.draggable = false;
    image.className = 'first-page';
    image.src = src;
    await image.decode();
    if (target.isConnected) target.replaceChildren(image);
  });
}
function renderRecent(): void {
  if (current === 'home') {
    const documents = recent.filter(openedPdf).slice(0, 4);
    const intro = $('.home-intro', main)!,
      shelf = $('.shelf', intro)!,
      art = $('.welcome-scene', intro)!;
    const showWelcome = !documents.length;
    intro.dataset.documents = String(documents.length);
    $('h1', intro)!.textContent = showWelcome ? 'Welcome to Malafaty' : 'Back to your files';
    $('.home-greeting p', intro)!.hidden = !showWelcome;
    if (showWelcome && !art.childElementCount)
      art.innerHTML = coast(document.documentElement.dataset.theme === 'dark' ? 2 : 0);
    art.hidden = !showWelcome;
    shelf.hidden = showWelcome;
    renderShelf(shelf, documents, true);
    $$('[data-recent]', shelf).forEach((el) => click(el, () => openRecent(el.dataset.recent!)));
    return;
  }
  const body = $('#recent-files-body', main);
  if (!body) return;
  const entries = recent.filter((item) => {
    const cat = ext(item.name) === 'pdf' ? 'pdf' : isImage(item.name) ? 'image' : 'doc';
    return (
      (filterRecent === 'all' || cat === filterRecent) &&
      item.name.toLowerCase().includes(filterText.toLowerCase())
    );
  });
  const table = body.closest('table')!;
  const grid = $('#recent-grid', main)!;
  table.hidden = recentGrid;
  grid.hidden = !recentGrid;
  button('List view')!.setAttribute('aria-pressed', String(!recentGrid));
  button('Grid view')!.setAttribute('aria-pressed', String(recentGrid));
  if (recentGrid) renderShelf(grid, entries);
  else {
    pageThumbnails?.disconnect();
    grid.replaceChildren();
  }
  const link = (item: Recent) =>
    '<button type="button" class="flex items-center gap-2 text-left min-w-0" data-recent="' +
    escape(item.key) +
    '">' +
    fileBadge(item.name) +
    '<span class="truncate" translate="no" dir="auto" title="' +
    escape(item.name) +
    '">' +
    escape(item.name) +
    '</span></button>';
  const count = table.querySelectorAll('thead th').length || 4;
  body.innerHTML = recentGrid
    ? ''
    : entries.length
      ? entries
          .map((item) => {
            const cells = [
              link(item),
              escape(ext(item.name).toUpperCase()),
              escape(fileSize(item.size) || '—'),
              escape(new Date(item.date).toLocaleDateString()),
              'Imported',
              '<button type="button" title="Remove from recent files" aria-label="Remove ' +
                escape(item.name) +
                ' from recent files" data-forget="' +
                escape(item.key) +
                '">' +
                icon('close') +
                '</button>',
            ];
            return (
              '<tr class="border-t border-dark-outline-variant">' +
              cells
                .slice(0, count)
                .map((cell) => '<td class="px-3 py-2">' + cell + '</td>')
                .join('') +
              '</tr>'
            );
          })
          .join('')
      : '<tr><td colspan="' +
        count +
        '">' +
        empty('Your recently opened files will appear here.') +
        '</td></tr>';
  $$('[data-recent]', main).forEach((el) => click(el, () => openRecent(el.dataset.recent!)));
  $$('[data-forget]', main).forEach((el) =>
    click(el, () => {
      recent = recent.filter((r) => r.key !== el.dataset.forget);
      recentFiles.delete(el.dataset.forget!);
      store('recent', recent);
      renderRecent();
    }),
  );
}
function inputFiles(
  list: HTMLElement,
  files: LocalFile[],
  options: { preview?: boolean; ranges?: boolean; ordered?: boolean } = {},
): void {
  list.innerHTML = files.length
    ? files
        .map((item, index) => {
          const key = escape(item.key),
            metadata = escape(fileSize(item.file?.size) || ext(item.name).toUpperCase());
          return (
            '<div class="file-line' +
            (options.preview && index === previewIndex ? ' bg-dark-primary-container/30' : '') +
            '">' +
            fileBadge(item.name) +
            '<div class="min-w-0 flex-1"><span class="file-name" translate="no" dir="auto">' +
            escape(item.name) +
            '</span><span class="file-meta">' +
            metadata +
            '</span></div>' +
            (options.ranges
              ? '<input class="field" data-range="' +
                key +
                '" aria-label="Page range for ' +
                escape(item.name) +
                '" placeholder="All" value="' +
                escape(fileRanges.get(item.key) || '') +
                '">'
              : '') +
            (options.preview
              ? '<button type="button" data-preview="' +
                index +
                '" aria-label="Preview ' +
                escape(item.name) +
                '">' +
                icon('visibility') +
                '</button>'
              : '') +
            (options.ordered
              ? '<button type="button" data-shift="-1" data-at="' +
                index +
                '" ' +
                (index === 0 ? 'disabled' : '') +
                ' aria-label="Move up">' +
                icon('arrow_upward') +
                '</button><button type="button" data-shift="1" data-at="' +
                index +
                '" ' +
                (index === files.length - 1 ? 'disabled' : '') +
                ' aria-label="Move down">' +
                icon('arrow_downward') +
                '</button>'
              : '') +
            '<button type="button" data-remove="' +
            index +
            '" aria-label="Remove ' +
            escape(item.name) +
            '">' +
            icon('close') +
            '</button></div>'
          );
        })
        .join('')
    : empty('No files selected.');
  $$<HTMLInputElement>('[data-range]', list).forEach((input) => {
    input.oninput = () => fileRanges.set(input.dataset.range!, input.value);
  });
  $$('[data-preview]', list).forEach((el) =>
    click(el, () => {
      previewIndex = Number(el.dataset.preview);
      refreshFiles();
    }),
  );
  $$('[data-remove]', list).forEach((el) =>
    click(el, () => {
      const next = selection().filter((_, i) => i !== Number(el.dataset.remove));
      staged.set(current, next);
      previewIndex = Math.min(previewIndex, Math.max(0, next.length - 1));
      refreshFiles();
    }),
  );
  $$('[data-shift]', list).forEach((el) =>
    click(el, () => {
      const items = selection().slice(),
        i = Number(el.dataset.at),
        j = i + Number(el.dataset.shift);
      if (j >= 0 && j < items.length) {
        [items[i], items[j]] = [items[j], items[i]];
        staged.set(current, items);
        refreshFiles();
      }
    }),
  );
}
async function source(file: LocalFile): Promise<string> {
  if (file.file) {
    const url = URL.createObjectURL(file.file);
    urls.add(url);
    return url;
  }
  if (!file.path) throw new Error('Select a file to preview it.');
  const data = await desktop!.core.invoke<string>('preview_data', { path: file.path });
  return data;
}
function canvas(parent: HTMLElement): HTMLElement {
  let target = $('.document-media', parent);
  if (target) return target;
  const original = $('article', parent);
  target = document.createElement('div');
  target.className = 'document-media';
  if (original) original.replaceWith(target);
  else parent.append(target);
  return target;
}
async function showPreview(target: HTMLElement, file?: LocalFile, page = 1): Promise<void> {
  const token = String(++sheetGeneration);
  target.dataset.previewToken = token;
  if (!file) {
    target.innerHTML = '<div class="preview-message">Choose a file to preview it.</div>';
    return;
  }
  const type = ext(file.name);
  if (!isImage(file.name) && type !== 'pdf' && !['md', 'markdown', 'txt'].includes(type)) {
    target.innerHTML =
      '<div class="preview-message">Preview is available for PDFs, images and plain text.</div>';
    return;
  }
  target.innerHTML = '<div class="empty-canvas">Loading preview…</div>';
  try {
    if (['md', 'markdown', 'txt'].includes(type)) {
      const contents = file.file
        ? await file.file.text()
        : await desktop!.core.invoke<string>('read_text', { path: file.path });
      if (target.dataset.previewToken === token)
        target.innerHTML =
          '<pre class="p-4 text-light-on-surface" style="white-space:pre-wrap">' +
          escape(contents.slice(0, 12000)) +
          '</pre>';
    } else {
      if (type === 'pdf' && file.path && desktop) {
        const png = await desktop.core.invoke<string>('pdf_page_image', {
          path: file.path,
          page,
          rotation: 0,
        });
        if (target.dataset.previewToken === token)
          target.innerHTML = '<img src="' + escape(png) + '" alt="' + escape(file.name) + ' • ' + page + '">';
        return;
      }
      const url = await source(file);
      if (target.dataset.previewToken !== token) return;
      target.innerHTML =
        type === 'pdf'
          ? '<object type="application/pdf" data="' +
            escape(url) +
            '"><div class="empty-canvas">PDF preview is unavailable in this webview.</div></object>'
          : '<img src="' + escape(url) + '" alt="' + escape(file.name) + '">';
    }
  } catch (e) {
    if (target.dataset.previewToken === token)
      target.innerHTML = '<div class="preview-message">' + escape(message(e)) + '</div>';
  }
}
function panelList(panel: HTMLElement, afterSelector?: string): HTMLElement {
  let list = $('[data-file-list]', panel);
  if (!list) {
    list = document.createElement('div');
    list.dataset.fileList = '';
    if (afterSelector) {
      const top = $(afterSelector, panel);
      if (top) {
        while (top.nextElementSibling) top.nextElementSibling.remove();
        top.after(list);
      } else panel.append(list);
    } else panel.replaceChildren(list);
  }
  return list;
}

// Conversion, batch processing and document previews

function bindConverter(): void {
  const revealAfter = $<HTMLInputElement>('[data-reveal-folder]', main)!;
  revealAfter.checked = settings.reveal;
  revealAfter.disabled = !desktop;
  revealAfter.onchange = () => {
    settings.reveal = revealAfter.checked;
    settingsChanged();
  };
  const format = $<HTMLSelectElement>('#target-format', main)!;
  const quality = $$<HTMLSelectElement>('select', main)[1];
  const refreshQuality = () => {
    if (!quality) return;
    const word = format.value === 'docx' && selection('convert').some((file) => ext(file.name) === 'pdf');
    const mode = word ? 'word' : 'other';
    if (quality.dataset.mode === mode) return;
    quality.dataset.mode = mode;
    quality.innerHTML = word
      ? '<option value="word-editable">Editable text and tables</option><option value="word-layout">Preserve appearance (page images)</option>'
      : '<option value="95">High</option><option value="85" selected>Balanced</option><option value="65">Compact</option>';
  };
  format.onchange = () => {
    targetFormat = format.value;
    refreshQuality();
  };
  const refreshTargets = () => {
    const files = selection('convert');
    const entries = Object.entries(targets).filter(([target]) =>
      files.every((file) => {
        const type = ext(file.name);
        const source = type === 'jpeg' ? 'jpg' : type === 'markdown' ? 'md' : type === 'htm' ? 'html' : type;
        if (target === source) return false;
        if (type === 'pdf') return ['docx', 'xlsx', 'txt', 'jpg', 'png'].includes(target);
        if (isImage(file.name)) return ['pdf', 'jpg', 'png', 'webp'].includes(target);
        return ['html', 'txt', 'md'].includes(target);
      }),
    );
    format.replaceChildren(
      ...entries.map(([value, title]) => new Option(title + ' (.' + value + ')', value)),
    );
    if (entries.some(([value]) => value === targetFormat)) format.value = targetFormat;
    if (!entries.length) format.add(new Option(tr('No shared output format'), ''));
    format.disabled = !entries.length;
    refreshQuality();
  };
  format.addEventListener('refresh-format', refreshTargets);
  refreshTargets();
  action('Add more files', () => choose());
  action('Browse', chooseFolder);
  const folder = $<HTMLInputElement>('input[readonly]', main);
  if (folder) {
    folder.value = settings.folder;
    folder.placeholder = desktop ? 'Default output folder' : 'Browser downloads';
    folder.dataset.outputFolder = '';
  }
  const naming = $<HTMLInputElement>('input[type=text]:not([readonly])', main);
  if (naming) naming.value = settings.naming;
  click(leading('Convert '), () =>
    enqueue('convert', {
      target: format.value,
      name: naming?.value,
      quality: Number(quality?.value) || 85,
      preset: quality?.dataset.mode === 'word' ? quality.value : undefined,
    }),
  );
  buttons(main)
    .filter((el) => label(el) === 'Cancel')
    .forEach((el) =>
      click(el, async () => {
        if (active?.view === 'convert') await cancelJob(active);
        else go('home');
      }),
    );
  action('Open output folder', () => reveal(latestResult('convert')?.outputs[0]));
  action('Open converted file', () => openOutput(latestResult('convert')?.outputs[0]));
  action('Zoom in', () => changePreviewZoom(10));
  action('Zoom out', () => changePreviewZoom(-10));
}
function converterPreview(surface: HTMLElement, file?: LocalFile): void {
  const prev = $<HTMLButtonElement>('[data-prev]', main)!,
    next = $<HTMLButtonElement>('[data-next]', main)!;
  const position = $('[data-position]', main)!;
  const title = $('[data-design-text-token="title-md"]', main)!;
  const subtitle = $('[data-design-text-token="body-sm"]', main)!;
  prev.hidden = next.hidden = position.hidden = true;
  title.hidden = subtitle.hidden = false;
  let page = 1;
  zoom = 100;
  void showPreview(surface, file);
  if (!desktop || !file?.path || ext(file.name) !== 'pdf') return;
  const generation = surface.dataset.previewToken;
  void desktop.core
    .invoke<number>('pdf_pages', { path: file.path })
    .then((total) => {
      if (total < 2 || !surface.isConnected || surface.dataset.previewToken !== generation) return;
      prev.hidden = next.hidden = position.hidden = false;
      title.hidden = subtitle.hidden = true;
      function display(number: number) {
        if (page !== number) {
          page = number;
          zoom = 100;
          void showPreview(surface, file, page);
        }
        prev.disabled = page <= 1;
        next.disabled = page >= total;
        position.textContent = page + ' / ' + total;
      }
      click(prev, () => display(page - 1));
      click(next, () => display(page + 1));
      display(1);
    })
    .catch(() => {
      /* Keep the first-page preview when page metadata is unavailable. */
    });
}
function changePreviewZoom(change: number): void {
  zoom = Math.max(40, Math.min(200, zoom + change));
  const media = $('.document-media', main);
  const content = media?.firstElementChild as HTMLElement | null;
  if (!content) return;
  if (content instanceof HTMLImageElement) {
    content.style.maxWidth = content.style.maxHeight = zoom + '%';
    content.style.width = zoom + '%';
  } else content.style.zoom = String(zoom / 100);
}
function bindBatch(): void {
  action('Add Files', () => choose());
  const aside = $('[aria-label="Image processing rules"]', main)!;
  const [fmt, resize] = $$<HTMLSelectElement>('select', aside);
  const quality = $<HTMLInputElement>('input[type=range]', aside);
  if (quality)
    quality.oninput = () => {
      $('#quality-val', aside)!.textContent = quality.value + '%';
    };
  const folder = $<HTMLInputElement>('input[readonly]', aside)!;
  folder.value = settings.folder;
  folder.placeholder = desktop ? 'Default output folder' : 'Browser downloads';
  folder.dataset.outputFolder = '';
  action('Browse', chooseFolder);
  action('WebP Optimize', () => {
    fmt.selectedIndex = 0;
    resize.selectedIndex = 0;
  });
  if (!Array.from(resize.options).some((option) => option.text.includes('50%')))
    resize.add(new Option('50% of original', '50%'));
  action('Resize 50%', () => {
    resize.value = '50%';
  });
  click(leading('Run Batch'), () => {
    const match = label(fmt.options[fmt.selectedIndex]).match(/WebP|JPEG|JPG|PNG/i)?.[0];
    const width = label(resize.options[resize.selectedIndex]).match(/(\d+)\s*px/i)?.[1];
    const percent = label(resize.options[resize.selectedIndex]).match(/(\d+)\s*%/)?.[1];
    return enqueue('batch', {
      target: match?.toLowerCase().replace('jpeg', 'jpg') || 'webp',
      quality: Number(quality?.value || 85),
      width: width ? Number(width) : undefined,
      preset: percent ? percent + '%' : undefined,
    });
  });
}
function bindImport(): void {
  action('Close panel', () => go('home'));
  action('Add Files', () => choose());
  action('Reset', () => {
    staged.delete('import');
    refreshFiles();
  });
  action('Process Files', () => {
    if (selection().length) transfer('convert', selection());
    else notice('Choose files to import.');
  });
}
function bindMarkdown(): void {
  const source = $<HTMLTextAreaElement>('textarea', main)!;
  const pane = section('Markdown editor and preview')!;
  const preview = pane.lastElementChild?.lastElementChild as HTMLElement;
  if (preview) {
    preview.dataset.markdownPreview = '';
    preview.classList.add('markdown-content');
  }
  if (sample && !draft) draft = source.value;
  source.placeholder = 'Start writing Markdown…';
  source.value = draft;
  source.oninput = () => {
    draft = source.value;
    updateMarkdown();
  };
  addPicker('Open Markdown');
  action('Export HTML', () =>
    saveText('malafaty-export.html', htmlDocument(markdown(draft)), 'text/html;charset=utf-8'),
  );
  updateMarkdown();
}
function updateMarkdown(): void {
  const source = $<HTMLTextAreaElement>('textarea', main);
  if (source && source.value !== draft) source.value = draft;
  const preview = $('[data-markdown-preview]', main);
  if (preview)
    preview.innerHTML = draft
      ? markdown(draft)
      : '<p>' + tr('Your formatted document will appear here.') + '</p>';
}
function addPicker(text = 'Open PDF'): void {
  const header = $('main > section:first-child', main.parentNode || document);
  if (!header || $('[data-add-file]', header)) return;
  const actions = header.lastElementChild as HTMLElement;
  const field = document.createElement('span');
  field.innerHTML = quick(text, 'upload_file', 'data-add-file');
  actions.prepend(field);
  click($('button', field), () => choose());
}

function fileHeader(file: LocalFile | undefined): void {
  const description = $('main > section:first-child p', main.parentNode || document);
  if (description && ['protect-pdf', 'split-pdf', 'organize-pages'].includes(current)) {
    description.textContent = file
      ? file.name + (pageCount ? ' · ' + pageCount + ' pages' : '')
      : 'Open a PDF to get started.';
  }
}

// Page operations and password protection

function bindPdfTool(view: Route): void {
  if (view === 'merge-pdf') {
    action('Add PDF Files', () => choose());
    action('Sort A–Z', () => {
      staged.set(
        view,
        selection()
          .slice()
          .sort((a, b) => a.name.localeCompare(b.name)),
      );
      refreshFiles();
    });
    const filename = $<HTMLInputElement>('[aria-label="Merge output settings"] input[type=text]', main);
    if (filename && !sample) filename.value = 'Merged.pdf';
    click(leading('Merge '), () =>
      enqueue(
        view,
        { name: filename?.value, ranges: selection().map((f) => fileRanges.get(f.key) || '') },
        2,
      ),
    );
  }
  if (view === 'compress-pdf') {
    addPicker('Add PDFs');
    for (const card of $$('.preset-card', main)) {
      card.setAttribute('role', 'button');
      card.tabIndex = 0;
      const key = card.dataset.preset!;
      card.setAttribute('aria-pressed', String(preset === key));
      const apply = () => {
        preset = key;
        $$('.preset-card', main).forEach((c) => {
          c.classList.toggle('bg-dark-primary-container/50', c === card);
          c.classList.toggle('border-accent-violet/50', c === card);
          c.setAttribute('aria-pressed', String(c === card));
        });
      };
      click(card, apply);
      card.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          apply();
        }
      };
    }
    click(leading('Compress '), () => enqueue(view, { preset }));
  }
  if (view === 'split-pdf') {
    addPicker();
    const pane = section('Split configuration')!;

    const form = document.createElement('div');
    form.innerHTML =
      '<label class="flex flex-col gap-2" data-split-range>Page ranges <input class="field" placeholder="1-3, 4-6"></label><label class="flex flex-col gap-2" data-split-fixed hidden>Pages per file <input class="field" type="number" min="1" value="1"></label>';
    pane.append(form);
    const update = () => {
      $('[data-range-hint]', main)!.hidden = splitMode !== 'ranges';
      $('[data-split-range]', form)!.hidden = splitMode !== 'ranges';
      $('[data-split-fixed]', form)!.hidden = splitMode !== 'fixed';
      ['By Ranges', 'Fixed Pages'].forEach((label, index) =>
        button(label, pane)?.setAttribute('aria-pressed', String(index === (splitMode === 'ranges' ? 0 : 1))),
      );
    };
    action(
      'By Ranges',
      () => {
        splitMode = 'ranges';
        update();
      },
      pane,
    );
    action(
      'Fixed Pages',
      () => {
        splitMode = 'fixed';
        update();
      },
      pane,
    );
    update();
    click(leading('Split '), async () => {
      const range = $<HTMLInputElement>('[data-split-range] input', form)!.value.trim();
      const size = $<HTMLInputElement>('[data-split-fixed] input', form)!.valueAsNumber;
      if (splitMode === 'fixed' && (!Number.isInteger(size) || size < 1))
        throw new Error('Enter a valid number of pages per file.');
      const ranges =
        splitMode === 'fixed'
          ? Array.from(
              { length: Math.ceil(pageCount / size) },
              (_, i) => i * size + 1 + '-' + Math.min(pageCount, (i + 1) * size),
            )
          : range
            ? range.split(',').map((value) => value.trim())
            : pageCount > 0
              ? pages.filter((page) => !splitExcluded.has(page.number)).map((page) => String(page.number))
              : [];
      if (!ranges.length) throw new Error('Enter at least one page range.');
      if (ranges.some((value) => !/^\d+(?:-\d+)?$/.test(value)))
        throw new Error('Use ranges such as 1-3, 4-6.');
      await enqueue(view, { ranges });
    });
  }
  if (view === 'organize-pages') {
    addPicker();
    action('Insert Blank Page', () =>
      saveEditorStep([...pages, { id: ++nextPageId, number: 0, rotation: 0 }]),
    );
    bindHistory();
    action('Save PDF', () => savePages());
  }
  if (view === 'protect-pdf') {
    addPicker();
    const passwords = $$<HTMLInputElement>('input[type=password]', main);
    const permissions = section('Document permissions');
    const encryption = $<HTMLSelectElement>('select', main);
    passwords.forEach((el) => {
      el.value = '';
      el.autocomplete = 'new-password';
    });
    const run = $<HTMLButtonElement>('[data-protect-save]', main)!;
    const update = (mode: string) => {
      outputMode = mode;
      const unlock = mode === 'unlock';
      passwords[1].closest('label')?.toggleAttribute('hidden', unlock);
      encryption?.closest('label')?.toggleAttribute('hidden', unlock);
      if (permissions) permissions.hidden = unlock;
      run.innerHTML =
        icon(unlock ? 'unlock' : 'enhanced_encryption') +
        (unlock ? ' Unlock & Save PDF' : ' Encrypt & Save PDF');
      button('Protect PDF')?.setAttribute('aria-pressed', String(!unlock));
      button('Unlock PDF')?.setAttribute('aria-pressed', String(unlock));
    };
    action('Protect PDF', () => update('protect'));
    action('Unlock PDF', () => update('unlock'));
    update(outputMode);
    click(run, () => {
      const password = passwords[0].value;
      if (outputMode === 'protect' && (!password || password !== passwords[1].value))
        throw new Error('Enter and confirm the same password.');
      return enqueue(outputMode, {
        password,
        encryption: encryption?.selectedIndex === 1 ? 128 : 256,
        permissions: $$<HTMLInputElement>('input', permissions || main).map((el) => el.checked),
      });
    });
  }
}
function updateImport(files: LocalFile[]): void {
  const queue = $('.controls', main)!;
  $('h2', queue)!.textContent = 'Attached files (' + files.length + ')';
  inputFiles($('[data-file-list]', queue)!, files, { preview: true });
  const preview = $('#import-preview', main)!;
  preview.hidden = !files.length;
  if (files.length) void showPreview(canvas(preview), files[previewIndex]);
}
function previewOriginal(file?: LocalFile): void {
  const surface = $('[data-pdf-preview]', main)!;
  const footer = $('.preview-foot', main);
  surface.hidden = !file;
  if (!file) {
    delete surface.dataset.source;
    if (footer) footer.hidden = true;
    return;
  }
  if (!footer || !file.path || !desktop) {
    void showPreview(surface, file);
    return;
  }
  if (surface.dataset.source === file.key) return;
  footer.hidden = true;
  surface.dataset.source = file.key;
  const path = file.path,
    api = desktop.core;
  const prev = $<HTMLButtonElement>('[data-prev]', footer)!,
    next = $<HTMLButtonElement>('[data-next]', footer)!;
  const position = $('[data-position]', footer)!;
  let page = 1;
  function display(number: number, total: number) {
    page = number;
    surface.dataset.page = String(number);
    prev.disabled = page <= 1;
    next.disabled = page >= total;
    position.textContent = page + ' / ' + total;
    const token = String(++sheetGeneration);
    surface.dataset.previewToken = token;
    surface.innerHTML = empty('Loading preview…');
    void api
      .invoke<string>('pdf_page_image', { path, page, rotation: 0 })
      .then((data) => {
        if (surface.dataset.previewToken !== token) return;
        const img = new Image();
        img.alt = tr('Page') + ' ' + number;
        img.src = data;
        surface.replaceChildren(img);
        surface.scrollTop = 0;
      })
      .catch(() => {
        if (surface.dataset.previewToken === token) surface.innerHTML = empty('Preview unavailable');
      });
  }
  display(1, 1);
  surface.addEventListener(
    'page-count',
    (event) => {
      const total = (event as CustomEvent<number>).detail;
      footer!.hidden = total < 2;
      next.disabled = total < 2;
      position.textContent = '1 / ' + total;
      click(prev, () => display(Math.max(1, page - 1), total));
      click(next, () => display(Math.min(total, page + 1), total));
    },
    { once: true },
  );
}
function replaceCount(prefix: string, count: number, suffix = 'Files'): void {
  const btn = leading(prefix);
  if (!btn) return;
  btn.disabled = count === 0;
  const text = Array.from(btn.childNodes).find(
    (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
  );
  if (text)
    text.textContent =
      ' ' +
      prefix.trim() +
      (count ? ' ' + count + ' ' + (count === 1 ? suffix.replace(/s$/, '') : suffix) : '') +
      ' ';
  else {
    const title = Array.from(btn.children).find((el) => !el.classList.contains('material-symbols-outlined'));
    if (title)
      title.textContent =
        prefix.trim() + (count ? ' ' + count + ' ' + (count === 1 ? suffix.replace(/s$/, '') : suffix) : '');
  }
}
function refreshFiles(): void {
  if (!main) return;
  const files = selection();
  const browse = $('[data-browse]', main);
  if (browse) browse.hidden = files.length > 0;
  const tray = $('.file-tray', main);
  if (tray) tray.hidden = !files.length;
  if (current === 'home' || current === 'recent') renderRecent();
  if (current === 'queue') renderQueue();
  if (current === 'import') updateImport(files);
  if (extraPdfRoute(current) || current === 'protect-pdf') previewOriginal(files[0]);
  if (extraPdfRoute(current)) {
    populatePdfTool(
      main,
      current,
      files[0],
      (path) => notice('Saved ' + basename(path) + '.', false, path),
      (error) => notice(message(error), true),
    );
    return;
  }
  if (current === 'home') {
    const first = files[0],
      card = $('#inline-import-card', main);
    setVisible(card, Boolean(first));
    if (first) {
      $('#inline-import-icon', main)!.innerHTML = fileBadge(first.name);
      $('#inline-import-name', main)!.textContent = first.name;
      $('#inline-import-meta', main)!.textContent =
        files.length === 1 ? fileSize(first.file?.size) || 'Ready' : files.length + ' files ready';
    }
  }
  if (current === 'convert') {
    $('#target-format', main)?.dispatchEvent(new Event('refresh-format'));
    const panel = section('Input files')!,
      head = $('h2', panel);
    if (head) head.textContent = 'Input files (' + files.length + ')';
    inputFiles(panelList(panel, ':scope > div:first-child'), files, { preview: true });
    replaceCount('Convert', files.length);
    const convert = leading('Convert');
    if (convert && $<HTMLSelectElement>('#target-format', main)?.disabled) convert.disabled = true;
    const description = $('h1 + p', main);
    if (description)
      description.textContent = files.length
        ? files.length +
          ' local file' +
          (files.length === 1 ? '' : 's') +
          ' selected · Original files are preserved'
        : 'Choose files and an output format.';
    const preview = $('[aria-label="File preview"]', main)!;
    const file = files[previewIndex];
    const title = preview.querySelector('[data-design-text-token="title-md"]');
    if (title) {
      title.setAttribute('translate', file ? 'no' : 'yes');
      title.textContent = file?.name || 'File preview';
    }
    const subtitle = preview.querySelector('[data-design-text-token="body-sm"]');
    if (subtitle) subtitle.textContent = file ? ext(file.name).toUpperCase() : 'Select a file to preview it';
    const surface = $('[data-input-preview]', preview)!;
    surface.hidden = !file;
    $('.preview-foot', main)!.hidden = !file;
    converterPreview(surface, file);
  }
  if (current === 'batch') {
    inputFiles(panelList(section('Queued image files')!), files);
    replaceCount('Run Batch', files.length);
  }
  if (current === 'merge-pdf') {
    inputFiles($('#merge-list', main)!, files, { ranges: true, ordered: true });
    replaceCount('Merge', files.length, 'PDFs');
    const run = leading('Merge');
    if (run) run.disabled = files.length < 2;
  }
  if (current === 'compress-pdf') {
    inputFiles(panelList(section('Queued PDF files')!, ':scope > div:first-child'), files);
    const estimate = $('#estimate-badge', main);
    if (estimate) estimate.textContent = files.length ? files.length + ' selected' : 'No files';
    replaceCount('Compress', files.length);
  }
  if (['edit-pdf', 'organize-pages', 'split-pdf', 'protect-pdf'].includes(current)) {
    updatePdfDocument(files[0]);
  }
  if (current === 'ocr-pdf') {
    if (files[0]?.key !== ocrFileKey) {
      ocrText = '';
      ocrFileKey = files[0]?.key || '';
    }
    const text = $<HTMLTextAreaElement>('#ocr-output', main)!;
    text.value = ocrText;
    text.placeholder = 'Extracted text will appear here.';
    const desc = $('h1 + p', main);
    if (desc) {
      desc.setAttribute('translate', files[0] ? 'no' : 'yes');
      desc.textContent = files[0]?.name || 'Open a scan to extract its text.';
    }
    const surface = $('[data-ocr-preview]', main)!;
    surface.hidden = !files[0];
    void showPreview(surface, files[0]);
    const run = button('Run OCR');
    if (run) run.disabled = !files[0];
  }
  refreshJobStatus();
}

// Editor tabs and document loading

// Page arrays are immutable snapshots. Tabs share the active renderer, never its history.
function rememberEditor(): void {
  const tab = activeTab();
  if (!tab || !pages.length || pdfSource !== 'edit-pdf|' + tab.file.key) return;
  tab.state = { pages, index: pageIndex };
  tab.undo = editorUndo;
  tab.redo = editorRedo;
  tab.zoom = zoom;
  tab.fitPage = fitPage;
  const scroller = $('[data-reader-scroll]', main);
  const surface = $('[data-page="' + pageIndex + '"]', main);
  if (scroller && surface) {
    tab.offset = (scroller.scrollTop - surface.offsetTop) / Math.max(1, surface.offsetHeight);
    tab.left = scroller.scrollLeft;
  }
}
function editorTab(file: LocalFile): EditorTab {
  const existing = editorTabs.get(file.key);
  if (existing) return existing;
  const tab: EditorTab = {
    file,
    undo: [],
    redo: [],
    zoom: 100,
    fitPage: true,
    offset: 0,
    left: 0,
    query: '',
    text: new Map(),
    ocr: new Map(),
    tried: new Set(),
  };
  editorTabs.set(file.key, tab);
  return tab;
}
function openDocuments(files: LocalFile[], sign = false): void {
  if (!files.length) return;
  // A single new PDF must open successfully. Multi-file opens create tabs
  // immediately and the reader only loads their page sizes on activation.
  rememberFiles(files, !desktop || files.length > 1 || !!editorTabs.get(files[0].key)?.state);
  files.forEach(editorTab);
  if (sign && peerTab?.file.key === files[0].key) stopComparison();
  if (sign) {
    staged.set('edit-pdf', [files[0]]);
    go('sign-pdf');
  } else activateDocument(editorTabs.get(files[0].key));
}
function activateDocument(next?: EditorTab): void {
  quickTools?.close();
  activeText?.finish();
  if (current === 'edit-pdf' && pendingMarkup) {
    void pendingMarkup.then(() => {
      if (current === 'edit-pdf') activateDocument(next);
    });
    return;
  }
  if (next && !editorTabs.has(next.file.key)) return;
  if (current === 'edit-pdf') {
    activeStroke?.cancel();
    rememberEditor();
    if (pdfLoadError) pdfSource = '';
  }
  if (next && next === peerTab) {
    detachPeer();
    peerTab = activeTab();
    editingRight = !editingRight;
  }
  staged.set('edit-pdf', next ? [next.file] : []);
  if (current === 'edit-pdf') {
    if (next && pdfSource === 'edit-pdf|' + next.file.key) renderTabs();
    refreshFiles();
  } else go('edit-pdf');
}
function closeDocument(tab: EditorTab): void {
  activeText?.finish();
  if (pendingMarkup) {
    void pendingMarkup.then(() => {
      if (current === 'edit-pdf') closeDocument(tab);
    });
    return;
  }
  const close = () => {
    const tabs = Array.from(editorTabs.values());
    const index = tabs.indexOf(tab);
    if (index < 0) return;
    const active = activeTab() === tab;
    const replacement = peerTab || tabs[index + 1] || tabs[index - 1];
    if (active || peerTab === tab) stopComparison();
    editorTabs.delete(tab.file.key);
    if (active) activateDocument(replacement);
    else renderTabs();
  };
  if (unsaved(tab)) {
    const file = document.createElement('bdi');
    file.translate = false;
    file.textContent = tab.file.name;
    showDialog('Discard unsaved changes?', file, [['Discard changes', close]]);
  } else close();
}
function renderTabs(): void {
  const list = $('[data-editor-tabs]', main);
  if (!list) return;
  const selected = activeTab();
  syncComparison();
  const opener = $('[data-open-pdf]', main)!;
  opener.innerHTML = icon(selected ? 'editor_add' : 'open_pdf') + '<span>Open PDF</span>';
  list.replaceChildren();
  for (const tab of editorTabs.values()) {
    const item = document.createElement('div');
    item.className = 'editor-tab';
    item.toggleAttribute('data-dirty', unsaved(tab));
    const tabButton = document.createElement('button');
    tabButton.setAttribute('role', 'tab');
    tabButton.setAttribute('aria-selected', String(tab === selected));
    tabButton.tabIndex = tab === selected ? 0 : -1;
    tabButton.title = tab.file.path || tab.file.name;
    tabButton.innerHTML = icon('picture_as_pdf') + '<bdi translate="no"></bdi>';
    $('bdi', tabButton)!.textContent = tab.file.name;
    click(tabButton, () => activateDocument(tab));
    tabButton.onkeydown = (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const tabs = Array.from(editorTabs.values());
      const index =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? tabs.length - 1
            : (tabs.indexOf(tab) + (event.key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length;
      activateDocument(tabs[index]);
      $('[role=tab][aria-selected=true]', list)?.focus();
    };
    const close = document.createElement('button');
    close.innerHTML = icon('editor_close');
    close.setAttribute('aria-label', tr('Close document') + ' · ' + tab.file.name);
    close.title = 'Close document';
    click(close, () => closeDocument(tab));
    item.append(tabButton, close);
    list.append(item);
  }
  $('[aria-selected=true]', list)?.parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function editorShortcut(event: KeyboardEvent): boolean {
  if (event.isComposing || event.altKey) return false;
  const key = event.key.toLowerCase();
  if (key === 'escape' && quickTools?.close()) return true;
  if (key === 'f11' && !event.ctrlKey && !event.metaKey) {
    if (!event.repeat && !activeStroke) readerLayout?.toggle();
    return true;
  }
  if (event.ctrlKey || event.metaKey) {
    if (key === 'f') {
      const search = $<HTMLInputElement>('input[type=search]', main)!;
      search.focus();
      search.select();
      return true;
    }
    if (key === 'o') {
      if (!event.repeat) $('[data-open-pdf]', main)?.click();
      return true;
    }
    if (key === 's') {
      if (!event.repeat) editorControls.get('Save PDF')?.click();
      return true;
    }
    if (key === '+' || key === '=' || key === '-' || key === '0') {
      editorControls.get(key === '0' ? 'Fit Page' : key === '-' ? 'Zoom out' : 'Zoom in')?.click();
      return true;
    }
    const tab = activeTab();
    if (key === 'w' && tab) {
      if (!event.repeat) closeDocument(tab);
      return true;
    }
    if (key === 'tab' && tab) {
      const tabs = Array.from(editorTabs.values());
      activateDocument(tabs[(tabs.indexOf(tab) + tabs.length + (event.shiftKey ? -1 : 1)) % tabs.length]);
      return true;
    }
    if (key === 'a' && annotationMode === 'select' && !(event.target instanceof HTMLInputElement)) {
      const layer = $('[data-page="' + pageIndex + '"] .pdf-text', main);
      if (layer) window.getSelection()?.selectAllChildren(layer);
      return true;
    }
  } else if (
    key === 'escape' &&
    !(
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLTextAreaElement ||
      event.target instanceof HTMLSelectElement
    )
  ) {
    if (!activeStroke && readerLayout?.escape()) return true;
    activeStroke?.cancel();
    window.getSelection()?.removeAllRanges();
    $('[data-editor-mode=select]', main)?.click();
    return true;
  }
  return false;
}
let pdfLoadError = '';
function updatePdfDocument(file?: LocalFile): void {
  const view = current;
  const key = view + '|' + (file?.key || '');
  if (key !== pdfSource) {
    const tab = view === 'edit-pdf' ? activeTab() : undefined;
    if (view === 'edit-pdf') {
      readerResize?.disconnect();
      readerJump = undefined;
      placement = undefined;
      annotationMode = location.hash === '#sign-pdf' ? 'sign' : 'select';
      fitPage = tab?.fitPage ?? true;
      const search = $<HTMLInputElement>('input[type=search]', main)!;
      search.value = tab?.query || '';
      renderTabs();
    }
    pdfLoadError = '';
    activeStroke?.cancel();
    undoAfterMarkup = undefined;
    pdfSource = key;
    pages = [];
    pageCount = 0;
    pageIndex = 0;
    zoom = 100;
    splitExcluded.clear();
    editorUndo = [];
    editorRedo = [];
    pendingMarkup = undefined;
    const token = ++pdfInfoId;
    if (tab?.state) {
      pages = tab.state.pages;
      pageIndex = tab.state.index;
      pageCount = pages.length;
      zoom = tab.zoom;
      editorUndo = tab.undo;
      editorRedo = tab.redo;
    } else if (file?.path && desktop) {
      const path = file.path;
      const reader = view === 'edit-pdf' || view === 'organize-pages';
      const info = reader
        ? desktop.core.invoke<[number, number][]>('pdf_reader_sizes', { path })
        : desktop.core
            .invoke<number>('pdf_pages', { path })
            .then((count) => Array.from({ length: count }, () => [595, 842] as [number, number]));
      void info
        .then((sizes) => {
          if (sizes.length) confirmPdfOpen(file.key);
          if (token !== pdfInfoId || selection(view)[0]?.key !== file.key) return;
          pageCount = sizes.length;
          if (!pageCount) pdfLoadError = 'This PDF has no pages.';
          pages = makePages(path, sizes);
          if (tab && pages.length) tab.saved = pages;
          if (current === view) updatePdfDocument(file);
        })
        .catch((e) => {
          if (token !== pdfInfoId || selection(view)[0]?.key !== file.key) return;
          pdfLoadError = message(e);
          if (current === view) updatePdfDocument(file);
        });
    }
  }
  fileHeader(file);
  if (view === 'split-pdf' || view === 'organize-pages') {
    renderPageGrid();
    return;
  }
  if (view === 'protect-pdf') return;
  renderReader(file);
}
function renderPageGrid(): void {
  const organizing = current === 'organize-pages';
  const panel = section(organizing ? 'PDF page thumbnails' : 'Page split preview');
  if (!panel) return;
  let grid = $('[data-page-grid]', panel);
  if (!grid) {
    if (!organizing) {
      const top = panel.firstElementChild;
      while (top?.nextElementSibling) top.nextElementSibling.remove();
    } else panel.replaceChildren();
    grid = document.createElement('div');
    grid.dataset.pageGrid = '';
    grid.className = organizing ? 'organize-grid' : 'grid grid-cols-4 gap-3';
    panel.append(grid);
  }
  grid.innerHTML = pages.length
    ? pages
        .map((page, index) => {
          const name = page.number ? 'Page ' + page.number : 'Blank page';
          if (!organizing)
            return (
              '<article class="page-tile split-tile"><button type="button" class="sheet" aria-pressed="' +
              !splitExcluded.has(page.number) +
              '" data-page-action="select" data-index="' +
              index +
              '"><span data-thumbnail="' +
              index +
              '"></span><b>' +
              name +
              '</b></button></article>'
            );
          return (
            '<article class="page-tile" data-order-index="' +
            index +
            '">' +
            '<button type="button" class="sheet" data-page-grip aria-label="Move page ' +
            (index + 1) +
            '" aria-describedby="organize-help">' +
            '<span class="page-grip-icon">' +
            icon('drag_indicator') +
            '</span><span data-thumbnail="' +
            index +
            '"></span></button>' +
            '<div class="page-tile-actions"><span>' +
            name +
            '</span>' +
            [
              ['rotate', 'rotate_right', 'Rotate page'],
              ['duplicate', 'content_copy', 'Duplicate page'],
              ['delete', 'delete', 'Remove page'],
            ]
              .map(
                ([cmd, glyph, title]) =>
                  '<button type="button" data-page-action="' +
                  cmd +
                  '" data-index="' +
                  index +
                  '" aria-label="' +
                  title +
                  '" title="' +
                  title +
                  '" ' +
                  (cmd === 'delete' && pages.length === 1 ? 'disabled' : '') +
                  '>' +
                  icon(glyph) +
                  '</button>',
              )
              .join('') +
            '</div></article>'
          );
        })
        .join('')
    : empty(selection().length ? pdfLoadError || 'Reading PDF pages.' : 'Open a PDF to see its pages.');
  $$('[data-page-action]', grid).forEach((el) =>
    click(el, () => {
      const index = Number(el.dataset.index),
        cmd = el.dataset.pageAction;
      if (!organizing) {
        const page = pages[index]?.number;
        if (!page) return;
        if (splitExcluded.has(page)) splitExcluded.delete(page);
        else splitExcluded.add(page);
        renderPageGrid();
        $$('[data-page-action]', grid!)[index]?.focus();
        return;
      }
      const updated = pages.slice(),
        page = updated[index];
      if (!page) return;
      if (cmd === 'rotate') updated[index] = { ...page, rotation: (page.rotation + 90) % 360 };
      if (cmd === 'duplicate') updated.splice(index + 1, 0, { ...page, id: ++nextPageId });
      if (cmd === 'delete' && pages.length > 1) updated.splice(index, 1);
      saveEditorStep(updated);
    }),
  );
  grid.hidden = !selection().length;
  if (!organizing) {
    observePageThumbnails(grid);
    return;
  }
  for (const [name, enabled] of [
    ['Save PDF', pages.length > 0],
    ['Insert Blank Page', pages.length > 0],
  ] as const) {
    const control = button(name);
    if (control) control.disabled = !enabled;
  }
  updateHistoryControls();
  setVisible($('#organize-help', main), pages.length > 0);
  bindPageOrder(grid, (from, to) => saveEditorStep(moved(pages, from, to)));
  observePageThumbnails(grid);
}
function observePageThumbnails(grid: HTMLElement): void {
  const snapshot = pages;
  observeThumbnails(grid, async (target, index) => {
    const page = snapshot[index];
    if (!page?.source || !desktop) return;
    const data = await requestPage(page, 320);
    if (!target.isConnected || !data) return;
    const image = document.createElement('img');
    image.alt = '';
    image.draggable = false;
    image.src = data;
    target.prepend(image);
  });
}
// Share the visibility and concurrency limits with the editor's thumbnail strip.
function observeThumbnails(
  grid: HTMLElement,
  draw: (target: HTMLElement, index: number) => Promise<void>,
): void {
  pageThumbnails?.disconnect();
  const targets = $$('[data-thumbnail]', grid);
  if (!targets.length) return;
  const waiting: HTMLElement[] = [];
  let loading = 0;
  function loadVisible(): void {
    while (loading < 2 && waiting.length && pageThumbnails === observer) {
      const target = waiting.shift()!;
      if (!target.isConnected) continue;
      loading++;
      void draw(target, Number(target.dataset.thumbnail))
        .catch(() => {
          if (target.isConnected) target.textContent = 'Preview unavailable';
        })
        .finally(() => {
          loading--;
          loadVisible();
        });
    }
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        waiting.push(entry.target as HTMLElement);
      }
      loadVisible();
    },
    { root: grid.matches('[data-reader-pages]') ? grid : main, rootMargin: '140px' },
  );
  targets.forEach((target) => observer.observe(target));
  pageThumbnails = observer;
}
function makePages(source: string, sizes: [number, number][]): Page[] {
  return sizes.map(([width, height], i) => ({
    id: ++nextPageId,
    number: i + 1,
    rotation: 0,
    source,
    width,
    height,
  }));
}

// Reading modes and side-by-side documents

function bindViewOptions(): void {
  const mode = $<HTMLSelectElement>('[data-reading-mode]', main)!;
  const peer = $('[data-peer-scroll]', main)!;
  const primary = $('[data-reader-scroll]', main)!;
  const apply = () => {
    mode.value = paged ? 'page' : 'continuous';
    const label = paged ? 'Page by page' : 'Continuous';
    mode.title = tr(label);
    $('[data-mode-label]', main)!.textContent = tr(label);
    $('.reader-mode .material-symbols-outlined', main)!.outerHTML = icon(
      paged ? 'view_single' : 'view_continuous',
    );
    for (const region of [primary, peer]) region.toggleAttribute('data-paged', paged);
  };
  apply();
  mode.onchange = () => {
    paged = mode.value === 'page';
    store('pdfPageByPage', paged);
    apply();
    jumpToPage(pageIndex);
    peerView?.jump(peerView.tab.state!.index);
    primary.focus({ preventScroll: true });
  };
  click($('[data-compare]', main), toggleComparison);
  const editPeer = () => {
    if (peerTab) activateDocument(peerTab);
  };
  click($('[data-edit-peer]', main), editPeer);
  peer.onclick = (event) => {
    if (event.target instanceof Element && event.target.closest('.reader-page')) editPeer();
  };
  bindReaderInput(
    peer,
    (step) => {
      if (peerView) peerView.jump(peerView.tab.state!.index + step);
    },
    (step) => {
      if (!peerView) return;
      const { tab } = peerView;
      const sheet = peer.querySelector<HTMLElement>('[data-peer-page="' + tab.state!.index + '"]');
      if (!sheet) return;
      const scale = tab.fitPage
        ? Math.round((100 * sheet.offsetWidth) / Math.max(1, peer.clientWidth - 24))
        : tab.zoom;
      tab.zoom = Math.min(350, Math.max(20, scale + step * 10));
      tab.fitPage = false;
      peer.removeAttribute('data-fit-page');
      peer.style.setProperty('--reader-zoom', String(tab.zoom / 100));
      peerView.jump(tab.state!.index);
    },
    () => !peerView,
  );
}
function detachPeer(): void {
  peerView?.dispose();
  peerView = undefined;
}
function stopComparison(): void {
  detachPeer();
  peerTab = undefined;
  editingRight = false;
}
async function toggleComparison(): Promise<void> {
  if (peerTab) {
    stopComparison();
    syncComparison();
    return;
  }
  if (!desktop) {
    notice('Open Malafaty Desktop to use this PDF or OCR tool.');
    return;
  }
  if (!activeTab()) {
    await choose();
    if (current !== 'edit-pdf' || !activeTab()) return;
  }
  const selected = activeTab()!;
  const candidates = Array.from(editorTabs.values()).filter((tab) => tab !== selected);
  const start = (other: EditorTab) => {
    if (current !== 'edit-pdf' || selected !== activeTab()) return;
    if (other === selected) {
      notice('Choose a different PDF.', true);
      return;
    }
    peerTab = other;
    editingRight = false;
    renderTabs();
  };
  const pick = async () => {
    const path = await desktop!.core.invoke<string | null>('pick_pdf_pages');
    if (!path || current !== 'edit-pdf' || selected !== activeTab()) return;
    const file = fromPath(path);
    rememberFiles([file], !!editorTabs.get(file.key)?.state);
    start(editorTab(file));
  };
  if (!candidates.length) {
    await pick();
    return;
  }
  if (candidates.length === 1) {
    start(candidates[0]);
    return;
  }
  const list = document.createElement('div');
  list.className = 'pdf-shortcuts';
  const caption = document.createElement('p');
  caption.textContent = 'Choose another PDF to view side by side.';
  list.append(caption);
  const dialog = showDialog('Side by side', list, [['Open another PDF', pick]]);
  for (const tab of candidates) {
    const option = document.createElement('button');
    option.innerHTML = icon('picture_as_pdf') + '<bdi translate="no" class="truncate"></bdi>';
    option.title = tab.file.path || tab.file.name;
    option.lastElementChild!.textContent = tab.file.name;
    click(option, () => {
      dialog.close();
      start(tab);
    });
    list.append(option);
  }
  localize(dialog);
}
function syncComparison(): void {
  const selected = activeTab();
  if (!selected || selected === peerTab || (peerTab && !editorTabs.has(peerTab.file.key))) stopComparison();
  const button = $('[data-compare]', main)!,
    panes = $('.reader-panes', main)!;
  const caption = $('[data-active-pane] .pane-caption', panes)!;
  const viewport = $('[data-peer-scroll]', panes)!;
  const other = peerTab;
  button.setAttribute('aria-pressed', String(!!other));
  button.title = tr(other ? 'Exit side by side' : 'Side by side');
  panes.toggleAttribute('data-split', !!other);
  panes.toggleAttribute('data-reversed', editingRight);
  caption.hidden = !other;
  $('[data-peer-pane]', panes)!.hidden = !other;
  if (!other || !selected) return;
  $('bdi', caption)!.textContent = selected.file.name;
  $('[data-edit-peer] bdi', panes)!.textContent = other.file.name;
  if (peerView?.tab === other) return;
  detachPeer();
  $('[data-peer-count]', panes)!.textContent = '';
  viewport.textContent = tr('Reading PDF.');
  void showPeer(other, viewport).catch((error) => {
    if (peerTab === other && viewport.isConnected) viewport.replaceChildren(makeReaderError(message(error)));
  });
}
// Only the active pane owns the editing tools. The other pane draws the same
// immutable snapshot, including unsaved marks, and tracks its own reading position.
async function showPeer(tab: EditorTab, viewport: HTMLElement): Promise<void> {
  if (!tab.state) {
    const path = tab.file.path!;
    const sizes = await desktop!.core.invoke<[number, number][]>('pdf_reader_sizes', { path });
    if (peerTab !== tab || !viewport.isConnected || peerView) return;
    if (!sizes.length) throw new Error(tr('This PDF has no pages.'));
    confirmPdfOpen(tab.file.key);
    tab.saved = makePages(path, sizes);
    tab.state = { pages: tab.saved, index: 0 };
  }
  const snapshot = tab.state;
  const items = snapshot.pages;
  const list = document.createElement('div');
  list.dataset.viewerPages = '';
  viewport.toggleAttribute('data-fit-page', tab.fitPage);
  viewport.style.setProperty('--reader-zoom', String(tab.zoom / 100));
  const surfaces = items.map((page, index) => {
    const surface = createPageSurface(page, index);
    delete surface.dataset.page;
    surface.dataset.peerPage = String(index);
    list.append(surface);
    return surface;
  });
  const count = $('[data-peer-count]', main)!;
  viewport.replaceChildren(list);
  let frame = 0,
    busy = false,
    lockedTop: number | undefined;
  let width = viewport.clientWidth,
    height = viewport.clientHeight;
  const schedule = () => {
    if (!frame && list.isConnected) frame = requestAnimationFrame(paint);
  };
  const record = () => {
    if (lockedTop === undefined || Math.abs(lockedTop - viewport.scrollTop) > 1) {
      lockedTop = undefined;
      snapshot.index = readingIndex(list, viewport);
    }
    const sheet = surfaces[snapshot.index];
    tab.offset = (viewport.scrollTop - sheet.offsetTop) / Math.max(1, sheet.offsetHeight);
    tab.left = viewport.scrollLeft;
    count.textContent = snapshot.index + 1 + ' / ' + items.length;
  };
  const jump = (index: number, restore = false) => {
    snapshot.index = Math.max(0, Math.min(items.length - 1, index));
    const sheet = surfaces[snapshot.index];
    viewport.scrollTop =
      restore && !paged && tab.offset
        ? sheet.offsetTop + sheet.offsetHeight * tab.offset
        : sheetTop(viewport, sheet);
    if (restore) viewport.scrollLeft = tab.left;
    lockedTop = viewport.scrollTop;
    record();
    schedule();
  };
  function paint() {
    frame = 0;
    if (!list.isConnected) return;
    record();
    const first = pageAt(list, viewport.scrollTop);
    const last = pageAt(list, viewport.scrollTop + viewport.clientHeight - 1);
    for (const sheet of $$('[data-preview-level]', list)) {
      const index = Number(sheet.dataset.peerPage);
      if (index < first - 1 || index > last + 1) {
        sheet.replaceChildren();
        delete sheet.dataset.previewLevel;
      }
    }
    if (busy) return;
    const priority = [snapshot.index];
    for (let i = first; i <= last; i++) priority.push(i);
    priority.push(last + 1, first - 1);
    for (const index of priority) {
      const sheet = surfaces[index],
        page = items[index];
      if (!sheet) continue;
      const limit = displaySize(page, sheet.clientWidth);
      if (sheet.dataset.previewLevel === String(limit)) continue;
      sheet.dataset.previewLevel = String(limit);
      if (page.marks?.length && !$('canvas', sheet)) {
        const canvas = document.createElement('canvas'),
          [w, h] = pageDimensions(page);
        const scale = 1400 / Math.max(w, h);
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
        paintMarks(canvas, page);
        sheet.append(canvas);
      }
      if (!page.source) continue;
      busy = true;
      void requestPage(page, limit)
        .then((data) => {
          if (sheet.isConnected && sheet.dataset.previewLevel === String(limit))
            showReaderImage(sheet, data, index);
        })
        .catch((error) => {
          if (sheet.isConnected) sheet.prepend(makeReaderError(message(error)));
        })
        .finally(() => {
          busy = false;
          schedule();
        });
      break;
    }
  }
  const observer = new ResizeObserver(() => {
    if (!list.isConnected || (width === viewport.clientWidth && height === viewport.clientHeight)) return;
    width = viewport.clientWidth;
    height = viewport.clientHeight;
    jump(snapshot.index, true);
  });
  observer.observe(viewport);
  viewport.onscroll = schedule;
  peerView = {
    tab,
    jump,
    dispose() {
      if (list.isConnected) record();
      observer.disconnect();
      cancelAnimationFrame(frame);
      viewport.onscroll = null;
      viewport.replaceChildren();
    },
  };
  jump(snapshot.index, true);
}

// Page thumbnails, editor toolbar and selection

function bindPageSidebar(): void {
  const grid = $('.editor-grid', main)!,
    handle = $('.editor-divider', grid)!;
  const toggle = $('[data-toggle-pages]', main)!;
  const size = (width: number) => {
    const bounded = Math.round(Math.max(128, Math.min(360, width)));
    grid.style.setProperty('--rail-width', bounded + 'px');
    handle.setAttribute('aria-valuenow', String(bounded));
  };
  const saveWidth = () => store('editorRailWidth', Number(handle.getAttribute('aria-valuenow')));
  const fold = (hidden: boolean) => {
    grid.toggleAttribute('data-folded', hidden);
    toggle.setAttribute('aria-expanded', String(!hidden));
    if (!hidden) $('[aria-current=page]', grid)?.scrollIntoView({ block: 'nearest' });
  };
  size(stored('editorRailWidth', 176));
  const preference = () => (main.hasAttribute('data-reading') ? 'readingRailHidden' : 'editorRailHidden');
  const restore = () => fold(stored(preference(), true));
  restore();
  main.addEventListener('readerviewchange', restore);
  click(toggle, () => {
    const hidden = !grid.hasAttribute('data-folded');
    fold(hidden);
    store(preference(), hidden);
  });
  handle.onpointerdown = (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    handle.dataset.resizing = '';
  };
  handle.onpointermove = (event) => {
    if (!handle.hasPointerCapture(event.pointerId)) return;
    const bounds = grid.getBoundingClientRect();
    size(Math.min(bounds.width * 0.35, event.clientX - bounds.left - handle.clientWidth / 2));
  };
  handle.onlostpointercapture = () => {
    delete handle.dataset.resizing;
    saveWidth();
  };
  handle.ondblclick = () => {
    size(176);
    saveWidth();
  };
  handle.onkeydown = (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    size($('.editor-pages', grid)!.offsetWidth + (event.key === 'ArrowRight' ? 12 : -12));
    saveWidth();
  };
}
function markSelection(tool: 'highlight' | 'underline' | 'strikeout'): void {
  const selection = window.getSelection();
  if (annotationMode !== 'select' || !selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  const updated = pages.slice();
  let changed = false;
  for (const layer of $$('.pdf-text', main)) {
    if (!range.intersectsNode(layer)) continue;
    const index = Number(layer.parentElement!.dataset.page);
    const page = pages[index],
      quads = selectedQuads(layer, range);
    if (!quads.length) continue;
    const mark: Mark = {
      tool,
      quads,
      points: [quads[0][0]],
      color: tool === 'highlight' ? highlightColor : inkColor,
    };
    updated[index] = { ...page, marks: [...(page.marks || []), mark] };
    changed = true;
  }
  if (changed) saveEditorStep(updated);
}
const editorControls = new Map<string, HTMLButtonElement>();
function bindEditor(): void {
  editorControls.clear();
  for (const control of buttons()) {
    const name = control.getAttribute('aria-label');
    if (name) editorControls.set(name, control);
  }
  bindPageSidebar();
  readerLayout = bindReaderLayout(main);
  main.addEventListener('readerviewchange', () => {
    if (main.hasAttribute('data-reading') && !activeText && !placement && annotationMode !== 'pan') {
      annotationMode = 'select';
      updateReaderControls();
    }
  });
  bindViewOptions();
  for (const control of $$('[data-open-pdf]', main)) click(control, () => choose());
  action('Previous page', () => jumpToPage(pageIndex - 1));
  action('Next page', () => jumpToPage(pageIndex + 1));
  action('Zoom out', () => changeReaderZoom(Math.max(20, zoom - 10)));
  action('Zoom in', () => changeReaderZoom(Math.min(350, zoom + 10)));
  action('Fit Page', () => changeReaderZoom(100, true));
  action('Fit Width', () => changeReaderZoom(100));
  action('Convert', () => transfer('convert', selection()));
  click($('[data-more-tools]', main), () => {
    const file = selection()[0];
    const list = document.createElement('div');
    list.className = 'pdf-shortcuts';
    const dialog = showDialog('More PDF tools', list, [], 'Close');
    for (const key of [
      'organize-pages',
      'pdf-bookmarks',
      'pdf-contents',
      'split-pdf',
      'compress-pdf',
      'protect-pdf',
      'convert',
    ] as const) {
      const option = document.createElement('button');
      option.innerHTML = icon(routes[key][1]) + routes[key][0];
      click(option, () => {
        dialog.close();
        transfer(key, file ? [file] : []);
      });
      list.append(option);
    }
    if (file) {
      const hint = document.createElement('p');
      hint.textContent = 'Tools open the original file. Save a copy first to include your edits.';
      list.prepend(hint);
    }
    localize(dialog);
  });
  const input = $<HTMLInputElement>('[data-page-input]', main)!;
  input.onfocus = () => input.select();
  input.onchange = () => {
    if (input.value) jumpToPage(Math.trunc(Number(input.value)) - 1);
    input.value = String(pageIndex + 1);
  };
  input.onkeydown = (event) => {
    if (event.key === 'Enter') input.blur();
    if (event.key === 'Escape') {
      input.value = String(pageIndex + 1);
      input.blur();
    }
  };
  const search = $<HTMLInputElement>('input[type=search]', main)!;
  search.oninput = () => {
    const tab = activeTab();
    if (tab) tab.query = search.value;
    for (const layer of $$('.pdf-text', main)) markMatches(layer, search.value);
  };
  search.onkeydown = (event) => {
    if (event.key === 'Escape' && !search.value) search.blur();
    if (event.key === 'Enter') {
      event.preventDefault();
      void findInPdf(search.value, event.shiftKey).catch((error) => notice(message(error), true));
    }
  };
  click($('[data-find-next]', main), () => findInPdf(search.value));
  click($('[data-find-prev]', main), () => findInPdf(search.value, true));
  function setTool(mode: EditorTool) {
    if (mode === 'highlight' || mode === 'underline' || mode === 'strikeout') markSelection(mode);
    window.getSelection()?.removeAllRanges();
    placement = undefined;
    annotationMode = mode;
    const page = pages[pageIndex];
    if (page && textModes.has(mode)) void getTextBoxes(page).catch(() => {});
    updateReaderControls();
  }
  for (const tool of textModes) {
    const control = $('[data-editor-mode="' + tool + '"]', main)!;
    control.onmousedown = (event) => {
      if (annotationMode === 'select' && !window.getSelection()?.isCollapsed) event.preventDefault();
    };
  }
  $$<HTMLButtonElement>('[data-editor-mode]', main).forEach((control) =>
    click(control, async () => {
      const mode = control.dataset.editorMode as EditorTool;
      if (mode === 'sign') {
        startSignature();
        return;
      }
      if (mode === 'image') {
        const token = pdfInfoId,
          image = await chooseArtwork();
        if (image && token === pdfInfoId && current === 'edit-pdf') await stageArtwork(image, 'image');
        return;
      }
      setTool(mode);
      if (mode === 'draw') readerLayout?.showInk();
    }),
  );
  action('Add Watermark', editorWatermark);
  const detect = $<HTMLButtonElement>('[data-smart-ink]', main)!;
  detect.setAttribute('aria-pressed', String(smartInk));
  click(detect, () => {
    smartInk = !smartInk;
    detect.setAttribute('aria-pressed', String(smartInk));
  });
  action('Recognize text on this page', () => recognizePage(pages[pageIndex], false));
  const palette = $('[data-highlight-palette]', main)!;
  const textSize = $<HTMLSelectElement>('[data-text-size]', main)!;
  textSize.onchange = () => activeText?.format(Number(textSize.value), inkColor);
  const width = $<HTMLInputElement>('#pen-width', main)!;
  const picker = $<HTMLInputElement>('#pen-color', main)!;
  const hex = $<HTMLInputElement>('#pen-hex', main)!;
  const preview = $('.pen-preview', main)!;
  const valueLabel = $<HTMLOutputElement>('[data-pen-value]', main)!;
  function showWidth() {
    valueLabel.value = String(penWidth);
    preview.style.setProperty('--pen-width', penWidth + 'px');
  }
  width.value = String(penWidth);
  showWidth();
  width.oninput = () => {
    penWidth = width.valueAsNumber;
    showWidth();
  };
  width.onchange = () => store('penWidth', penWidth);
  function chooseColor(value: string) {
    if (annotationMode === 'highlight') highlightColor = value;
    else {
      inkColor = value;
      store('inkColor', inkColor);
      activeText?.format(Number(textSize.value), inkColor);
    }
    updateReaderControls();
  }
  picker.oninput = () => chooseColor(picker.value);
  hex.onfocus = () => hex.select();
  hex.oninput = () => {
    const match = /^#?([0-9a-f]{6})$/i.exec(hex.value);
    hex.setAttribute('aria-invalid', String(!match));
    if (match) chooseColor('#' + match[1].toLowerCase());
  };
  hex.onblur = () => {
    hex.value = inkColor.toUpperCase();
    hex.removeAttribute('aria-invalid');
  };
  for (const { name, value } of [
    ...highlightColors,
    { name: 'Black', value: '#15171f' },
    { name: 'Indigo', value: '#4338ca' },
    { name: 'Red', value: '#dc3340' },
  ]) {
    const swatch = document.createElement('button');
    swatch.type = 'button';
    swatch.className = 'highlight-swatch';
    swatch.dataset.color = value;
    swatch.dataset.name = name;
    swatch.title = name;
    swatch.style.setProperty('--swatch', value);
    palette.append(swatch);
    swatch.onmousedown = (event) => {
      if (activeText) event.preventDefault();
    };
    click(swatch, () => chooseColor(value));
  }
  const scroller = $('[data-reader-scroll]', main);
  if (scroller) {
    quickTools = bindQuickTools(main, scroller, readerLayout.signal, {
      prepare(peer) {
        if (activeStroke || pendingMarkup || !pages.length) return false;
        if (peer && peerTab) activateDocument(peerTab);
        return pages.length > 0;
      },
      mode: () => annotationMode,
      setTool,
      color: () => (annotationMode === 'highlight' ? highlightColor : inkColor),
      chooseColor,
      getWidth: () => (annotationMode === 'highlight' ? highlighterWidth : penWidth),
      setWidth(value) {
        if (annotationMode === 'highlight') highlighterWidth = value;
        else {
          width.valueAsNumber = penWidth = value;
          showWidth();
          store('penWidth', penWidth);
        }
      },
      textSize,
    });
    bindPan(scroller);
    bindTextSelection(scroller);
    bindReaderInput(
      scroller,
      (step) => jumpToPage(pageIndex + step),
      (step) => editorControls.get(step > 0 ? 'Zoom in' : 'Zoom out')?.click(),
      () => Boolean(activeStroke || pendingMarkup || !pages.length),
    );
    scroller.addEventListener('pointerdown', (event) => {
      if (annotationMode !== 'select' || !(event.target instanceof Element)) return;
      const surface = event.target.closest<HTMLElement>('[data-page]');
      if (!surface) return;
      pageIndex = Number(surface.dataset.page);
      readerJump = { scroller, top: scroller.scrollTop, index: pageIndex };
      updateReaderControls();
    });
    scroller.oncopy = (event) => {
      if (event.target instanceof HTMLTextAreaElement) return;
      const range = window.getSelection();
      if (!range?.rangeCount || range.isCollapsed || !event.clipboardData) return;
      if (!scroller.contains(range.anchorNode) || !scroller.contains(range.focusNode)) return;
      event.clipboardData.setData('text/plain', range.getRangeAt(0).cloneContents().textContent || '');
      event.preventDefault();
    };
  }
  click($('[data-rotate="left"]', main), () => rotateEditor(-90));
  click($('[data-rotate="right"]', main), () => rotateEditor(90));
  action('Insert blank or PDF page', insertEditorPages);
  action('Duplicate selected page', () => {
    const page = pages[pageIndex];
    if (page)
      saveEditorStep(
        [...pages.slice(0, pageIndex + 1), { ...page, id: ++nextPageId }, ...pages.slice(pageIndex + 1)],
        pageIndex + 1,
      );
  });
  action('Delete selected page', () => {
    if (pages.length <= 1) return;
    saveEditorStep(
      pages.filter((_, i) => i !== pageIndex),
      Math.min(pageIndex, pages.length - 2),
    );
  });
  action('Clear page annotations', () => {
    const page = pages[pageIndex];
    if (page?.marks?.length) replaceEditorPage({ ...page, marks: [] });
  });
  action('Extract selected page', () => savePages(true));
  action('Save PDF', () => savePages());
  bindHistory();
}
function updateReaderControls(): void {
  const page = pages[pageIndex];
  const zoomLabel = $('#zoom-label', main);
  if (zoomLabel) zoomLabel.textContent = page ? zoom + '%' : '–';
  const input = $<HTMLInputElement>('[data-page-input]', main)!;
  input.disabled = !page;
  input.max = String(pages.length);
  if (document.activeElement !== input) input.value = page ? String(pageIndex + 1) : '';
  function enable(label: string, enabled: boolean): void {
    const control = editorControls.get(label);
    if (control) control.disabled = !enabled;
  }
  enable('Previous page', pageIndex > 0);
  enable('Next page', pageIndex + 1 < pages.length);
  enable('Zoom out', Boolean(page) && zoom > 20);
  enable('Zoom in', Boolean(page) && zoom < 350);
  enable('Convert', Boolean(selection()[0]));
  for (const control of $$<HTMLButtonElement>('[data-fit]', main)) {
    control.disabled = !page;
    control.setAttribute(
      'aria-pressed',
      String(Boolean(page) && (control.dataset.fit === 'page' ? fitPage : !fitPage && zoom === 100)),
    );
  }
  $$<HTMLButtonElement>('[data-editor-mode]', main).forEach((control) => {
    control.disabled = !page;
    control.setAttribute('aria-pressed', String(control.dataset.editorMode === annotationMode));
  });
  const viewport = $('[data-reader-scroll]', main);
  const highlight = annotationMode === 'highlight';
  const color = highlight ? highlightColor : inkColor;
  if (viewport) {
    // Scrolling also refreshes these controls. Only change the native cursor when needed.
    if (viewport.dataset.editorTool !== annotationMode || viewport.dataset.cursorColor !== color) {
      viewport.dataset.editorTool = annotationMode;
      viewport.dataset.cursorColor = color;
      viewport.style.setProperty('--page-cursor', pdfCursor(annotationMode, color));
      viewport.setAttribute('aria-description', editorTools[annotationMode] + ' tool');
    }
  }
  const ink = $<HTMLButtonElement>('[data-ink-toggle]', main)!;
  ink.disabled = !page;
  ink.style.setProperty('--ink-sample', color);
  const pen = vectorTools.has(annotationMode);
  ink.title = tr(
    pen ? 'Pen thickness and color' : annotationMode === 'text' ? 'Text size and color' : 'Annotation color',
  );
  ink.setAttribute('aria-label', ink.title);
  const penOptions = $('[data-pen-options]', main)!;
  penOptions.hidden = !pen || !page;
  if (pen && penOptions.dataset.colorValue !== color) {
    penOptions.dataset.colorValue = color;
    penOptions.style.setProperty('--pen-color', color);
    $<HTMLInputElement>('#pen-color', main)!.value = color;
    const hex = $<HTMLInputElement>('#pen-hex', main)!;
    if (document.activeElement !== hex) hex.value = color.toUpperCase();
  }
  $('[data-text-size]', main)!.hidden = annotationMode !== 'text' || !page;
  $('[data-highlight-palette]', main)!.hidden = !page;
  $$<HTMLButtonElement>('[data-color]', main).forEach((swatch) => {
    const name = swatch.dataset.name! + (highlight ? ' highlight' : '');
    if ((swatch.dataset.originalAriaLabel || swatch.getAttribute('aria-label')) !== name)
      swatch.setAttribute('aria-label', name);
    swatch.setAttribute('aria-pressed', String(swatch.dataset.color === color));
  });
  const editable = Boolean(page) && !pendingMarkup && !activeStroke;
  for (const control of $$<HTMLButtonElement>('[data-rotate]', main)) control.disabled = !editable;
  for (const name of ['Insert blank or PDF page', 'Duplicate selected page']) enable(name, editable);
  enable('Delete selected page', editable && pages.length > 1);
  enable('Clear page annotations', editable && Boolean(page?.marks?.length));
  enable('Add Watermark', editable);
  const scan = page && activeTab()?.ocr.get(textKey(page));
  const scanning = scan && scans.has(scan);
  enable('Recognize text on this page', Boolean(page?.source && page.number) && !scanning);
  const textStatus = $('[data-text-status]', main)!;
  const state = $('[data-page="' + pageIndex + '"]', main)?.dataset.textState;
  textStatus.textContent =
    !page?.source || state === 'redacted' || colorTools.has(annotationMode)
      ? ''
      : scanning
        ? 'Recognizing text…'
        : state === 'ready'
          ? 'Selectable text'
          : state === 'empty'
            ? 'No text · Try OCR'
            : state === 'error'
              ? 'Text unavailable'
              : 'Detecting text…';
  textStatus.hidden = !textStatus.textContent;
  enable('Save PDF', Boolean(page) && !activeStroke && !editorSaving);
  enable('Extract selected page', editable && !editorSaving);
  updateHistoryControls();
  const status = $('[data-editor-position]', main);
  $('.reader-info', main)!.toggleAttribute('data-placement', Boolean(placement) || annotationMode === 'sign');
  if (status)
    status.textContent = page
      ? placement
        ? 'Click a page to place the ' + (annotationMode === 'sign' ? 'signature.' : 'image.')
        : annotationMode === 'sign'
          ? 'Choose Sign or click the page to create a signature.'
          : 'Page ' +
            (pageIndex + 1) +
            ' of ' +
            pages.length +
            ' · ' +
            (page.marks?.length === 1 ? '1 annotation' : (page.marks?.length || 0) + ' annotations')
      : 'Open a PDF to edit.';
  const count = $('[data-page-total]', main);
  if (count) count.textContent = String(pages.length);
  const rail = $('[data-reader-pages]', main);
  if (rail) {
    const selected = $('[aria-current="page"]', rail);
    const active = rail.children[pageIndex]?.querySelector('[data-reader-index]');
    if (selected !== active) {
      selected?.removeAttribute('aria-current');
      active?.setAttribute('aria-current', 'page');
      active?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }
}

// Per-document undo, redo and zoom

function bindHistory(): void {
  for (const control of $$<HTMLButtonElement>('[data-history]', main)) {
    control.onclick = () => restoreEditorStep(control.dataset.history === 'redo');
  }
  updateHistoryControls();
}
function updateHistoryControls(): void {
  const undo = $<HTMLButtonElement>('[data-history="undo"]', main);
  const redo = $<HTMLButtonElement>('[data-history="redo"]', main);
  if (undo)
    undo.disabled = Boolean(undoAfterMarkup) || (!activeStroke && !pendingMarkup && !editorUndo.length);
  if (redo) redo.disabled = Boolean(activeStroke || pendingMarkup) || !editorRedo.length;
}
function saveEditorStep(updated: Page[], index = pageIndex): void {
  const follow = pages[index]?.id !== pages[pageIndex]?.id || updated[index]?.id !== pages[pageIndex]?.id;
  editorUndo.push({ pages, index: pageIndex });
  if (editorUndo.length > 100) editorUndo.shift();
  editorRedo = [];
  pages = updated;
  pageIndex = Math.min(index, pages.length - 1);
  updateHistoryControls();
  if (current === 'organize-pages') {
    renderPageGrid();
    return;
  }
  renderReader(selection()[0]);
  if (follow) jumpToPage(index);
}
function restoreEditorStep(redo: boolean): void {
  // A gesture in progress owns the next Undo. Never fall through to an older page edit.
  if (activeStroke) {
    if (!redo) activeStroke.cancel();
    return;
  }
  if (pendingMarkup) {
    if (redo || undoAfterMarkup) return;
    const target = pendingMarkup;
    undoAfterMarkup = target;
    updateHistoryControls();
    void target.then((committed) => {
      if (undoAfterMarkup !== target) return;
      undoAfterMarkup = undefined;
      if (committed && current === 'edit-pdf') restoreEditorStep(false);
      updateHistoryControls();
    });
    return;
  }
  const from = redo ? editorRedo : editorUndo,
    to = redo ? editorUndo : editorRedo;
  const previous = from.pop();
  if (!previous) return;
  const samePage = pages[pageIndex]?.id === previous.pages[previous.index]?.id;
  to.push({ pages, index: pageIndex });
  pages = previous.pages;
  pageIndex = previous.index;
  updateHistoryControls();
  if (current === 'organize-pages') {
    renderPageGrid();
    return;
  }
  renderReader(selection()[0]);
  if (!samePage) jumpToPage(pageIndex);
}
function replaceEditorPage(page: Page): void {
  const index = pages.findIndex((candidate) => candidate.id === page.id);
  if (index >= 0)
    saveEditorStep(
      pages.map((candidate, i) => (i === index ? page : candidate)),
      pageIndex,
    );
}
function rotateEditor(delta: number): void {
  const page = pages[pageIndex];
  if (page) replaceEditorPage({ ...page, rotation: (page.rotation + delta + 360) % 360 });
}
function insertEditorPages(): void {
  const file = selection()[0],
    selected = pages[pageIndex];
  if (!file || !selected || !desktop) return;
  const api = desktop.core;
  const insert = (items: Page[]) => {
    if (current !== 'edit-pdf' || selection()[0]?.key !== file.key) return;
    const index = pages.findIndex((page) => page.id === selected.id) + 1;
    saveEditorStep([...pages.slice(0, index), ...items, ...pages.slice(index)], index);
  };
  showDialog('Insert pages', 'Add a blank page or insert all pages from a PDF.', [
    [
      'Blank page',
      () =>
        insert([
          { id: ++nextPageId, number: 0, rotation: 0, width: selected.width, height: selected.height },
        ]),
    ],
    [
      'Choose PDF',
      async () => {
        const path = await api.invoke<string | null>('pick_pdf_pages');
        if (!path) return;
        const dimensions = await api.invoke<[number, number][]>('pdf_reader_sizes', { path });
        if (dimensions.length)
          insert(
            dimensions.map(([width, height], i) => ({
              id: ++nextPageId,
              number: i + 1,
              source: path,
              rotation: 0,
              width,
              height,
            })),
          );
      },
    ],
  ]);
}
function jumpToPage(index: number): void {
  activeText?.finish();
  if (!pages.length) return;
  pageIndex = Math.max(0, Math.min(pages.length - 1, index));
  if (current === 'edit-pdf') {
    const list = $('[data-viewer-pages]', main);
    const scroller = $('[data-reader-scroll]', main);
    const target = list?.children[pageIndex] as HTMLElement | undefined;
    if (scroller && target) {
      scroller.scrollTop = sheetTop(scroller, target);
      readerJump = { scroller, top: scroller.scrollTop, index: pageIndex };
      scheduleReader(scroller);
    }
    updateReaderControls();
  } else renderReader(selection()[0]);
}
function changeReaderZoom(value: number, fit = false): void {
  const list = $('[data-viewer-pages]', main),
    scroller = $('[data-reader-scroll]', main);
  const currentPage = list?.children[pageIndex] as HTMLElement | undefined;
  const within =
    currentPage && scroller
      ? (scroller.scrollTop - currentPage.offsetTop) / Math.max(1, currentPage.offsetHeight)
      : 0;
  fitPage = fit;
  zoom = value;
  renderReader(selection()[0]);
  if (scroller && currentPage) {
    scroller.scrollTop =
      fit || paged
        ? sheetTop(scroller, currentPage)
        : currentPage.offsetTop + within * currentPage.offsetHeight;
    readerJump = { scroller, top: scroller.scrollTop, index: pageIndex };
    scheduleReader(scroller);
  }
}
async function findInPdf(query: string, back = false): Promise<void> {
  const tab = activeTab(),
    needle = query.trim().toLowerCase();
  if (!needle || !tab || !desktop) return;
  const token = pdfInfoId;
  if (tab.search?.needle !== needle) tab.search = { needle, hits: new Map() };
  const matches = tab.search.hits;
  for (const path of new Set(pages.map((page) => page.source))) {
    if (!path || matches.has(path)) continue;
    const request = desktop.core
      .invoke<number[]>('find_pdf_text', { path, query: needle })
      .then((hits) => new Set(hits));
    matches.set(path, request);
    void request.catch(() => matches.delete(path));
  }
  for (let step = 1; step <= pages.length; step++) {
    const index = (pageIndex + (back ? -step : step) + pages.length) % pages.length;
    const page = pages[index];
    if (!page.source) continue;
    const ocr = tab.ocr.get(textKey(page));
    const found =
      (await matches.get(page.source))?.has(page.number) ||
      (ocr &&
        (await ocr)
          .map((g) => g[2])
          .join('')
          .toLowerCase()
          .includes(needle));
    if (token !== pdfInfoId || tab.query !== query || current !== 'edit-pdf') return;
    if (found) {
      jumpToPage(index);
      const surface = $('[data-page="' + index + '"]', main)!;
      if (surface.dataset.textState === 'ready')
        $('[data-match]', surface)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      else surface.dataset.revealMatch = needle;
      return;
    }
  }
  notice('No matches found.');
}
function pageDimensions(page: Page): Point {
  const dimensions: Point = [page.width || 595, page.height || 842];
  return page.rotation % 180 ? [dimensions[1], dimensions[0]] : dimensions;
}
function displaySize(page: Page, width: number): number {
  const [w, h] = pageDimensions(page);
  const required = Math.max(1, width) * Math.max(1, h / w) * Math.min(1.5, window.devicePixelRatio || 1);
  return required <= 1150 ? 1150 : required <= 1650 ? 1650 : 2300;
}
function requestPage(page: Page, limit: number): Promise<string> {
  if (!desktop || !page.source) return Promise.resolve('');
  // IDs live for the lifetime of a tab, including when the two panes exchange focus.
  const key = JSON.stringify([page.id ?? pdfInfoId, page.source, page.number, page.rotation, limit]);
  const cached = readerImages.get(key);
  if (cached) {
    readerImages.delete(key);
    readerImages.set(key, cached);
    return Promise.resolve(cached);
  }
  const loading = readerPending.get(key);
  if (loading) return loading;
  const pending = desktop.core
    .invoke<string>('pdf_reader_preview', {
      path: page.source,
      page: page.number,
      rotation: page.rotation,
      limit,
    })
    .then((data) => {
      readerImages.set(key, data);
      while (readerImages.size > 18) readerImages.delete(readerImages.keys().next().value!);
      return data;
    })
    .finally(() => readerPending.delete(key));
  readerPending.set(key, pending);
  return pending;
}
function readerRail(): void {
  const list = $('[data-reader-pages]', main)!;
  const key = pages.map((page) => page.id + ':' + page.rotation).join(',');
  if (list.dataset.key !== key) {
    list.dataset.key = key;
    list.innerHTML = pages
      .map((page, i) => {
        const [w, h] = pageDimensions(page);
        return (
          '<div class="reader-rail-row" data-order-index="' +
          i +
          '">' +
          '<button type="button" data-reader-index="' +
          i +
          '"><span class="reader-mini" data-thumbnail="' +
          i +
          '" style="aspect-ratio:' +
          w +
          '/' +
          h +
          '"></span>' +
          '<span>Page ' +
          (i + 1) +
          '</span></button>' +
          '<button type="button" class="editor-page-grip" data-page-grip aria-label="Move page ' +
          (i + 1) +
          '" title="Drag to reorder. Use arrow keys to move.">' +
          icon('editor_drag_indicator') +
          '</button></div>'
        );
      })
      .join('');
    $$('[data-reader-index]', list).forEach((element) =>
      click(element, () => jumpToPage(Number(element.dataset.readerIndex))),
    );
    bindPageOrder(list, (from, to) => saveEditorStep(moved(pages, from, to), to));
    observePageThumbnails(list);
  }
  pages.forEach((page, index) => {
    const target = list.children[index]?.querySelector<HTMLElement>('.reader-mini');
    if (!target) return;
    let sheet = $<HTMLCanvasElement>('canvas', target);
    if (!page.marks?.length) {
      sheet?.remove();
      return;
    }
    if (!sheet) {
      const [w, h] = pageDimensions(page),
        scale = 360 / Math.max(w, h);
      sheet = document.createElement('canvas');
      sheet.width = Math.round(w * scale);
      sheet.height = Math.round(h * scale);
      target.append(sheet);
    }
    if (paintedPages.get(sheet) !== page) {
      paintMarks(sheet, page);
      paintedPages.set(sheet, page);
    }
  });
}

// Visible PDF pages and the preview cache

function renderReader(file?: LocalFile): void {
  const media = $('[data-reader-preview]', main);
  if (!media) return;
  const tab = activeTab();
  if (tab && pages.length) {
    tab.state = { pages, index: pageIndex };
    $('[role=tab][aria-selected=true]', main)?.parentElement?.toggleAttribute('data-dirty', unsaved(tab));
  }
  readerRail();
  updateReaderControls();
  const key = JSON.stringify([
    pdfInfoId,
    file?.key,
    pages.map((page) => [page.id, page.rotation]),
    pdfLoadError,
  ]);
  if (!file?.path || !desktop || !pages.length) {
    if (media.dataset.renderKey === key) return;
    media.dataset.renderKey = key;
    if (!file) {
      media.innerHTML =
        '<div class="editor-empty">' +
        icon('picture_as_pdf') +
        '<span>Drop PDFs here or open files in tabs.</span>' +
        '<button type="button" class="editor-action">' +
        icon('open_pdf') +
        '<span>Choose files</span></button></div>';
      click($('button', media), () => choose());
    } else if (desktop)
      media.innerHTML = '<div class="preview-message">' + escape(pdfLoadError || 'Reading PDF.') + '</div>';
    else void showPreview(media, file);
    return;
  }
  renderPageList(media, key);
}
function createPageSurface(page: Page, index: number): HTMLElement {
  const surface = document.createElement('div');
  surface.className = 'pdf-canvas-wrap reader-page';
  const [width, height] = pageDimensions(page);
  surface.style.aspectRatio = width + ' / ' + height;
  surface.style.setProperty('--page-ratio', String(width / height));
  surface.dataset.page = String(index);
  return surface;
}
function makeReaderError(text: string): HTMLElement {
  const error = document.createElement('div');
  error.className = 'reader-error';
  error.textContent = text;
  return error;
}
function showReaderImage(surface: HTMLElement, data: string, index: number): void {
  let image = $<HTMLImageElement>('img', surface);
  if (!image) {
    image = document.createElement('img');
    image.alt = 'Page ' + (index + 1);
    image.decoding = 'async';
    surface.prepend(image);
  }
  image.src = data;
}
function renderPageList(media: HTMLElement, key: string): void {
  const scroller = media.closest<HTMLElement>('[data-reader-scroll]')!;
  media.toggleAttribute('data-fit-page', fitPage);
  media.style.setProperty('--reader-zoom', String(zoom / 100));
  if (media.dataset.renderKey !== key) {
    const position = scroller.scrollTop;
    const restore = media.dataset.source !== pdfSource;
    media.dataset.source = pdfSource;
    media.dataset.renderKey = key;
    const list = document.createElement('div');
    list.dataset.viewerPages = '';
    const fragment = document.createDocumentFragment();
    pages.forEach((page, index) => fragment.append(createPageSurface(page, index)));
    list.append(fragment);
    media.replaceChildren(list);
    const selected = list.children[pageIndex] as HTMLElement;
    const tab = activeTab();
    const offset = tab?.offset ? tab.offset * selected.offsetHeight : -10;
    scroller.scrollTop = paged
      ? sheetTop(scroller, selected)
      : restore
        ? selected.offsetTop + offset
        : position;
    if (restore) scroller.scrollLeft = tab?.left || 0;
    readerJump = { scroller, top: scroller.scrollTop, index: pageIndex };
    let lastWidth = scroller.clientWidth,
      lastHeight = scroller.clientHeight;
    let anchoredPage = pageIndex;
    let anchor = (scroller.scrollTop - selected.offsetTop) / Math.max(selected.offsetHeight, 1);
    scroller.onscroll = () => {
      if (!list.isConnected) return;
      if (scroller.clientWidth === lastWidth && scroller.clientHeight === lastHeight) {
        anchoredPage = pageAt(list, scroller.scrollTop);
        const surface = list.children[anchoredPage] as HTMLElement;
        anchor = (scroller.scrollTop - surface.offsetTop) / Math.max(1, surface.offsetHeight);
      }
      scheduleReader(scroller);
    };
    readerResize?.disconnect();
    readerResize = new ResizeObserver(() => {
      if (!list.isConnected) return;
      if (lastWidth !== scroller.clientWidth || lastHeight !== scroller.clientHeight) {
        lastWidth = scroller.clientWidth;
        lastHeight = scroller.clientHeight;
        const target = list.children[anchoredPage] as HTMLElement;
        scroller.scrollTop = paged
          ? sheetTop(scroller, list.children[pageIndex] as HTMLElement)
          : target.offsetTop + anchor * target.offsetHeight;
        readerJump = { scroller, top: scroller.scrollTop, index: pageIndex };
      }
      scheduleReader(scroller);
    });
    readerResize.observe(scroller);
  }
  scheduleReader(scroller);
}
function scheduleReader(scroller: HTMLElement): void {
  cancelAnimationFrame(readerFrame);
  readerFrame = requestAnimationFrame(() => renderVisiblePages(scroller));
}
let renderingPage = false;
function renderVisiblePages(scroller: HTMLElement): void {
  const list = $('[data-viewer-pages]', scroller);
  if (!list || !list.isConnected || !list.children.length) return;
  const surfaces = list.children;
  const at = (index: number) => surfaces[index] as HTMLElement;
  const top = scroller.scrollTop;
  const first = pageAt(list, top),
    last = pageAt(list, top + scroller.clientHeight - 1);
  if (readerJump?.scroller === scroller && Math.abs(readerJump.top - top) < 1) pageIndex = readerJump.index;
  else {
    readerJump = undefined;
    pageIndex = readingIndex(list, scroller);
  }
  if (fitPage) zoom = Math.round((at(pageIndex).clientWidth * 100) / Math.max(1, list.clientWidth - 24));
  updateReaderControls();
  const keepFrom = Math.max(0, first - 2),
    keepTo = Math.min(surfaces.length - 1, last + 2);
  for (const child of Array.from(
    list.querySelectorAll<HTMLElement>('[data-preview-level],.reader-page:has(canvas)'),
  )) {
    const index = Number(child.dataset.page);
    if (index < keepFrom || index > keepTo) {
      if (activeText && child.contains(activeText.sheet)) activeText.finish();
      child.replaceChildren();
      delete child.dataset.previewLevel;
      delete child.dataset.textState;
    }
  }
  for (let i = first; i <= last; i++) {
    const target = at(i),
      page = pages[i];
    const hidden = page.marks?.filter((mark) => mark.tool === 'redact').map((mark) => mark.points) || [];
    const filter = JSON.stringify(hidden);
    if (target.dataset.redacted !== filter) {
      target.dataset.redacted = filter;
      delete target.dataset.textState;
      $('.pdf-text', target)?.remove();
    }
    if (page.source && !target.dataset.textState) detectPageText(target, page, hidden);
    let sheet = $<HTMLCanvasElement>('canvas', target);
    if (!sheet) {
      sheet = document.createElement('canvas');
      const [w, h] = pageDimensions(page),
        scale = 1400 / Math.max(w, h);
      sheet.width = Math.max(1, Math.round(w * scale));
      sheet.height = Math.max(1, Math.round(h * scale));
      target.append(sheet);
      mountAnnotations(sheet, page.id);
    }
    if (activeStroke?.sheet !== sheet && paintedPages.get(sheet) !== page) {
      paintMarks(sheet, page);
      paintedPages.set(sheet, page);
    }
  }
  queueScan();
  if (renderingPage) return;
  const priority = [pageIndex, ...Array.from({ length: keepTo - keepFrom + 1 }, (_, i) => keepFrom + i)];
  const index = priority.find((i) => {
    const surface = at(i);
    return (
      pages[i]?.source && surface.dataset.previewLevel !== String(displaySize(pages[i], surface.clientWidth))
    );
  });
  if (index === undefined) return;
  const surface = at(index),
    limit = displaySize(pages[index], surface.clientWidth);
  surface.dataset.previewLevel = String(limit);
  renderingPage = true;
  void requestPage(pages[index], limit)
    .then((data) => {
      if (surface.isConnected && surface.dataset.previewLevel === String(limit)) {
        $('.reader-error', surface)?.remove();
        showReaderImage(surface, data, index);
      }
    })
    .catch((error) => {
      if (surface.isConnected) {
        $('.reader-error', surface)?.remove();
        surface.prepend(makeReaderError(message(error)));
      }
    })
    .finally(() => {
      renderingPage = false;
      const active = $('[data-reader-scroll]', main);
      if (current === 'edit-pdf' && active) scheduleReader(active);
    });
}

// Text selection, OCR and annotation input

const lineTools = new Set<Mark['tool']>([
  'line',
  'underline',
  'strikeout',
  'rectangle',
  'oval',
  'arrow',
  'redact',
]);
const vectorTools = new Set<string>(['draw', 'line', 'rectangle', 'oval', 'arrow']);
const colorTools = new Set<string>([...vectorTools, 'highlight', 'text', 'underline', 'strikeout']);

const scans = new Set<Promise<Glyph[]>>();
const textKey = (page: Page) => page.source + '|' + page.number;
function getTextBoxes(page: Page, ocr = false): Promise<Glyph[]> {
  const tab = activeTab();
  if (!desktop || !tab || !page.source || !page.number) return Promise.resolve([]);
  const key = textKey(page);
  const scanned = tab.ocr.get(key);
  if (scanned) return scanned;
  const cached = tab.text.get(key);
  if (!ocr && cached) return cached;
  const request = desktop.core.invoke<Glyph[]>('pdf_reader_text_boxes', {
    path: page.source,
    page: page.number,
    ocr,
  });
  const cache = ocr ? tab.ocr : tab.text;
  if (ocr) scans.add(request);
  else if (cache.size >= 16) cache.delete(cache.keys().next().value!);
  cache.set(key, request);
  void request.then(
    (glyphs) => {
      if (ocr && !glyphs.length) cache.delete(key);
    },
    () => cache.delete(key),
  );
  return request;
}
let scanTimer = 0;
function queueScan(): void {
  // Avoid running OCR on every page passed during a fast scroll.
  window.clearTimeout(scanTimer);
  const page = pages[pageIndex],
    tab = activeTab();
  if (!page?.source || !tab || scans.size || tab.tried.has(textKey(page))) return;
  const surface = $('[data-page="' + pageIndex + '"]', main);
  if (surface?.dataset.textState !== 'empty') return;
  scanTimer = window.setTimeout(() => {
    if (
      surface.isConnected &&
      pages[pageIndex]?.id === page.id &&
      !scans.size &&
      !tab.tried.has(textKey(page))
    )
      void recognizePage(page, true).catch(() => {
        /* The manual OCR action reports engine errors. */
      });
  }, 700);
}
async function recognizePage(page: Page, automatic: boolean): Promise<void> {
  const tab = activeTab();
  if (!tab || !page?.source) return;
  tab.tried.add(textKey(page));
  if (!automatic) notice('Recognizing text…');
  const request = getTextBoxes(page, true);
  updateReaderControls();
  try {
    const glyphs = await request;
    if (current !== 'edit-pdf' || tab !== activeTab()) return;
    for (const surface of $$('[data-page]', main)) {
      const other = pages[Number(surface.dataset.page)];
      if (other?.source === page.source && other.number === page.number) delete surface.dataset.textState;
    }
    scheduleReader($('[data-reader-scroll]', main)!);
    if (!automatic) notice(glyphs.length ? 'Text is ready to select and copy.' : 'No text was recognized.');
  } finally {
    scans.delete(request);
    if (current === 'edit-pdf') {
      updateReaderControls();
      queueScan();
    }
  }
}
function detectPageText(surface: HTMLElement, page: Page, hidden: Point[][]): void {
  const filter = surface.dataset.redacted;
  const tab = activeTab();
  const request = getTextBoxes(page);
  surface.dataset.textState = 'loading';
  void request
    .then((glyphs) => {
      if (
        !surface.isConnected ||
        !surface.dataset.textState ||
        tab !== activeTab() ||
        surface.dataset.redacted !== filter
      )
        return;
      if (hidden.length) {
        glyphs = glyphs.filter(
          ([, quad]) =>
            !hidden.some(([[x, y], [x2, y2]]) => {
              const xs = quad.map((p) => p[0]),
                ys = quad.map((p) => p[1]);
              return (
                Math.max(...xs) > Math.min(x, x2) &&
                Math.min(...xs) < Math.max(x, x2) &&
                Math.max(...ys) > Math.min(y, y2) &&
                Math.min(...ys) < Math.max(y, y2)
              );
            }),
        );
      }
      $('.pdf-text', surface)?.remove();
      surface.dataset.textState = glyphs.length ? 'ready' : hidden.length ? 'redacted' : 'empty';
      if (glyphs.length) {
        const layer = textLayer(glyphs, page.rotation, (page.width || 595) / (page.height || 842));
        if (tab?.query) markMatches(layer, tab.query);
        surface.append(layer);
        if (
          surface.dataset.revealMatch &&
          surface.dataset.revealMatch === tab?.query.trim().toLowerCase() &&
          page.id === pages[pageIndex]?.id
        ) {
          $('[data-match]', layer)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
        delete surface.dataset.revealMatch;
      }
    })
    .catch(() => {
      surface.dataset.textState = 'error';
    })
    .finally(() => {
      if (surface.isConnected && current === 'edit-pdf' && pages[pageIndex]?.id === page.id) {
        updateReaderControls();
        queueScan();
      }
    });
}
async function stageArtwork(art: ArtworkMark, mode: 'sign' | 'image'): Promise<void> {
  const token = pdfInfoId,
    image = new Image();
  image.src = art.url;
  await image.decode();
  if (current !== 'edit-pdf' || token !== pdfInfoId) return;
  placement = image;
  annotationMode = mode;
  updateReaderControls();
}
function startSignature(): void {
  signaturePanel((art) => void stageArtwork(art, 'sign').catch((error) => notice(message(error), true)));
}
function editorWatermark(): void {
  const source = pdfSource;
  const form = document.createElement('div');
  form.className = 'pdf-tool-form';
  form.innerHTML =
    '<label>Watermark text<input class="field" dir="auto" type="text" maxlength="200"></label>' +
    '<button class="inline-button" type="button" data-watermark-image>Choose Image</button><output></output>' +
    '<label>Page range<select class="field"><option value="current">Current page</option><option value="all">All pages</option></select></label>';
  let art: ArtworkMark | undefined;
  click($('[data-watermark-image]', form), async () => {
    const chosen = await chooseArtwork();
    if (!chosen) return;
    art = chosen;
    $('output', form)!.textContent = tr('Image selected');
  });
  showDialog('Add Watermark', form, [
    [
      'Apply',
      async () => {
        if (current !== 'edit-pdf' || pdfSource !== source) return;
        const text = form.querySelector('input')!.value.trim();
        if (!art && !text) throw new Error('Enter watermark text or choose an image.');
        let image: HTMLImageElement | undefined;
        if (art) {
          image = new Image();
          image.src = art.url;
          await image.decode();
        }
        if (current !== 'edit-pdf' || pdfSource !== source) return;
        const all = form.querySelector('select')!.value === 'all';
        saveEditorStep(
          pages.map((page, index) =>
            all || index === pageIndex
              ? {
                  ...page,
                  marks: [
                    ...(page.marks || []),
                    {
                      tool: 'watermark',
                      points: [[0.5, 0.5]],
                      text: art ? undefined : text,
                      image,
                      color: inkColor,
                      size: 90,
                      opacity: 0.25,
                      angle: -30,
                    },
                  ],
                }
              : page,
          ),
          pageIndex,
        );
      },
    ],
  ]);
  localize(form.closest('dialog')!);
}
function paintMarks(sheet: HTMLCanvasElement, page: Page, preview?: Mark): void {
  // The inline editor already paints the text while it has focus.
  const editing = activeText?.sheet === sheet ? activeText.original : undefined;
  drawAnnotations(sheet, page, inkColor, preview, editing);
}

function eraseAnnotation(sheet: HTMLCanvasElement, page: Page, point: Point): void {
  const found = annotationAt(sheet, page, point);
  if (found >= 0) replaceEditorPage({ ...page, marks: page.marks!.filter((_, i) => i !== found) });
}
function bindPan(scroller: HTMLElement): void {
  scroller.style.setProperty('--grabbing-cursor', pdfCursor('grabbing'));
  let origin: { pointer: number; x: number; y: number; left: number; top: number } | undefined;
  scroller.onpointerdown = (event) => {
    if (
      annotationMode !== 'pan' ||
      event.pointerType !== 'mouse' ||
      event.button !== 0 ||
      !(event.target instanceof Element) ||
      !event.target.closest('.reader-page')
    )
      return;
    origin = {
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: scroller.scrollLeft,
      top: scroller.scrollTop,
    };
    scroller.setPointerCapture(event.pointerId);
    scroller.dataset.panning = 'true';
    event.preventDefault();
  };
  scroller.onpointermove = (event) => {
    if (!origin || origin.pointer !== event.pointerId) return;
    scroller.scrollLeft = origin.left + origin.x - event.clientX;
    scroller.scrollTop = origin.top + origin.y - event.clientY;
  };
  scroller.onpointerup =
    scroller.onpointercancel =
    scroller.onlostpointercapture =
      () => {
        origin = undefined;
        delete scroller.dataset.panning;
      };
}
function mountAnnotations(sheet: HTMLCanvasElement, pageId: number | undefined): void {
  let pending: Mark | undefined, pointer: number | undefined;
  let glyphs: Glyph[] | undefined, textRequest: Promise<Glyph[]> | undefined;
  const getPage = () => pages.find((page) => page.id === pageId);
  const position = (event: PointerEvent, page: Page): Point => {
    const box = sheet.getBoundingClientRect();
    const clamp = (n: number) => Math.max(0, Math.min(1, n));
    return pointRotation(
      [clamp((event.clientX - box.left) / box.width), clamp((event.clientY - box.top) / box.height)],
      (360 - page.rotation) % 360,
    );
  };
  const endpoint = (mark: Mark, page: Page, point: Point): Point => {
    if (mark.tool !== 'underline' && mark.tool !== 'strikeout') return point;
    const [x] = pointRotation(point, page.rotation);
    const [, startY] = pointRotation(mark.points[0], page.rotation);
    return pointRotation([x, startY], (360 - page.rotation) % 360);
  };
  const commit = (mark: Mark) => {
    const page = getPage();
    if (page && current === 'edit-pdf') replaceEditorPage({ ...page, marks: [...(page.marks || []), mark] });
  };
  sheet.onpointerdown = (event) => {
    const page = getPage();
    const tool = annotationMode;
    if (
      !event.isPrimary ||
      event.button !== 0 ||
      !page ||
      tool === 'select' ||
      tool === 'pan' ||
      activeStroke ||
      undoAfterMarkup
    )
      return;
    if (pendingMarkup && !textModes.has(tool)) {
      notice('Finishing text selection. Try again in a moment.');
      return;
    }
    event.preventDefault();
    pageIndex = pages.indexOf(page);
    const scroller = sheet.closest<HTMLElement>('[data-reader-scroll]');
    if (scroller) readerJump = { scroller, top: scroller.scrollTop, index: pageIndex };
    updateReaderControls();
    const point = position(event, page);
    if (tool === 'eraser') {
      eraseAnnotation(sheet, page, point);
      return;
    }
    if (tool === 'sign' || tool === 'image') {
      if (!placement) {
        if (tool === 'sign') startSignature();
        return;
      }
      commit({ tool, points: [point], image: placement });
      placement = undefined;
      annotationMode = 'select';
      updateReaderControls();
      return;
    }
    if (tool === 'text') {
      const size = $<HTMLSelectElement>('[data-text-size]', main)!;
      const ctx = sheet.getContext('2d')!;
      const [w, h] = page.rotation % 180 ? [sheet.height, sheet.width] : [sheet.width, sheet.height];
      const original = page.marks
        ?.slice()
        .reverse()
        .find((mark) => mark.box && ctx.isPointInPath(markPath(mark, w, h), point[0] * w, point[1] * h));
      if (original?.box) {
        size.value = String(original.box.size);
        inkColor = original.box.color;
        updateReaderControls();
      }
      const editor = editPageText({
        sheet,
        rotation: page.rotation,
        point: original?.points[0] || point,
        original: original?.box,
        size: Number(size.value),
        color: inkColor,
        onFinish: (position, box) => {
          activeText = undefined;
          const target = getPage();
          if (!target || current !== 'edit-pdf') return;
          if (box === original?.box) {
            if (original) paintMarks(sheet, target);
            return;
          }
          const marks = [...(target.marks || [])];
          const index = original ? marks.indexOf(original) : marks.length;
          if (index < 0) return;
          if (box) marks[index] = { tool: 'text', points: [position], box };
          else marks.splice(index, 1);
          replaceEditorPage({ ...target, marks });
        },
      });
      activeText = { ...editor, original };
      if (original) paintMarks(sheet, page);
      return;
    }
    pending = {
      tool,
      points: [point],
      strokeWidth:
        tool === 'highlight' ? highlighterWidth / 1400 : vectorTools.has(tool) ? penWidth / 1400 : undefined,
      color: tool === 'highlight' ? highlightColor : colorTools.has(tool) ? inkColor : undefined,
    };
    glyphs = undefined;
    textRequest = undefined;
    if (textModes.has(tool)) {
      const stroke = pending;
      textRequest = getTextBoxes(page).catch(() => []);
      void textRequest.then((result) => {
        if (pending === stroke) glyphs = result;
      });
    }
    pointer = event.pointerId;
    sheet.setPointerCapture(event.pointerId);
    activeStroke = { sheet, cancel: cancelStroke };
    updateReaderControls();
  };
  sheet.onpointermove = (event) => {
    const page = getPage();
    if (!pending || !page || event.pointerId !== pointer) return;
    const point = position(event, page);
    if (textModes.has(pending.tool as EditorTool) && glyphs?.length) {
      pending.quads = findTextQuads(glyphs, pending.points[0], point);
      if (!pending.quads.length) pending.quads = undefined;
    }
    if (lineTools.has(pending.tool)) pending.points[1] = endpoint(pending, page, point);
    else if (pending.points.length < 8000) pending.points.push(point);
    paintedPages.delete(sheet);
    paintMarks(sheet, page, pending);
  };
  sheet.onpointerup = (event) => {
    if (event.pointerId !== pointer) return;
    const mark = pending;
    pending = undefined;
    pointer = undefined;
    activeStroke = undefined;
    updateReaderControls();
    const page = getPage();
    if (!mark || !page) return;
    const lastPoint = position(event, page);
    if (textRequest && textModes.has(mark.tool as EditorTool)) {
      const request = textRequest;
      const source = pdfSource,
        token = pdfInfoId;
      const prior = pendingMarkup;
      const completion: Promise<boolean> = Promise.all([prior, request])
        .then(([, result]) => {
          if (pdfInfoId !== token || pdfSource !== source || !getPage() || current !== 'edit-pdf')
            return false;
          const quads = findTextQuads(result, mark.points[0], lastPoint);
          if (quads.length) {
            commit({ ...mark, quads, points: [mark.points[0]] });
            return true;
          }
          if (mark.tool === 'highlight') {
            commit({ ...mark, quads: undefined });
            return true;
          }
          paintMarks(sheet, getPage() || page);
          notice(
            result.length
              ? 'Drag over PDF text to mark it.'
              : 'Use Recognize text on this page, then mark the detected words.',
          );
          return false;
        })
        .catch((error) => {
          notice(message(error), true);
          return false;
        })
        .finally(() => {
          if (pendingMarkup === completion) {
            pendingMarkup = undefined;
            if (current === 'edit-pdf') updateReaderControls();
          }
        });
      pendingMarkup = completion;
      updateReaderControls();
      return;
    }
    if (lineTools.has(mark.tool)) {
      const last = endpoint(mark, page, lastPoint);
      const dx = Math.abs(mark.points[0][0] - last[0]),
        dy = Math.abs(mark.points[0][1] - last[1]);
      const box = mark.tool === 'redact' || mark.tool === 'rectangle' || mark.tool === 'oval';
      if (box ? dx < 0.002 || dy < 0.002 : Math.hypot(dx, dy) < 0.002) {
        paintMarks(sheet, page);
        return;
      }
      mark.points[1] = last;
    }
    if (mark.tool === 'draw') {
      const [width, height] = page.rotation % 180 ? [sheet.height, sheet.width] : [sheet.width, sheet.height];
      commit({ ...mark, ...inkStroke(mark.points, smartInk, width, height) });
    } else commit(mark);
  };
  function cancelStroke(): void {
    if (!pending) return;
    const id = pointer;
    pending = undefined;
    pointer = undefined;
    activeStroke = undefined;
    if (id !== undefined && sheet.hasPointerCapture(id)) sheet.releasePointerCapture(id);
    const page = getPage();
    if (page) paintMarks(sheet, page);
    updateReaderControls();
  }
  sheet.onpointercancel = sheet.onlostpointercapture = (event) => {
    if (event.pointerId === pointer) cancelStroke();
  };
}

// Export and text extraction

async function savePages(singlePage = false): Promise<void> {
  activeText?.finish();
  if (pendingMarkup && current === 'edit-pdf') {
    const source = pdfSource;
    await pendingMarkup;
    if (current !== 'edit-pdf' || pdfSource !== source) return;
  }
  if (!pages.length) throw new Error('Open a PDF with the local PDF engine first.');
  if (!desktop) throw new Error('Open Malafaty Desktop to save page changes.');
  const file = selection()[0];
  if (!file?.path) throw new Error('Open a PDF first.');
  if (current !== 'edit-pdf') {
    await enqueue('organize-pages', {
      pages: pages.map((p) => p.number),
      rotations: pages.map((p) => p.rotation),
    });
    return;
  }
  if (editorSaving) return;
  const snapshot = singlePage ? [pages[pageIndex]] : pages,
    tab = activeTab();
  editorSaving = true;
  updateReaderControls();
  try {
    const suffix = singlePage ? '_page_' + (pageIndex + 1) : '_edited';
    const output = await desktop.core.invoke<string | null>('choose_save', {
      name: stem(file.name) + suffix + '.pdf',
    });
    if (!output) return;
    const edits = snapshot.map((page) => {
      const { source, number, rotation, width = 595, height = 842, marks } = page;
      const redact = Boolean(marks?.some((mark) => mark.tool === 'redact'));
      const vectorMark = (mark: Mark) => mark.quads || vectorTools.has(mark.tool);
      const vectors = redact
        ? []
        : (marks || []).flatMap<{
            tool: string;
            color: string;
            points: Point[];
            style?: string;
            width?: number;
          }>((mark) => {
            const color = mark.color || '#4338ca';
            const points = (values: Point[]) => values.map((point) => pointRotation(point, rotation));
            if (mark.quads)
              return mark.quads.map((quad) => ({
                tool: 'text-mark',
                style: mark.tool,
                color,
                points: points(quad),
              }));
            return vectorTools.has(mark.tool)
              ? [
                  {
                    tool: mark.tool,
                    points: points(mark.points),
                    color,
                    width: mark.strokeWidth ?? defaultStrokeWidth,
                  },
                ]
              : [];
          });
      const raster = redact ? marks : marks?.filter((mark) => !vectorMark(mark));
      let overlay = null;
      if (raster?.length) {
        const sheet = document.createElement('canvas');
        const [w, h] = pageDimensions(page),
          scale = 2400 / Math.max(w, h);
        sheet.width = Math.max(1, Math.round(w * scale));
        sheet.height = Math.max(1, Math.round(h * scale));
        paintMarks(sheet, { ...page, marks: raster });
        overlay = sheet.toDataURL('image/png').split(',')[1];
      }
      return { source, number, rotation, width, height, overlay, redact, vectors };
    });
    const saved = await desktop.core.invoke<string>('save_pdf_edits', { output, edits });
    if (tab && !singlePage) {
      tab.saved = snapshot;
      renderTabs();
    }
    notice('Saved ' + basename(saved) + '.', false, saved);
  } finally {
    editorSaving = false;
    if (current === 'edit-pdf') updateReaderControls();
  }
}
function bindOcr(): void {
  addPicker('Open scan');
  const language = $<HTMLSelectElement>('select', main);
  const text = $<HTMLTextAreaElement>('#ocr-output', main)!;
  text.oninput = () => {
    ocrText = text.value;
  };
  action('Copy Text', async () => {
    if (!text.value.trim()) {
      notice('There is no text to copy.');
      return;
    }
    await navigator.clipboard.writeText(text.value);
    notice('Copied extracted text.');
  });
  const exportButton = leading('Export');
  if (exportButton) {
    exportButton.innerHTML = icon('download') + ' Export TXT';
    click(exportButton, () => saveText('extracted-text.txt', text.value, 'text/plain;charset=utf-8'));
  }
  const run = () =>
    enqueue('ocr-pdf', { language: ['eng+ara', 'eng', 'ara', 'fra'][language?.selectedIndex ?? 0] || 'eng' });
  action('Run OCR', run);
}

// Settings and About

function updateLandscapes(): void {
  const light = document.documentElement.dataset.theme === 'light';
  for (const target of $$('.theme-sample,.panorama', main)) {
    const key = target.dataset.landscape || settings.palette;
    const scene = key + '-' + (light ? 'day' : 'night');
    if (target.dataset.scene === scene) continue;
    target.dataset.scene = scene;
    target.querySelector(':scope > svg')?.remove();
    target.insertAdjacentHTML('afterbegin', landscape(key, target.classList.contains('theme-sample'), light));
  }
}

function bindPreferenceTabs(): void {
  const view = main;
  const tabs = $$<HTMLButtonElement>('.pref-tabs [role=tab]', view);
  const select = (index: number) => {
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
      $('#' + tab.getAttribute('aria-controls'), view)!.hidden = i !== index;
    });
    if (tabs[index].id === 'tab-engines' && desktop) {
      void engineInventory()
        .then(({ engines, canInstall }) => {
          if (view.isConnected) updateComponentRows(view, engines, canInstall);
        })
        .catch((error) => {
          if (view.isConnected) notice(message(error), true);
        });
    }
  };
  tabs.forEach((tab, i) => {
    tab.onclick = () => select(i);
    tab.onkeydown = (event) => {
      const forward = document.dir === 'rtl' ? -1 : 1;
      const step = event.key === 'ArrowRight' ? forward : event.key === 'ArrowLeft' ? -forward : 0;
      const index =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? tabs.length - 1
            : step
              ? (i + step + tabs.length) % tabs.length
              : -1;
      if (index < 0) return;
      event.preventDefault();
      select(index);
      tabs[index].focus();
    };
  });
}

function bindSettings(): void {
  bindPreferenceTabs();
  const windows = !!desktop && /Windows/i.test(navigator.userAgent);
  if (windows) $('[data-platform]', main)!.textContent = 'Windows integration';
  if (quitOnClose) $('[data-close-note]', main)!.textContent = 'Closing the window quits Malafaty.';
  for (const item of $$('[data-windows]', main)) item.hidden = !windows;
  for (const item of $$('[data-desktop]', main)) item.hidden = !desktop;
  const language = languagePicker();
  language.setAttribute('aria-labelledby', 'pref-language');
  $('[data-language-picker]', main)!.append(language);
  const material = $<HTMLSelectElement>('[data-backdrop]', main)!;
  material.value = settings.material;
  material.onchange = () => {
    settings.material = material.value;
    settingsChanged();
  };
  for (const radio of $$<HTMLInputElement>('[data-theme-mode]', main)) {
    radio.checked = radio.value === settings.theme;
    radio.onchange = () => {
      if (radio.checked) {
        settings.theme = radio.value;
        settingsChanged();
      }
    };
  }
  const options = $('.theme-options', main)!;
  for (const [key, { name }] of Object.entries(landscapes)) {
    const label = document.createElement('label');
    label.innerHTML =
      '<input type="radio" name="color-theme" value="' +
      key +
      '">' +
      '<span class="theme-sample" data-landscape="' +
      key +
      '" translate="no" aria-hidden="true">' +
      icon('pref_ok') +
      '</span>' +
      '<span>' +
      name +
      '</span>';
    const radio = label.querySelector('input')!;
    radio.checked = key === settings.palette;
    radio.onchange = () => {
      if (radio.checked) {
        settings.palette = key;
        settingsChanged();
      }
    };
    options.append(label);
  }
  updateLandscapes();
  function bindSwitch(selector: string, key: 'borderless' | 'minimizeToTray' | 'reveal') {
    const control = $<HTMLInputElement>(selector, main)!;
    control.checked = settings[key];
    control.disabled = key !== 'borderless' && !desktop;
    control.onchange = () => {
      settings[key] = control.checked;
      settingsChanged();
    };
  }
  bindSwitch('[data-borderless-switch]', 'borderless');
  bindSwitch('[data-minimize-tray]', 'minimizeToTray');
  bindSwitch('[data-reveal-folder]', 'reveal');
  const folder = $<HTMLInputElement>('[data-output-folder]', main)!;
  folder.value = settings.folder;
  folder.placeholder = desktop ? 'Default output folder' : 'Browser downloads';
  if (desktop) folder.title = settings.folder || 'Documents / Malafaty v3 / Output';
  const naming = $<HTMLInputElement>('[data-naming]', main)!;
  const example = $('[data-name-example]', main)!;
  const updateExample = () => {
    example.textContent =
      (naming.value.trim() || defaults.naming).replaceAll('{filename}', 'Lecture') + '.pdf';
  };
  naming.value = settings.naming;
  updateExample();
  naming.oninput = updateExample;
  naming.onchange = () => {
    settings.naming = naming.value.trim() || defaults.naming;
    naming.value = settings.naming;
    settingsChanged();
  };
  click($('[data-browse-folder]', main), chooseFolder);
  click($('[data-clear-cache]', main), () => {
    if (active) throw new Error('Wait for the current job to finish.');
    readerImages.clear();
    notice('Preview cache cleared.');
  });
  click($('[data-quit-app]', main), requestQuit);
  click($('[data-enable-explorer]', main), async () => {
    if (!windows) return;
    await desktop!.core.invoke<void>('enable_explorer_menus');
    notice('Explorer menus enabled. Open Show more options for Convert to.');
  });
  click($('[data-reset-settings]', main), () => {
    showDialog('Reset settings', 'Restore the default Malafaty settings?', [
      [
        'Reset to defaults',
        async () => {
          Object.assign(settings, defaults);
          settingsChanged();
          await render();
        },
      ],
    ]);
  });
  for (const install of $$('[data-install]', main))
    click(install, () => manageEngines(install.dataset.install));
  click($('[data-check-engines]', main), () => manageEngines());
  click($('[data-show-languages]', main), () => showFormats(true));
}

function showFormats(languagesOnly = false): void {
  const body = languagesOnly ? document.createElement('p') : templateBody('format-details');
  const status = languagesOnly ? body : $('[data-available-languages]', body)!;
  if (!languagesOnly) {
    const types = (image: boolean) =>
      extensions
        .filter((x) => isImage('file.' + x) === image)
        .join(', ')
        .toUpperCase();
    $('[data-documents]', body)!.textContent = types(false);
    $('[data-images]', body)!.textContent = types(true);
  }
  status.textContent = 'Checking…';
  const dialog = showDialog(languagesOnly ? 'OCR languages' : 'Formats & OCR languages', body, [], 'Done');
  dialog.classList.add('pref-dialog');
  localize(dialog);
  if (!desktop) {
    status.textContent = 'Available languages depend on your Tesseract installation';
    return;
  }
  const labels: Record<string, string> = { eng: 'English', ara: 'Arabic', fra: 'French' };
  void desktop.core
    .invoke<string[]>('ocr_languages')
    .then((languages) => {
      status.textContent = languages.length
        ? languages.map((code) => tr(labels[code] || code)).join(' · ')
        : 'No supported OCR languages installed.';
    })
    .catch(() => {
      status.textContent = 'Could not check OCR languages.';
    });
}

function templateBody(id: string): HTMLElement {
  const template = $<HTMLTemplateElement>('#' + id, main)!;
  const body = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
  hydrateIcons(body);
  return body;
}

function bindAbout(): void {
  updateLandscapes();
  click($('[data-welcome-tour]', main), welcome);
  click($('[data-check-updates]', main), () => announceUpdate(true));
  click($('[data-check-engines]', main), () => manageEngines());
  click($('[data-formats]', main), () => showFormats());
  click($('[data-credits]', main), () => {
    const dialog = showDialog('Open-source licenses', templateBody('license-details'), [], 'Done');
    dialog.classList.add('pref-dialog');
    localize(dialog);
  });
}

// Job execution, progress and saved history

function bindQueue(): void {
  const pause = $('#pause-all-btn', main);
  click(pause, () => {
    queuePaused = !queuePaused;
    if (pause)
      pause.innerHTML =
        icon(queuePaused ? 'play_arrow' : 'pause_circle') + (queuePaused ? ' Resume Queue' : ' Pause Queue');
    if (!queuePaused) void nextJob();
    renderQueue();
  });
  if (pause)
    pause.innerHTML =
      icon(queuePaused ? 'play_arrow' : 'pause_circle') + (queuePaused ? ' Resume Queue' : ' Pause Queue');
  action('Clear Completed', () => {
    for (let i = history.length - 1; i >= 0; i--) if (history[i].state === 'completed') history.splice(i, 1);
    for (let i = historical.length - 1; i >= 0; i--)
      if (historical[i].state === 'completed') historical.splice(i, 1);
    persistHistory();
    renderQueue();
  });
  action('Open Output Folder', () => reveal(settings.folder || latestResult()?.outputs[0]));
  const summary = $('h1 + p', main);
  if (summary) summary.dataset.queueSummary = '';
  $$<HTMLButtonElement>('[role=tab]', main).forEach((tab, index) =>
    click(tab, () => {
      filterHistory = ['all', 'completed', 'failed'][index];
      selectTab(tab);
      renderQueue();
    }),
  );
  const selected = $$('[role=tab]', main)[['all', 'completed', 'failed'].indexOf(filterHistory)];
  if (selected) selectTab(selected);
  const search = $<HTMLInputElement>('#history-search', main);
  if (search) {
    search.value = filterHistoryText;
    search.oninput = () => {
      filterHistoryText = search.value;
      renderQueue();
    };
  }
}
function updateQueueCount(): void {
  const count = history.filter((job) => job.state === 'running' || job.state === 'queued').length;
  const el = $('[data-component-id="badge-numeric"]');
  if (el) {
    el.textContent = String(count);
    el.hidden = !count;
  }
  $('[data-title-queue]')?.setAttribute('aria-label', 'Conversion queue: ' + count + ' active tasks');
}
function persistHistory(): void {
  const saved = history
    .filter((job) => ['completed', 'failed', 'cancelled'].includes(job.state))
    .slice()
    .reverse()
    .map((job) => ({
      name: job.name,
      operation: job.task.operation,
      state: job.state,
      date: job.date,
      outputs: job.result?.outputs || [],
      error: job.error,
    }));
  store('history', [...saved, ...historical].slice(0, 100));
}
function latestResult(view?: Route): Result | undefined {
  return history
    .slice()
    .reverse()
    .find((item) => item.state === 'completed' && (!view || item.view === view))?.result;
}
async function reveal(path?: string): Promise<void> {
  if (!desktop) {
    notice('Check your browser’s downloads for exported files.');
    return;
  }
  if (!path) {
    notice('Choose an output folder in Settings.');
    return;
  }
  await desktop.core.invoke('open_result', { path, reveal: true });
}
async function openOutput(path?: string): Promise<void> {
  if (!desktop) {
    notice('Open the file from your browser’s downloads.');
    return;
  }
  if (!path) throw new Error('There is no output file to open.');
  if (ext(path) === 'pdf') {
    openDocuments([fromPath(path)]);
    return;
  }
  await desktop.core.invoke('open_result', { path, reveal: false });
}
function renderQueue(): void {
  if (current !== 'queue') return;
  const queue = section('Active conversion queue')!;
  let list = $('[data-active-jobs]', queue);
  if (!list) {
    queue.querySelectorAll('.queue-job').forEach((el) => el.remove());
    list = document.createElement('div');
    list.className = 'flex flex-col gap-3';
    list.dataset.activeJobs = '';
    queue.append(list);
  }
  const activeJobs = history.filter((item) => ['queued', 'running'].includes(item.state));
  const summary = $('[data-queue-summary]', main);
  if (summary)
    summary.textContent =
      activeJobs.length +
      ' active job' +
      (activeJobs.length === 1 ? '' : 's') +
      (queuePaused ? ' · Queue paused' : '');
  list.innerHTML = activeJobs.length
    ? activeJobs
        .map(
          (job) =>
            '<article class="bg-dark-surface-elevated border rounded-lg overflow-hidden"><div class="flex items-center justify-between px-4 py-3">' +
            '<div class="min-w-0"><div class="truncate text-title-md">' +
            escape(job.name) +
            '</div><div class="text-body-sm text-dark-on-surface-variant">' +
            escape(
              (job.state === 'running' ? 'Processing' : queuePaused ? 'Paused' : 'Queued') +
                ' · ' +
                job.task.operation,
            ) +
            '</div></div>' +
            quick('Cancel', 'close', 'data-cancel="' + job.task.id + '"') +
            '</div>' +
            (job.state === 'running' ? '<div class="job-meter"></div>' : '') +
            '</article>',
        )
        .join('')
    : empty('No active jobs.');
  $$('[data-cancel]', list).forEach((el) =>
    click(el, () => cancelJob(activeJobs.find((j) => j.task.id === el.dataset.cancel)!)),
  );
  const body = $('#history-body', main)!;
  const records = [
    ...history
      .filter((job) => !activeJobs.includes(job))
      .slice()
      .reverse()
      .map((job) => ({
        name: job.name,
        operation: job.task.operation,
        date: job.date,
        state: job.state,
        outputs: job.result?.outputs || [],
        error: job.error,
        job,
      })),
    ...historical.map((row) => ({ ...row, job: undefined })),
  ].filter(
    (item) =>
      (filterHistory === 'all' || item.state === filterHistory) &&
      item.name.toLowerCase().includes(filterHistoryText.toLowerCase()),
  );
  const count = body.closest('table')!.querySelectorAll('thead th').length || 6;
  body.innerHTML = records.length
    ? records
        .map((item, i) => {
          const cells = [
            escape(item.name),
            escape(item.operation),
            item.outputs.length + ' output' + (item.outputs.length === 1 ? '' : 's'),
            '<span class="' +
              (item.state === 'completed'
                ? 'text-success'
                : item.state === 'failed'
                  ? 'text-error'
                  : 'text-warning') +
              '">' +
              escape(item.state) +
              '</span>',
            escape(new Date(item.date).toLocaleString()),
            item.outputs.length
              ? quick('Open', 'folder_open', 'data-result="' + i + '"')
              : item.job && item.job.task.files.length > 0 && item.state === 'failed'
                ? quick('Retry', 'refresh', 'data-retry="' + i + '"')
                : '',
          ];
          return (
            '<tr class="border-t border-dark-outline-variant">' +
            cells
              .slice(0, count)
              .map(
                (cell, i) =>
                  '<td class="px-3 py-2" title="' +
                  (i === 3 ? escape(item.error || '') : '') +
                  '">' +
                  cell +
                  '</td>',
              )
              .join('') +
            '</tr>'
          );
        })
        .join('')
    : '<tr><td colspan="' + count + '">' + empty('Finished conversions will appear here.') + '</td></tr>';
  $$('[data-result]', body).forEach((el) =>
    click(el, () => openOutput(records[Number(el.dataset.result)].outputs[0])),
  );
  $$('[data-retry]', body).forEach((el) =>
    click(el, () => {
      const old = records[Number(el.dataset.retry)].job!;
      addJob({ ...old.task, id: jobId() }, old.view);
    }),
  );
}
async function enqueue(operation: string, options: Partial<Task> = {}, minimum = 1): Promise<void> {
  const files = selection();
  if (files.length < minimum)
    throw new Error(minimum > 1 ? 'Add at least ' + minimum + ' files.' : 'Select a file first.');
  if (!desktop && !['convert', 'batch'].includes(operation))
    throw new Error('Open Malafaty Desktop to use this PDF or OCR tool.');
  if (current === 'convert' && !options.target) throw new Error('Select an output format.');
  addJob(
    {
      id: jobId(),
      operation,
      files: files.slice(),
      folder: settings.folder,
      name: settings.naming,
      ...options,
    },
    current,
  );
}
function jobId(): string {
  // getRandomValues is also available in webviews without secure-context randomUUID.
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join(
    '',
  );
}
function addJob(task: Task, view: Route): void {
  history.push({
    task,
    state: 'queued',
    date: Date.now(),
    name: task.files.length === 1 ? task.files[0].name : task.files.length + ' files',
    controller: new AbortController(),
    view,
  });
  refreshJobStatus();
  void nextJob();
}
async function cancelJob(job: Job): Promise<void> {
  if (job.state === 'queued') {
    job.state = 'cancelled';
    persistHistory();
    refreshJobStatus();
    return;
  }
  if (job.state !== 'running') return;
  job.controller.abort();
  if (desktop) await desktop.core.invoke('cancel_task', { id: job.task.id });
}
async function nextJob(): Promise<void> {
  if (active || queuePaused) return;
  const job = history.find((item) => item.state === 'queued');
  if (!job) return;
  active = job;
  job.state = 'running';
  refreshJobStatus();
  try {
    job.result = await execute(job.task, job.controller.signal);
    job.state = 'completed';
    if (job.task.operation === 'ocr-pdf') {
      const extracted = job.result.text || '';
      if (selection('ocr-pdf')[0]?.key === job.task.files[0]?.key) {
        ocrText = extracted;
        if (current === 'ocr-pdf') $<HTMLTextAreaElement>('#ocr-output', main)!.value = extracted;
      }
      notice(extracted ? 'Text extraction complete.' : 'No text was recognized.');
    } else {
      notice(
        'Saved ' + job.result.outputs.length + (job.result.outputs.length === 1 ? ' file.' : ' files.'),
        false,
        job.result.outputs[0],
      );
      if (settings.reveal && desktop && job.result.outputs[0])
        void reveal(job.result.outputs[0]).catch((e) => notice(message(e), true));
    }
  } catch (error) {
    job.state = job.controller.signal.aborted ? 'cancelled' : 'failed';
    job.error = job.state === 'cancelled' ? 'Cancelled' : message(error);
    notice(job.error, job.state === 'failed');
  } finally {
    const protectedTask = Boolean(job.task.password);
    delete job.task.password;
    if (protectedTask) job.task.files = [];
    active = undefined;
    persistHistory();
    refreshJobStatus();
    void nextJob();
  }
}
function refreshJobStatus(): void {
  updateQueueCount();
  renderQueue();
  if (!main) return;
  const job = history
    .slice()
    .reverse()
    .find((item) => item.view === current);
  const running = job?.state === 'queued' || job?.state === 'running';
  if (current === 'convert') {
    const progress = $('#conv-progress-box', main);
    setVisible(progress, Boolean(running));
    if (running)
      $('#conv-status-text', main)!.textContent = job?.state === 'queued' ? 'Queued…' : 'Converting locally…';
    setVisible($('#conv-complete-box', main), Boolean(job?.state === 'completed'));
  }
  if (current === 'batch') {
    setVisible($('#batch-progress-box', main), Boolean(running));
    if (running) {
      $('#batch-status-text', main)!.textContent = 'Processing images locally…';
    }
  }
  for (const [view, id] of [
    ['merge-pdf', 'merge-status'],
    ['split-pdf', 'split-status'],
    ['compress-pdf', 'compress-status'],
    ['protect-pdf', 'protect-status'],
  ]) {
    if (current !== view) continue;
    const status = $('#' + id, main);
    setVisible(status, job?.state === 'completed');
    if (status && job?.state === 'completed') {
      const glyph = job.task.operation === 'protect' ? 'verified_user' : 'check_circle';
      status.innerHTML =
        icon(glyph) +
        ' ' +
        escape(
          (job.result?.outputs.length || 0) +
            ' PDF output' +
            (job.result?.outputs.length === 1 ? '' : 's') +
            ' saved',
        );
    }
  }
  if (running) {
    const id = current === 'batch' ? 'batch-progress-box' : current === 'convert' ? 'conv-progress-box' : '';
    const progress = id ? $('#' + id, main) : null;
    if (progress && !$('.job-meter', progress)) {
      const meter = document.createElement('div');
      meter.className = 'job-meter';
      progress.append(meter);
    }
  }
}
