const file = 'M6 2h8l4 4v16H6z M14 2v5h4';
const folder = 'M3 6h7l2 2h9v12H3z';
const check = 'm6 12 4 4 8-8';
const search = 'M10.5 4a6.5 6.5 0 1 0 .01 0 M16 16l5 5';
const grid = 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z';
const paths: Record<string,string> = {
 line:'M3 19 21 5', fit_width:'M3 4v16M21 4v16M6 12h12m-9-3-3 3 3 3m6-6 3 3-3 3',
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
 draw:'m4 19 1-5L16 3l5 5L10 19z M14 5l5 5',ink_highlighter:'m4 15 2-5L16 2l6 6-10 9z m1 1-2 5h5l3-3',
 ink_eraser:'m4 13 9-9 7 7-9 9H8z M8 9l7 7 M12 20h10',
 title:'M4 5h16M12 5v15m-4 0h8',signature:'M2 15c5-1 9-11 7-12-3-1-8 13-4 16 2 1 4-4 5-4 1 0 0 3 2 3s2-3 3-3l1 2h6',
 arrow_selector_tool:'M5 3l14 11-7 1-3 6z',pan_tool:'M8 12V5a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-6a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v7c0 5-3 8-7 8h-2c-2 0-3-1-5-3l-3-4a1.5 1.5 0 0 1 2-2z',layers:'m2 9 10-6 10 6-10 6z M2 13l10 6 10-6M2 17l10 6 10-6',
 document_scanner:'M8 2H3v5m13-5h5v5M3 17v5h5m13-5v5h-5 M7 7h10v10H7z M9 11h6m-6 3h6',
 menu_book:'M3 4h5l4 2 4-2h5v15h-5l-4 2-4-2H3z M12 6v15',
 note_add:file+' M12 10v8m-4-4h8',save:'M4 3h13l3 3v15H4z M8 3v6h8V3 M8 21v-7h8v7',
 delete:'M4 6h16M8 6V3h8v3M6 6l1 15h10l1-15M10 9v8m4-8v8',
 rotate_left:'M4 9a8 8 0 1 1 1 8 M4 3v6h6',rotate_right:'M20 9a8 8 0 1 0-1 8m1-14v6h-6',
 undo:'M4 4v7h7M4 11l5-4c5-4 12 0 12 7v2',redo:'M20 4v7h-7m7 0-5-4C10 3 3 7 3 14v2',
 fit_screen:'M3 8V4h5m8 0h5v4M3 16v4h5m8 0h5v-4M7 8h10v8H7z',
 tune:'M3 6h18M3 12h18M3 18h18M8 3v6m8 0v6m-5 0v6',
 view_agenda:'M3 4h18v6H3z M3 14h18v6H3z',keep:'m8 3 8 0-1 6 3 3v2H6v-2l3-3z M12 14v7',
 drag_indicator:'M9 5h.1m5.9 0h.1M9 12h.1m5.9 0h.1M9 19h.1m5.9 0h.1',
 format_underlined:'M6 3v8a6 6 0 0 0 12 0V3 M4 21h16',
 strikethrough_s:'M16 5c-2-3-8-3-8 1 0 2 2 3 5 4m1 4c2 1 3 2 3 4 0 4-7 4-10 1 M4 12h16',
 arrow_outward:'M5 19 19 5m-9 0h9v9',
 circle:'M12 3a9 9 0 1 1 0 18 9 9 0 1 1 0-18',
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
 category:'m7 3 5 8H2z M21 7a4 4 0 1 0-8 0 4 4 0 0 0 8 0z M6 14h12v7H6z',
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
