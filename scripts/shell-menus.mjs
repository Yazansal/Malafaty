import { mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeSetupIcon } from './setup-icon.mjs';

const formats = [
  { name: 'pdf', types: { pdf: 'application/pdf' }, targets: ['docx', 'xlsx', 'txt', 'png', 'jpg'] },
  {
    name: 'image',
    types: {
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      webp: 'image/webp',
      gif: 'image/gif',
      bmp: 'image/bmp',
      tif: 'image/tiff',
      tiff: 'image/tiff',
      ico: 'image/vnd.microsoft.icon',
      avif: 'image/avif',
      heic: 'image/heic',
      svg: 'image/svg+xml',
    },
    targets: ['pdf', 'png', 'jpg', 'webp'],
  },
  {
    name: 'document',
    types: { docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
    targets: ['html', 'txt', 'md'],
  },
  {
    name: 'text',
    types: {
      txt: 'text/plain',
      md: 'text/markdown',
      markdown: 'text/markdown',
      html: 'text/html',
      htm: 'text/html',
    },
    targets: ['html', 'txt', 'md'],
  },
];
const retired = ['doc', 'odt', 'rtf', 'xls', 'xlsx', 'ods', 'csv', 'tsv', 'ppt', 'pptx', 'odp'];
const titles = {
  pdf: 'PDF',
  docx: 'Word (.docx)',
  xlsx: 'Excel (.xlsx)',
  txt: 'Plain text',
  md: 'Markdown',
  html: 'HTML',
  png: 'PNG',
  jpg: 'JPEG',
  webp: 'WebP',
  choose: 'Choose format in Malafaty',
};
const suffix = { jpeg: 'jpg', markdown: 'md', htm: 'html' };
const allTypes = Object.assign({}, ...formats.map((format) => format.types));
const mimeList = (types) => [...new Set(Object.values(types))].join(';') + ';';

function windowsHooks() {
  const classes = 'Software\\Classes';
  // Keep these private registration keys separate from earlier installations.
  // Only the display names and executable paths follow the new branding.
  const documentId = 'Malafaty.V3.Document';
  const pdfId = 'Malafaty.V3.PDF';
  const application = classes + '\\Applications\\malafaty-v3.exe';
  const capabilities = application + '\\Capabilities';
  const installed = [
    `WriteRegStr HKCU "${application}" "FriendlyAppName" "Malafaty"`,
    `WriteRegStr HKCU "${application}\\shell\\open\\command" "" '"$INSTDIR\\malafaty.exe" --open -- "%1"'`,
    `WriteRegStr HKCU "${capabilities}" "ApplicationName" "Malafaty"`,
    `WriteRegStr HKCU "${capabilities}" "ApplicationDescription" "Offline PDF toolbox and file converter"`,
    `WriteRegStr HKCU "${capabilities}\\FileAssociations" ".pdf" "${pdfId}"`,
    `WriteRegStr HKCU "Software\\RegisteredApplications" "Malafaty V3" "${capabilities}"`,
  ];
  const uninstalled = [
    String.raw`Delete "$INSTDIR\installation-check.txt"`,
    'DeleteRegValue HKCU "Software\\RegisteredApplications" "Malafaty V3"',
    `DeleteRegKey HKCU "${application}"`,
  ];
  for (const [id, title, icon] of [
    [documentId, 'Malafaty', 'malafaty.exe'],
    [pdfId, 'Malafaty PDF Document', 'icons\\pdf.ico'],
  ]) {
    installed.push(
      `WriteRegStr HKCU "${classes}\\${id}" "" "${title}"`,
      `WriteRegStr HKCU "${classes}\\${id}\\Application" "ApplicationName" "Malafaty"`,
      `WriteRegStr HKCU "${classes}\\${id}\\DefaultIcon" "" '"$INSTDIR\\${icon}",0'`,
      `WriteRegStr HKCU "${classes}\\${id}\\shell\\open\\command" "" '"$INSTDIR\\malafaty.exe" --open -- "%1"'`,
    );
    uninstalled.push(`DeleteRegKey HKCU "${classes}\\${id}"`);
  }
  // Remove only Malafaty-owned associations left by the previous version.
  installed.push(`DeleteRegValue HKCU "${classes}\\.pdf\\OpenWithProgids" "${documentId}"`);
  for (const ext of retired) {
    const verbs = `${classes}\\SystemFileAssociations\\.${ext}\\shell`;
    installed.push(
      `DeleteRegValue HKCU "${application}\\SupportedTypes" ".${ext}"`,
      `DeleteRegValue HKCU "${classes}\\.${ext}\\OpenWithProgids" "${documentId}"`,
      `DeleteRegKey HKCU "${verbs}\\MalafatyV3Open"`,
      `DeleteRegKey HKCU "${verbs}\\MalafatyV3Convert"`,
    );
  }
  for (const format of formats) {
    for (const ext of Object.keys(format.types)) {
      const progId = ext === 'pdf' ? pdfId : documentId;
      const association = `${classes}\\SystemFileAssociations\\.${ext}\\shell`;
      const menu = association + '\\MalafatyV3Convert';
      const openWith = `${classes}\\.${ext}\\OpenWithProgids`;
      installed.push(
        `WriteRegStr HKCU "${application}\\SupportedTypes" ".${ext}" ""`,
        `WriteRegStr HKCU "${openWith}" "${progId}" ""`,
        `WriteRegStr HKCU "${association}\\MalafatyV3Open" "MUIVerb" "Open with Malafaty"`,
        `WriteRegStr HKCU "${association}\\MalafatyV3Open\\command" "" '"$INSTDIR\\malafaty.exe" --open -- "%1"'`,
        `WriteRegStr HKCU "${menu}" "MUIVerb" "Convert to"`,
        `DeleteRegKey HKCU "${menu}\\ExtendedSubCommandsKey"`,
        `DeleteRegKey HKCU "${menu}\\shell"`,
        `WriteRegStr HKCU "${menu}" "SubCommands" ""`,
      );
      for (const target of [
        ...format.targets.filter((target) => target !== (suffix[ext] || ext)),
        'choose',
      ]) {
        const verb = menu + '\\shell\\' + (target === 'choose' ? 'zz-' : '') + target;
        installed.push(
          `WriteRegStr HKCU "${verb}" "MUIVerb" "${titles[target]}"`,
          `WriteRegStr HKCU "${verb}\\command" "" '"$INSTDIR\\malafaty.exe" --convert ${target} -- "%1"'`,
        );
      }
      uninstalled.push(
        `DeleteRegValue HKCU "${openWith}" "${progId}"`,
        `DeleteRegKey HKCU "${association}\\MalafatyV3Open"`,
        `DeleteRegKey HKCU "${menu}"`,
      );
    }
  }
  const refresh = "System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'";
  const verify = String.raw`Delete "$INSTDIR\installation-check.txt"
  ClearErrors
  ExecWait '"$INSTDIR\malafaty.exe" --check-install "$INSTDIR\installation-check.txt"' $0
  IfErrors malafaty_check_failed
  StrCmp $0 0 malafaty_check_ok
  malafaty_check_failed:
    DetailPrint "Malafaty runtime check failed. See $INSTDIR\installation-check.txt"
    IfSilent +2
    MessageBox MB_ICONSTOP "Malafaty could not verify its conversion tools. See $INSTDIR\installation-check.txt for details."
    SetErrorLevel 1
    Abort
  malafaty_check_ok:`;
  return (
    '!include "${TAURIDIR}\\integration\\components.nsh"\n' +
    `!macro NSIS_HOOK_POSTINSTALL\n  ${['!insertmacro InstallRuntime', verify, '!insertmacro InstallSelectedTools', ...installed, refresh].join('\n  ')}\n!macroend\n\n` +
    `!macro NSIS_HOOK_POSTUNINSTALL\n  ${['!insertmacro RemoveRuntime', ...uninstalled, 'RMDir "$INSTDIR"', refresh].join('\n  ')}\n!macroend\n`
  );
}

function desktopEntries() {
  const base = '[Desktop Entry]\n';
  const desktop =
    base +
    'Type=Application\nName=Malafaty\nComment=PDF toolbox and file converter\n' +
    'Exec=/usr/bin/malafaty --open -- %F\nIcon={{icon}}\nTerminal=false\nCategories=Utility;\n' +
    'MimeType=' +
    mimeList(allTypes) +
    '\n';
  const open =
    base +
    'Type=Service\nMimeType=' +
    mimeList(allTypes) +
    '\nActions=malafaty-v3-open;\nX-KDE-Protocols=file\nX-KDE-Priority=TopLevel\n\n' +
    '[Desktop Action malafaty-v3-open]\nName=Open with Malafaty\nExec=/usr/bin/malafaty --open -- %F\n';
  const conversion = Object.fromEntries(
    formats.map((format) => {
      const actions = [...format.targets, 'choose'].map((target) => [
        target,
        Object.fromEntries(Object.entries(format.types).filter(([ext]) => (suffix[ext] || ext) !== target)),
      ]);
      const services = actions.map(([target, types]) => {
        const id = 'malafaty-v3-' + format.name + '-' + target;
        return (
          base +
          'Type=Service\nMimeType=' +
          mimeList(types) +
          '\nActions=' +
          id +
          ';\nX-KDE-Protocols=file\n' +
          'X-KDE-Submenu=Convert to\n\n[Desktop Action ' +
          id +
          ']\nName=' +
          titles[target] +
          '\nExec=/usr/bin/malafaty --convert ' +
          target +
          ' -- %F\n'
        );
      });
      return [format.name, services];
    }),
  );
  return { desktop, open, conversion };
}

export function generateShellMenus(root) {
  const directory = join(root, 'src-tauri', 'integration', 'generated');
  const dolphin = join(directory, 'dolphin-v3');
  mkdirSync(dolphin, { recursive: true });
  writeSetupIcon(join(root, 'src-tauri', 'icons', 'setup.ico'), join(directory, 'setup.ico'));
  writeFileSync(join(directory, 'windows.nsh'), windowsHooks());
  for (const file of readdirSync(dolphin)) {
    if (/^malafaty-(document|spreadsheet|presentation|text)-\d+\.desktop$/.test(file))
      unlinkSync(join(dolphin, file));
  }
  const { desktop, open, conversion } = desktopEntries();
  writeFileSync(join(directory, 'malafaty.desktop'), desktop);
  writeFileSync(join(dolphin, 'malafaty-v3-open.desktop'), open);
  for (const [name, entries] of Object.entries(conversion)) {
    entries.forEach((entry, index) =>
      writeFileSync(join(dolphin, `malafaty-v3-${name}-${index}.desktop`), entry),
    );
  }
  const shellFormats = Object.fromEntries(
    formats.flatMap(({ types, targets }) =>
      Object.keys(types).map((ext) => [
        ext,
        [...targets.filter((target) => (suffix[ext] || ext) !== target), 'choose'],
      ]),
    ),
  );
  writeFileSync(join(directory, 'formats.json'), JSON.stringify({ formats: shellFormats, titles, retired }));
}
