// Route keys appear in URL fragments and saved preferences. Keep them stable
// when changing a label, and add an alias for any retired route.

export const pdfToolRoutes = {
  'crop-pdf': ['Crop PDF', 'crop'],
  'pdf-bookmarks': ['Edit Bookmarks', 'bookmarks'],
  'pdf-contents': ['Table of Contents', 'toc'],
  'pdf-numbers': ['Page Numbers', 'pin'],
  'pdf-watermark': ['Add Watermark', 'water_drop'],
  'pdf-header-footer': ['Header & Footer', 'header_footer'],
  'pdf-invert': ['Invert Colors', 'contrast'],
  'pdf-background': ['Background Color', 'background_color'],
  'pdf-text-color': ['Change Text Color', 'format_color_text'],
  'pdf-stamps': ['Add Stamps', 'stamp'],
  'pdf-remove-annotations': ['Remove Annotations', 'ink_eraser'],
  'pdf-form-filler': ['Form Filler', 'check_box'],
  'pdf-form-creator': ['Form Creator', 'form_creator'],
  'pdf-blank-pages': ['Remove Blank Pages', 'blank_pages'],
  'pdf-deskew': ['Deskew PDF', 'deskew'],
  'pdf-layers': ['OCG Manager', 'layers'],
} as const;

export const routes = {
  home: ['Home', 'home'],
  tools: ['All tools', 'grid_view'],
  recent: ['Recent files', 'view_list'],
  convert: ['File Converter', 'sync_alt'],
  import: ['File Import', 'cloud_upload'],
  queue: ['Conversion Queue & History', 'queue'],
  'merge-pdf': ['Merge PDF', 'call_merge'],
  'split-pdf': ['Split PDF', 'content_cut'],
  'compress-pdf': ['Compress PDF', 'compress'],
  'edit-pdf': ['Edit PDF', 'edit_document'],
  'organize-pages': ['Organize Pages', 'view_agenda'],
  'ocr-pdf': ['OCR & Text Extraction', 'document_scanner'],
  'protect-pdf': ['Protect & Unlock PDF', 'lock'],
  markdown: ['Markdown & HTML', 'code'],
  batch: ['Batch Image Processing', 'batch_tools'],
  settings: ['Settings', 'settings'],
  about: ['About Malafaty', 'info'],
  'sign-pdf': ['Sign PDF', 'sign_pdf'],
  ...pdfToolRoutes,
} as const;
export type Route = keyof typeof routes;

// Home uses these keys for pinned conversions and drag-and-drop targets.
export const shortcuts: Record<
  string,
  { name: string; target: string; route: Route; icons: [string, string] }
> = {
  'pdf-to-word': {
    name: 'PDF to Word',
    target: 'docx',
    route: 'convert',
    icons: ['picture_as_pdf', 'description'],
  },
  'pdf-to-text': {
    name: 'PDF to Text',
    target: 'txt',
    route: 'convert',
    icons: ['picture_as_pdf', 'article'],
  },
  'pdf-to-excel': {
    name: 'PDF to Excel',
    target: 'xlsx',
    route: 'convert',
    icons: ['picture_as_pdf', 'table_chart'],
  },
  'png-to-jpg': { name: 'PNG to JPG', target: 'jpg', route: 'convert', icons: ['image', 'photo_library'] },
  'images-to-pdf': {
    name: 'Images to PDF',
    target: 'pdf',
    route: 'convert',
    icons: ['collections', 'picture_as_pdf'],
  },
  'jpg-to-webp': {
    name: 'JPG to WebP',
    target: 'webp',
    route: 'convert',
    icons: ['image', 'auto_awesome_mosaic'],
  },
};
export const aliases: Record<string, Route> = {
  'pdf-tools': 'edit-pdf',
  'pdf-viewer': 'edit-pdf',
  documents: 'convert',
  images: 'batch',
  'img-convert': 'batch',
  'img-resize': 'batch',
};
export const defaultPins = Object.keys(shortcuts);
export const targets: Record<string, string> = {
  pdf: 'PDF',
  docx: 'Word Document',
  xlsx: 'Excel Spreadsheet',
  jpg: 'JPEG',
  png: 'PNG',
  webp: 'WebP',
  md: 'Markdown',
  html: 'HTML',
  txt: 'Plain Text',
};

// All tools shares its labels and icons with the command palette.
export const toolGroups: [string, Route[]][] = [
  ['Edit & sign', ['edit-pdf', 'sign-pdf', 'pdf-remove-annotations', 'protect-pdf', 'ocr-pdf', 'pdf-stamps']],
  ['Pages', ['merge-pdf', 'split-pdf', 'organize-pages', 'crop-pdf', 'pdf-blank-pages', 'pdf-deskew']],
  [
    'Structure',
    ['pdf-contents', 'pdf-bookmarks', 'pdf-header-footer', 'pdf-numbers', 'pdf-layers', 'compress-pdf'],
  ],
  [
    'Design & forms',
    [
      'pdf-watermark',
      'pdf-background',
      'pdf-text-color',
      'pdf-invert',
      'pdf-form-filler',
      'pdf-form-creator',
    ],
  ],
  ['More tools', ['convert', 'batch', 'markdown', 'import', 'queue', 'recent']],
];
export const shortNames: Partial<Record<Route, string>> = {
  'merge-pdf': 'Merge',
  'compress-pdf': 'Compress',
  'pdf-contents': 'Contents',
  'sign-pdf': 'Sign',
  'ocr-pdf': 'Scan to text',
  'pdf-remove-annotations': 'Remove marks',
  'organize-pages': 'Organize',
  'pdf-blank-pages': 'Blank pages',
  'split-pdf': 'Split',
  'crop-pdf': 'Crop',
  'pdf-watermark': 'Watermark',
  'pdf-text-color': 'Text color',
  'pdf-background': 'Background',
  'pdf-bookmarks': 'Bookmarks',
  'pdf-layers': 'Layers',
  'protect-pdf': 'Protect & unlock',
  'pdf-header-footer': 'Header & footer',
  batch: 'Batch images',
  queue: 'Queue',
  convert: 'Convert',
  import: 'Open files',
};
