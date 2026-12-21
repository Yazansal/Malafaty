export type LocalFile = { key: string; name: string; path?: string; file?: File };
export type Task = {
  id: string;
  operation: string;
  files: LocalFile[];
  target?: string;
  folder?: string;
  name?: string;
  ranges?: string[];
  quality?: number;
  width?: number;
  preset?: string;
  password?: string;
  encryption?: number;
  permissions?: boolean[];
  language?: string;
  pages?: number[];
  rotations?: number[];
};
export type Result = { outputs: string[]; text?: string };
type TauriWindow = {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  close(): Promise<void>;
  onCloseRequested(handler: (event: { preventDefault(): void }) => void): Promise<() => void>;
  onDragDropEvent(
    handler: (event: { payload: { type: string; paths?: string[] } }) => void,
  ): Promise<() => void>;
};
declare global {
  interface Window {
    __TAURI__?: {
      core: { invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> };
      event?: { listen(event: string, handler: () => void): Promise<() => void> };
      window: { getCurrentWindow(): TauriWindow };
    };
  }
}
export const desktop = window.__TAURI__;
const images = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff', 'ico', 'avif', 'heic', 'svg'];
const documents = ['pdf', 'docx', 'txt', 'md', 'markdown', 'html', 'htm'];
export const extensions = [...images, ...documents];
export const ext = (name: string) => name.split('.').pop()?.toLowerCase() || '';
export const isImage = (name: string) => images.includes(ext(name));
export const accepts = (name: string) => extensions.includes(ext(name));
export const basename = (path: string) => path.split(/[\\/]/).pop() || path;
export const stem = (name: string) => name.replace(/\.[^.]+$/, '');
export const fromPath = (path: string): LocalFile => ({ key: path, name: basename(path), path });
export const fromFile = (file: File): LocalFile => ({
  key: file.webkitRelativePath || [file.name, file.size, file.lastModified].join(':'),
  name: file.name,
  file,
});
export const fileIcon = (name: string): [string, string] => {
  const type = ext(name);
  if (type === 'pdf') return ['picture_as_pdf', 'pdf'];
  if (isImage(name)) return ['image', 'image'];
  if (type === 'xlsx') return ['table_chart', 'excel'];
  if (type === 'txt') return ['article', 'word'];
  if (['md', 'markdown', 'htm', 'html'].includes(type)) return ['code', 'word'];
  return ['description', 'word'];
};
export function fileSize(bytes?: number): string {
  if (bytes === undefined) return '';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}
