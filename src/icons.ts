const file = 'M6 2h8l4 4v16H6z M14 2v5h4';
const folder = 'M3 6h7l2 2h9v12H3z';
const check = 'M6 12l4 4 8-8';
const search = 'M10.5 4a6.5 6.5 0 1 0 .01 0 M16 16l5 5';
const grid = 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z';
const paths: Record<string,string> = {
 add:'M12 4v16 M4 12h16',remove:'M4 12h16',close:'m5 5 14 14 M19 5 5 19',
 arrow_back:'M20 12H4m7-7-7 7 7 7',arrow_forward:'M4 12h16m-7-7 7 7-7 7',
 arrow_upward:'M12 20V4m-7 7 7-7 7 7',arrow_downward:'M12 4v16m-7-7 7 7 7-7',
 chevron_left:'m15 5-7 7 7 7',chevron_right:'m9 5 7 7-7 7',
 expand_more:'m5 9 7 7 7-7',expand_less:'m5 15 7-7 7 7',
 search,zoom_in:search+' M7 10h7m-3.5-3.5v7',zoom_out:search+' M7 10h7',
 dock_to_right:'M3 4h18v16H3z M14 4v16',dock_to_left:'M3 4h18v16H3z M10 4v16',
 crop_square:'M5 5h14v14H5z',home:'M3 10l9-7 9 7v10h-6v-6H9v6H3z',
 grid_view:grid,auto_awesome_mosaic:grid,view_list:'M3 5h18M3 12h18M3 19h18',
 settings:'m10 2 4 0 .6 3 2 .9 2.5-1.3 2 3.4-2 2v3l2 2-2 3.5-2.6-1-2 .9L14 22h-4l-.6-2.8-2-.9-2.5 1-2-3.4 2-2v-3l-2-2 2-3.4 2.5 1.3 2-.9z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
 info:'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20 M12 11v6m0-10v.1',
 picture_as_pdf:'M5 3h12l3 3v14H5z M2 6v16h15 M8 15c5-1 8-3 8-1s-6-3-5-5 2 .7-3 6z',
 description:file+' M9 12h6m-6 4h6',article:file+' M9 11h6m-6 3h6m-6 3h6',
 table_chart:'M3 5h18v14H3z M3 10h18m-12 0v9m6-9v9',slideshow:'M3 5h18v14H3z M10 8l6 4-6 4z',
 image:'M3 4h18v16H3z M3 17l5-6 4 4 3-3 6 6 M16 8h.1',
 collections:'M5 4h16v15H5z M2 7v14h16 M5 16l5-5 4 4 2-2 5 4',
 photo_size_select_large:'M4 4h16v16H4z M4 15l5-5 4 4 3-3 4 4 M18 7h.1',
 folder_open:folder+' M3 20l3-9h16l-3 9',folder_copy:folder+' M3 3h12',
 upload_file:file+' M12 18v-8m-3 3 3-3 3 3',cloud_upload:'M6 18a5 5 0 1 1 1-10 5 5 0 0 1 10 1 4.5 4.5 0 1 1 1 9 M12 21v-9m-4 4 4-4 4 4',
 download:'M12 3v12m-5-5 5 5 5-5 M4 16v5h16v-5',download_done:check+' M4 16v4h16v-4',
 sync:'M20 8A8 8 0 0 0 6 5L3 8m0-5v5h5 M4 16a8 8 0 0 0 14 3l3-3m0 5v-5h-5',
 sync_alt:'M3 8h18m-5-5 5 5-5 5M21 16H3m5-5-5 5 5 5',
 bolt:'m13 2-8 12h6l-1 8 9-13h-6z',more_horiz:'M5 12h.1m6.9 0h.1m6.9 0h.1',
 check_circle:'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20 '+check,
 verified_user:'M12 2l8 3v6c0 5-4 9-8 11-4-2-8-6-8-11V5z '+check,
 shield_plus:'M12 2.8 20 6v5.3c0 4.6-2.7 8.1-8 10-5.3-1.9-8-5.4-8-10V6z M12 8.3v6.8m-3.4-3.4h6.8',
 verified:'m12 2 3 2 4 1 1 4 2 3-2 3-1 4-4 1-3 2-3-2-4-1-1-4-2-3 2-3 1-4 4-1z '+check,
 lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3 M12 14v3',
 call_merge:'M7 21v-3c0-4 5-5 5-9V3m-4 4 4-4 4 4m1 14v-3c0-3-2-4-5-6',
 merge_type:'M5 20v-3l7-7V3m-5 5 5-5 5 5m2 12v-3l-4-4',
 content_cut:'M7 13l12-10 M7 11l12 10 M6 8a3 3 0 1 0 0 .1 M6 16a3 3 0 1 0 0 .1',
 compress:'M4 5h16m-16 14h16M12 2v8m-3-3 3 3 3-3m-3 15v-8m-3 3 3-3 3 3',
 edit_document:file+' m9 17 1-4 5-5 3 3-5 5z',
 ink_eraser:'m4 13 9-9 7 7-9 9H8z M8 9l7 7 M12 20h10',
 layers:'m2 9 10-6 10 6-10 6z M2 13l10 6 10-6M2 17l10 6 10-6',
 document_scanner:'M8 2H3v5m13-5h5v5M3 17v5h5m13-5v5h-5 M7 7h10v10H7z M9 11h6m-6 3h6',
 menu_book:'M3 4h5l4 2 4-2h5v15h-5l-4 2-4-2H3z M12 6v15',
 note_add:file+' M12 10v8m-4-4h8',save:'M4 3h13l3 3v15H4z M8 3v6h8V3 M8 21v-7h8v7',
 delete:'M4 6h16M8 6V3h8v3M6 6l1 15h10l1-15M10 9v8m4-8v8',
 rotate_left:'M4 9a8 8 0 1 1 1 8 M4 3v6h6',rotate_right:'M20 9a8 8 0 1 0-1 8m1-14v6h-6',
 tune:'M3 6h18M3 12h18M3 18h18M8 3v6m8 0v6m-5 0v6',
 view_agenda:'M3 4h18v6H3z M3 14h18v6H3z',keep:'m8 3 8 0-1 6 3 3v2H6v-2l3-3z M12 14v7',
 drag_indicator:'M9 5h.1m5.9 0h.1M9 12h.1m5.9 0h.1M9 19h.1m5.9 0h.1',
 code:'m8 6-6 6 6 6m8-12 6 6-6 6m-2-15-4 18',
 content_copy:'M8 7h12v14H8z M16 7V3H4v14h4',
 pause:'M9 4v16m6-16v16',play_arrow:'M8 4l12 8-12 8z',
 pause_circle:'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20 M9 7v10m6-10v10',
 cleaning_services:'m8 3 8 0-2 9 4 2 2 7H4l2-7 4-2z M6 16h12',
 memory:'M5 5h14v14H5z M9 9h6v6H9z M8 2v3m8-3v3M8 19v3m8-3v3M2 8h3m14 0h3M2 16h3m14 0h3',
 palette:'M13 3c-6 0-10 4-10 9s4 9 8 9c2 0 3-1 3-2s-2-2-1-4 4 0 6-1 2-3 2-4c0-4-4-7-8-7z M7 12h.1M9 7h.1M14 6h.1M18 9h.1',
 visibility:'M2 12c3-5 7-7 10-7s7 2 10 7c-3 5-7 7-10 7s-7-2-10-7z M15 12a3 3 0 1 0-6 0 3 3 0 0 0 6 0',
 crop:'M7 3v14h14M3 7h14v14',
 bookmarks:'M4 6h11v15l-5.5-4L4 21z M8 3h12v15l-3-2',
 toc:'M5 4h14v16H5z M8 8h.1m3 0h5m-8 4h.1m3 0h5m-8 4h.1m3 0h5',
 pin:'M8 4 5 20M17 4l-3 16M4 9h16M3 15h16',
 water_drop:'M12 3c3 5 7 8 7 12a7 7 0 0 1-14 0c0-4 4-7 7-12z M8 15c0 2 1 3 3 4',
 contrast:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 3v18m0-3 6-6m-6 1 5-5m-5 0 3-3',
 format_color_text:'m4 16 6-13 6 13m-9-5h6M3 21h18',
 check_box:'M4 4h16v16H4z m3 8 3 3 7-7',
 // PDF editor — text and annotation tools
 arrow_selector_tool:'M4 2.5 20 12l-7 1.4 4.1 6.2-3.3 2.1-4-6.3-4.6 5z',
 pan_tool:'M7 13V5.7a1.75 1.75 0 0 1 3.5 0V10 3.7a1.75 1.75 0 0 1 3.5 0V10 5a1.75 1.75 0 0 1 3.5 0v6-3.2a1.75 1.75 0 0 1 3.5 0V14a8 8 0 0 1-8 8c-3.6 0-5.3-1.3-7.3-4.1L2.6 13a1.8 1.8 0 0 1 2.8-2.2Z',
 add_text:'M3 8V4h15v4M10.5 4v16M7 20h7M18.5 12v7M15 15.5h7',
 ink_highlighter:'M7 10.5 15 2.5a1.8 1.8 0 0 1 2.5 0l4 4a1.8 1.8 0 0 1 0 2.5l-8 8H9L7 15ZM10 7.5l6.5 6.5M7 15l-2 2h4M2 21h13',
 format_underlined:'M5 3h4m6 0h4M7 3v9a5 5 0 0 0 10 0V3M4 21h16',
 strikethrough_s:'M17.2 6.2C16.5 2 7 1.7 7 6.8c0 1.3.7 2.2 2.1 2.9M15 14.3c1.4.7 2.2 1.6 2.2 3 0 5.1-10.1 4.8-10.7.3M3 12h18',
 // Markup
 draw:'m3 21 1.3-5.3L16.7 3.3a1.8 1.8 0 0 1 2.6 0l1.4 1.4a1.8 1.8 0 0 1 0 2.6L8.3 19.7ZM14 6l4 4M4.3 15.7l4 4M13 21h8',
 line:'M6.4 17.6 17.6 6.4M7 19a2 2 0 1 1-4 0 2 2 0 1 1 4 0M21 5a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
 rectangle:'M4 5h16a1.5 1.5 0 0 1 1.5 1.5v11A1.5 1.5 0 0 1 20 19H4a1.5 1.5 0 0 1-1.5-1.5v-11A1.5 1.5 0 0 1 4 5Z',
 oval:'M22 12a10 7.5 0 1 1-20 0 10 7.5 0 1 1 20 0Z',
 arrow_outward:'M4 20 20 4M9.5 4H20v10.5',
 detect_shapes:'M3 4h8v8H3zM20.5 16.5a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0ZM18 2l1 3 3 1-3 1-1 3-1-3-3-1 3-1Z',
 erase_annotation:'M8 20l-5-5a1.8 1.8 0 0 1 0-2.5l9.3-9.3a1.8 1.8 0 0 1 2.6 0l5.4 5.4a1.8 1.8 0 0 1 0 2.6L11.5 20ZM7.5 8l8 8M11.5 20H22',
 // PDF tools
 add_image:'M12 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7M3 17l5-5 6 6m-2-2 4-4 5 5M11.3 8.5a1.3 1.3 0 1 1-2.6 0 1.3 1.3 0 1 1 2.6 0M18.5 2v7M15 5.5h7',
 signature:'M2 16C8 12 13 3 10 3 6.5 3 4 17 7.5 17c2.1 0 4.4-6 5.8-6 1.3 0-.7 5 1 5 1.4 0 3-3 4-3S19 15 22 15M3 21h18',
 redact:'M4 4.5h10M3 9h18v6H3ZM6 15l4-6m1 6 4-6m1 6 4-6M4 19.5h13',
 watermark:'M12 2C10 5 5.5 9.5 5.5 13a6.5 6.5 0 1 0 13 0C18.5 9.5 14 5 12 2ZM9 13a3 3 0 0 0 3 3M3 22h18',
 recognize_text:'M3 8V3h5m8 0h5v5M3 16v5h5m8 0h5v-5M7.5 17 12 7l4.5 10M9 14h6',
 clear_annotations:'M9.8 11.6 15.7 3a2 2 0 0 1 3.2 2.4l-6 8M2 19c3-1.5 2.2-5.5 5.5-7a4.5 4.5 0 0 1 6 5.5C12 22 6 22 2 19ZM16 20h6m-5-4h4',
 // Document, page and view controls
 open_pdf:'M2.5 18V5.5a2 2 0 0 1 2-2h5l2.5 3h6.5a2 2 0 0 1 2 2M2.5 18l2.8-6.5A1.7 1.7 0 0 1 7 10.4h14.8l-3.2 8a2 2 0 0 1-2 1.3H4.1A1.7 1.7 0 0 1 2.5 18Z',
 undo:'M8.5 4 3 9.5 8.5 15M3 9.5h11a7 7 0 0 1 7 7V20',
 redo:'M15.5 4 21 9.5 15.5 15M21 9.5H10a7 7 0 0 0-7 7V20',
 save_pdf:'M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM8 3v6h7V3M7 21v-7h10v7',
 rotate_page_left:'M2.5 2v5h5M2.5 7a9.5 9.5 0 1 1 1.5 11M9 9h5.5v7H9Z',
 rotate_page_right:'M21.5 2v5h-5M21.5 7A9.5 9.5 0 1 0 20 18M15 9H9.5v7H15Z',
 insert_page:'M5 2.5h10l4 4v15H5zM14 2.5V8h5M12 10v8m-4-4h8',
 duplicate_page:'M8 7h10a2 2 0 0 1 2 2v12H8zM4 17V5a2 2 0 0 1 2-2h10',
 extract_page:'M18 10V7l-5-5H4v20h14v-4M13 2v5h5M10 14h12m-4-4 4 4-4 4',
 delete_page:'M3 6h18M9 6V3h6v3M6 6l1 14a1.5 1.5 0 0 0 1.5 1h7a1.5 1.5 0 0 0 1.5-1l1-14M10 10v7m4-7v7',
 fit_width:'M2 4v16M22 4v16M6 12h12M9 8.5 5.5 12 9 15.5m6-7 3.5 3.5-3.5 3.5',
 fit_screen:'M3 7V3h4m10 0h4v4M3 17v4h4m10 0h4v-4M8 6h8v12H8Z',
 minimize:'M5 19h14',
 power_settings_new:'M12 2v10M7 6a8 8 0 1 0 10 0'
};
const aliases: Record<string,string> = { 
 refresh:'sync',replay:'rotate_left',restart_alt:'rotate_left',save_as:'save',
 enhanced_encryption:'lock',find_in_page:'document_scanner',photo_library:'collections',
 sort_by_alpha:'view_list',broken_image:'image'
};
function svg(name: string): string {
 return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="'+(paths[aliases[name] || name] || file)+'"/></svg>';
}
export function icon(name: string): string {
 return '<span class="material-symbols-outlined" aria-hidden="true">'+svg(name)+'</span>';
}
export function hydrateIcons(parent: ParentNode): void {
 parent.querySelectorAll<HTMLElement>('.material-symbols-outlined:not([data-icon])').forEach(element=>{
   if(element.firstElementChild) return;
   const name=element.textContent?.trim() || '';
   element.dataset.icon=name;
   element.innerHTML=svg(name);
 });
}
