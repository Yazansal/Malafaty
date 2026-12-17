// Option C illustrations, bundled locally. Cover titles describe the actual file type or action.
let serial = 0;
const seq = (n: number, fn: (i: number) => string) => Array.from({ length: n }, (_, i) => fn(i)).join('');
export function coast(alt = 0) {
  const id = 'coast' + ++serial;
  const colors =
    alt === 0
      ? ['#dceaff', '#fff2da', '#a9c9fa', '#82aceb', '#4782db', '#285dba', '#173a82', '#122855', '#ff9462']
      : alt === 1
        ? ['#ffdcb4', '#fee9d8', '#ffbc92', '#de7c69', '#b86f7a', '#884768', '#6c3863', '#352650', '#fff9d2']
        : ['#5d63aa', '#efa6aa', '#897fba', '#6461a6', '#3b4488', '#272e6a', '#192451', '#121b3b', '#ffdaac'];
  const [sky, foam, haze, isle, lake, far, cliff, ink, sun] = colors;
  const pine = (x: number, y: number, h: number) =>
    `<path transform="translate(${x},${y}) scale(${h / 60})" d="M-1 2V-6L-10-5L-4-16L-9-14L-3-29L-7-26L0-60L6-30L3-31L9-15L4-17L11-5L1-6V2Z"/>`;
  return `<svg aria-hidden="true" viewBox="0 0 800 255" width="100%" height="100%" preserveAspectRatio="xMidYMid slice">
 <defs><linearGradient id="${id}" x2="0" y2="1"><stop stop-color="${sky}"/><stop offset=".63" stop-color="${foam}"/></linearGradient>
 <linearGradient id="${id}w" x2="0" y2="1"><stop stop-color="${haze}"/><stop offset="1" stop-color="${lake}"/></linearGradient></defs>
 <path fill="url(#${id})" d="M0 0H800V255H0Z"/>
 <circle cx="526" cy="105" r="49" fill="${sun}"/>
 <g fill="${foam}" opacity=".85"><path d="M380 73q14-7 34-5t37 7h-92Z M410 83q18-5 70-1h29z M532 105q28-9 47-6t53 4l53 2z M601 48q18-3 39-2l22 3Z"/></g>
 <path fill="${haze}" d="M0 115L178 65 246 92 282 87 352 114 391 108 447 119 475 133 487 131 508 139 565 127 600 121 671 95 788 77 800 86V180H0Z"/>
 <path fill="${isle}" d="M0 105L138 92 178 108 245 115 314 108 402 138 471 146 504 153H0Z M498 161L568 147 597 142 638 130 690 134 743 105 800 81V165Z"/>
 <path fill="url(#${id}w)" d="M0 156H800V255H0Z"/>
 <path d="M114 162Q430 151 544 159Q382 161 477 164Q316 160 280 166L100 170Z" fill="${foam}" opacity=".5"/>
 <g stroke="${foam}" opacity=".63" stroke-linecap="round">${seq(44, (i) => `<path d="M${519 + Math.sin(32 * i) * (10 + i)} ${157 + i * 1.72}h${Math.sin(i) * 10 + 15}"/>`)}
 ${seq(63, (i) => `<path opacity=".58" d="M${(i * 143) % 796} ${167 + ((i * 29) % 89)}h${(i * 23) % 46}"/>`)}</g>
 <path fill="${far}" d="M0 106L115 122 285 125 321 142 393 157 453 165 361 165 315 173 385 186H0Z"/>
 <g fill="${far}">${seq(42, (i) => pine(225 + i * 4, 136 + i * 0.5, 9 + ((i * 13) % 17)))}</g>
 <g transform="translate(651 51) scale(.9)"><path fill="${ink}" d="M-4 22L10 11 24 22ZM8 14V2h2v12M0 23H20V35H0Z"/><path d="M4 24H16V34H4Z" fill="#ffe5aa"/><path d="M3 36H18L26 112H-6Z" fill="#fff8df"/><path d="M12 36H18L26 112H17Z" fill="${haze}"/><path d="M1 52H20L22 68H-1ZM-3 83H23L25 99H-5Z" fill="#ee6747"/><path fill="${ink}" d="M-4 34H24V38H-4ZM8 73h4v6H8ZM-27 92L-16 81-3 92Z"/><path fill="${foam}" d="M-24 92H-6V109H-24Z"/></g>
 <path fill="${cliff}" d="M800 100L772 118 745 120 718 136 668 142 638 141 616 153 598 154 570 175 676 172 704 192 800 185Z"/>
 <g fill="${cliff}">${seq(29, (i) => pine(691 + i * 4, 149 - i * 1.6, 15 + ((i * 7) % 37)))}</g>
 <path fill="${ink}" d="M800 125L768 152 739 170 664 192 621 214 591 217 532 255H800ZM0 192L226 200 274 218 368 221 429 255H0Z"/>
 <g fill="${ink}">${seq(22, (i) => pine(694 + i * 5, 190 - i * 2, 14 + ((i * 7) % 71)))}${seq(20, (i) => pine(173 + i * 8, 218 + i, 23 + ((i * 13) % 54)))}</g>
 <g transform="translate(463 177)"><path d="M-14 21H13L7 26H-9ZM0 20V-16" fill="${ink}" stroke="${ink}" stroke-width="1.4"/><path fill="#fffaf0" d="M-2 18H-13L-2-12ZM2-4V18H11Z"/></g>
 <g fill="none" stroke="${ink}" stroke-width="2" stroke-linecap="round"><path d="M419 49q7-1 10 4 4-7 11-7M445 57q5 0 7 3 2-5 8-6M397 58q4-1 6 2 1-4 6-4M570 31q4-1 7 2 2-5 7-5"/></g></svg>`;
}
export function cover(i: number, title: string) {
  const [bg, fg, aux] = [
    ['#154ac1', '#ffeada', '#70b8fc'],
    ['#efbd58', '#202f46', '#fdf2c8'],
    ['#272554', '#ffc4c0', '#f2847a'],
    ['#036e64', '#e3f9c5', '#a6c997'],
    ['#8458ba', '#f4ebe6', '#f39c9a'],
    ['#fe865d', '#271944', '#ffcbdb'],
  ][i % 6];
  return `<svg viewBox="0 0 260 326" width="100%" height="100%" preserveAspectRatio="xMidYMid slice"><path fill="${bg}" d="M0 0H260V326H0Z"/><g fill="${fg}" font-family="Segoe UI,Arial"><text x="18" y="26" font-size="9" font-weight="bold" letter-spacing="2">MALAFATY    /    0${i + 1}</text><text x="17" y="70" font-family="Georgia" font-size="31" letter-spacing="-1.5">${title}</text><path d="M20 89H240" stroke="${fg}"/><text x="19" y="107" font-size="10">M A L A F A T Y</text></g>${i === 0 || i === 2 ? `<circle fill="${fg}" cx="164" cy="195" r="45"/>${seq(14, (j) => `<path fill="${j === 0 ? bg : 'none'}" stroke="${aux}" stroke-width="${j === 0 ? 4 : 2}" d="M-3 ${190 + 10 * j}Q52 ${143 + 8 * j} 115 ${200 + 10 * j}T266 ${180 + 10 * j}${!j ? 'V330H-3Z' : ''}"/>`)}` : `<g transform="translate(130,238)">${seq(i === 1 ? 18 : 12, (j) => `<ellipse transform="rotate(${j * (i === 1 ? 20 : 30)})" cx="0" cy="-51" rx="${i === 1 ? 14 : 25}" ry="55" fill="${j % 2 ? aux : fg}" stroke="${bg}" stroke-width="2"/>`)}<circle r="25" fill="${bg}"/></g>`}</svg>`;
}