export function escape(value: unknown): string {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] || c,
  );
}
function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export async function saveText(name: string, text: string, mime: string): Promise<void> {
  if (desktop) {
    const path = await desktop.core.invoke<string | null>('choose_save', { name });
    if (path) await desktop.core.invoke('save_text', { path, text });
  } else download(new Blob([text], { type: mime }), name);
}
function inlineMarkdown(line: string): string {
  return escape(line)
    .replace(/\x60([^\x60]+)\x60/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>');
}
export function markdown(text: string): string {
  const out: string[] = [];
  let block = '';
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('\x60\x60\x60')) {
      if (block === 'pre') {
        out.push('</code></pre>');
        block = '';
      } else {
        if (block) out.push('</' + block + '>');
        out.push('<pre><code>');
        block = 'pre';
      }
      continue;
    }
    if (block === 'pre') {
      out.push(escape(line) + '\n');
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    const list = line.match(/^([-*]|\d+\.)\s+(.*)$/);
    const next = list ? (/^\d/.test(list[1]) ? 'ol' : 'ul') : '';
    if (next !== block) {
      if (block) out.push('</' + block + '>');
      if (next) out.push('<' + next + '>');
      block = next;
    }
    if (list) out.push('<li>' + inlineMarkdown(list[2]) + '</li>');
    else if (heading)
      out.push('<h' + heading[1].length + '>' + inlineMarkdown(heading[2]) + '</h' + heading[1].length + '>');
    else if (line.startsWith('> '))
      out.push('<blockquote>' + inlineMarkdown(line.slice(2)) + '</blockquote>');
    else if (line.trim()) out.push('<p>' + inlineMarkdown(line) + '</p>');
  }
  if (block === 'pre') out.push('</code></pre>');
  else if (block) out.push('</' + block + '>');
  return out.join('\n');
}
export function htmlDocument(contents: string): string {
  return (
    '<!doctype html><html lang="en"><meta charset="utf-8"><title>Malafaty export</title><body>' +
    contents +
    '</body></html>'
  );
}
async function canvasConvert(
  file: File,
  target: string,
  width: number | undefined,
  quality: number | undefined,
  preset?: string,
) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  try {
    const percent = Number(preset?.replace('%', ''));
    canvas.width = Math.max(
      1,
      width ? Math.min(width, 16384) : percent ? Math.round((bitmap.width * percent) / 100) : bitmap.width,
    );
    canvas.height = Math.max(1, Math.round((bitmap.height * canvas.width) / bitmap.width));
    if (canvas.width * canvas.height > 80_000_000)
      throw new Error('The image is too large for browser conversion.');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image conversion is unavailable.');
    if (target === 'jpg') {
      context.fillStyle = 'white';
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const mime = 'image/' + (target === 'jpg' ? 'jpeg' : target);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, mime, (quality ?? 85) / 100),
    );
    if (!blob || blob.type !== mime)
      throw new Error('This browser cannot encode ' + target.toUpperCase() + '.');
    return blob;
  } finally {
    bitmap.close();
  }
}
export async function execute(task: Task, signal: AbortSignal): Promise<Result> {
  if (desktop) {
    if (task.files.some((item) => !item.path))
      throw new Error('Select the files again with the desktop file picker.');
    return desktop.core.invoke<Result>('run_task', {
      task: { ...task, files: task.files.map((item) => item.path) },
    });
  }
  if (!['convert', 'batch'].includes(task.operation))
    throw new Error('Open Malafaty Desktop to run this PDF or OCR operation.');
  const outputs: string[] = [];
  const downloads: { blob: Blob; name: string }[] = [];
  for (const item of task.files) {
    signal.throwIfAborted();
    const file = item.file;
    if (!file) throw new Error('Select the file again to allow local access.');
    const target = task.target || '';
    const pattern = task.name || '{filename}_converted';
    const base = pattern.replaceAll('{filename}', stem(item.name)).replace(/[\\/:*?"<>|]/g, '_');
    const name = base + '.' + target;
    let blob: Blob;
    if (isImage(file.name) && ['png', 'jpg', 'webp'].includes(target)) {
      blob = await canvasConvert(file, target, task.width, task.quality, task.preset);
    } else if (
      ['md', 'markdown', 'txt', 'html', 'htm'].includes(ext(item.name)) &&
      ['txt', 'html'].includes(target)
    ) {
      const text = await file.text();
      const isHtml = ['html', 'htm'].includes(ext(item.name));
      if (target === 'html' && isHtml) throw new Error('The selected source is already HTML.');
      const contents = isHtml
        ? new DOMParser().parseFromString(text, 'text/html').body.textContent || ''
        : text;
      blob =
        target === 'html'
          ? new Blob([htmlDocument(markdown(contents))], { type: 'text/html;charset=utf-8' })
          : new Blob([contents], { type: 'text/plain;charset=utf-8' });
    } else
      throw new Error(
        'Open Malafaty Desktop for ' +
          ext(file.name).toUpperCase() +
          ' to ' +
          target.toUpperCase() +
          ' conversion.',
      );
    signal.throwIfAborted();
    downloads.push({ blob, name });
    outputs.push(name);
  }
  for (const item of downloads) download(item.blob, item.name);
  return { outputs };
}
