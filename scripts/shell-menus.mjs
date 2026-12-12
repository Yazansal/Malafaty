import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const formats = [
  { name:'pdf', types:{pdf:'application/pdf'}, targets:['docx','xlsx','txt','png','jpg'] },
  { name:'image', types:{
    png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', webp:'image/webp', gif:'image/gif',
    bmp:'image/bmp', tif:'image/tiff', tiff:'image/tiff', ico:'image/vnd.microsoft.icon',
    avif:'image/avif', heic:'image/heic', svg:'image/svg+xml'
  }, targets:['pdf','png','jpg','webp'] },
  { name:'document', types:{
    doc:'application/msword', docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    odt:'application/vnd.oasis.opendocument.text', rtf:'application/rtf'
  }, targets:['pdf','docx','odt'] },
  { name:'spreadsheet', types:{
    xls:'application/vnd.ms-excel', xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ods:'application/vnd.oasis.opendocument.spreadsheet', csv:'text/csv', tsv:'text/tab-separated-values'
  }, targets:['pdf','xlsx','ods','csv'] },
  { name:'presentation', types:{
    ppt:'application/vnd.ms-powerpoint', pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    odp:'application/vnd.oasis.opendocument.presentation'
  }, targets:['pdf','pptx','odp'] },
  { name:'text', types:{txt:'text/plain',md:'text/markdown',markdown:'text/markdown',html:'text/html',htm:'text/html'},
    targets:['pdf','html','txt','md'] }
];
const titles = { pdf:'PDF', docx:'Word (.docx)', xlsx:'Excel (.xlsx)', pptx:'PowerPoint (.pptx)',
  odt:'OpenDocument Text', ods:'OpenDocument Spreadsheet', odp:'OpenDocument Presentation',
  csv:'CSV', txt:'Plain text', md:'Markdown', html:'HTML', png:'PNG', jpg:'JPEG', webp:'WebP',
  choose:'Choose format in Malafaty' };
const suffix = {jpeg:'jpg',markdown:'md',htm:'html'};
const allTypes = Object.assign({}, ...formats.map(format=>format.types));
const mimeList = types=>[...new Set(Object.values(types))].join(';')+';';

function windowsHooks(){
  const classes = 'Software\\Classes';
  const progId = 'Malafaty.V2.Document';
  const application = classes+'\\Applications\\malafaty.exe';
  const installed = [
    `WriteRegStr HKCU "${classes}\\${progId}" "" "Malafaty"`,
    `WriteRegStr HKCU "${classes}\\${progId}\\Application" "ApplicationName" "Malafaty"`,
    `WriteRegStr HKCU "${classes}\\${progId}\\DefaultIcon" "" '"$INSTDIR\\malafaty.exe",0'`,
    `WriteRegStr HKCU "${classes}\\${progId}\\shell\\open\\command" "" '"$INSTDIR\\malafaty.exe" --open -- "%1"'`,
    `WriteRegStr HKCU "${application}" "FriendlyAppName" "Malafaty"`,
    `WriteRegStr HKCU "${application}\\shell\\open\\command" "" '"$INSTDIR\\malafaty.exe" --open -- "%1"'`
  ];
  const uninstalled = [String.raw`Delete "$INSTDIR\installation-check.txt"`,`DeleteRegKey HKCU "${classes}\\${progId}"`,`DeleteRegKey HKCU "${application}"`];
  for(const format of formats){
    for(const ext of Object.keys(format.types)){
      const association = `${classes}\\SystemFileAssociations\\.${ext}\\shell`;
      const menu = association+'\\MalafatyV2Convert';
      const openWith = `${classes}\\.${ext}\\OpenWithProgids`;
      installed.push(
        `WriteRegStr HKCU "${application}\\SupportedTypes" ".${ext}" ""`,
        `WriteRegStr HKCU "${openWith}" "${progId}" ""`,
        `WriteRegStr HKCU "${association}\\MalafatyV2Open" "MUIVerb" "Open with Malafaty"`,
        `WriteRegStr HKCU "${association}\\MalafatyV2Open\\command" "" '"$INSTDIR\\malafaty.exe" --open -- "%1"'`,
        `WriteRegStr HKCU "${menu}" "MUIVerb" "Convert to"`,
        `DeleteRegKey HKCU "${menu}\\ExtendedSubCommandsKey"`,
        `WriteRegStr HKCU "${menu}" "SubCommands" ""`
      );
      for(const target of [...format.targets.filter(target=>target!==(suffix[ext]||ext)),'choose']){
        const verb = menu+'\\shell\\'+(target==='choose'?'zz-':'')+target;
        installed.push(
          `WriteRegStr HKCU "${verb}" "MUIVerb" "${titles[target]}"`,
          `WriteRegStr HKCU "${verb}\\command" "" '"$INSTDIR\\malafaty.exe" --convert ${target} -- "%1"'`
        );
      }
      uninstalled.push(`DeleteRegValue HKCU "${openWith}" "${progId}"`,
        `DeleteRegKey HKCU "${association}\\MalafatyV2Open"`, `DeleteRegKey HKCU "${menu}"`);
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
  return '!include "${TAURIDIR}\\integration\\components.nsh"\n'+
    `!macro NSIS_HOOK_POSTINSTALL\n  ${[verify,'!insertmacro InstallSelectedTools',...installed,refresh].join('\n  ')}\n!macroend\n\n`
    +`!macro NSIS_HOOK_POSTUNINSTALL\n  ${['!insertmacro RemoveOptionalTools',...uninstalled,refresh].join('\n  ')}\n!macroend\n`;
}

function desktopEntries(){
  const base = '[Desktop Entry]\n';
  const desktop = base+'Type=Application\nName=Malafaty\nComment=PDF toolbox and file converter\n'
    +'Exec=/usr/bin/malafaty --open -- %F\nIcon={{icon}}\nTerminal=false\nCategories=Utility;\n'
    +'MimeType='+mimeList(allTypes)+'\n';
  const open = base+'Type=Service\nMimeType='+mimeList(allTypes)
    +'\nActions=malafaty-open;\nX-KDE-Protocols=file\nX-KDE-Priority=TopLevel\n\n'
    +'[Desktop Action malafaty-open]\nName=Open with Malafaty\nExec=/usr/bin/malafaty --open -- %F\n';
  const conversion = Object.fromEntries(formats.map(format=>{
    const actions = [...format.targets,'choose'].map(target=>[target,
      Object.fromEntries(Object.entries(format.types).filter(([ext])=>(suffix[ext]||ext)!==target))]);
    const services = actions.map(([target, types])=>{
      const id = 'malafaty-'+format.name+'-'+target;
      return base+'Type=Service\nMimeType='+mimeList(types)+'\nActions='+id+';\nX-KDE-Protocols=file\n'
        +'X-KDE-Submenu=Convert to\n\n[Desktop Action '+id+']\nName='+titles[target]
        +'\nExec=/usr/bin/malafaty --convert '+target+' -- %F\n';
    });
    return [format.name,services];
  }));
  return {desktop,open,conversion};
}

export function generateShellMenus(root) {
  const directory = join(root,'src-tauri','integration','generated');
  const dolphin = join(directory,'dolphin');
  mkdirSync(dolphin,{recursive:true});
  writeFileSync(join(directory,'windows.nsh'),windowsHooks());
  const {desktop,open,conversion}=desktopEntries();
  writeFileSync(join(directory,'malafaty.desktop'),desktop);
  writeFileSync(join(dolphin,'malafaty-open.desktop'),open);
  for(const [name,entries] of Object.entries(conversion)){
    entries.forEach((entry,index)=>writeFileSync(join(dolphin,`malafaty-${name}-${index}.desktop`),entry));
  }
  const shellFormats = Object.fromEntries(formats.flatMap(({types,targets})=>Object.keys(types).map(ext=>[
    ext,[...targets.filter(target=>(suffix[ext]||ext)!==target),'choose']
  ])));
  writeFileSync(join(directory,'formats.json'),JSON.stringify({formats:shellFormats,titles}));
}
