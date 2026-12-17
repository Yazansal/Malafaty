// One landscape per application palette. The settings swatch crops the same
// illustration that spans the About page. The seeded details stay in place
// as the light changes.
export const landscapes = {
  violet: {
    name: 'Violet',
    disc: [596, 91, 36],
    colors: [
      '#44388c',
      '#a989ee',
      '#ffc7de',
      '#fff5d7',
      '#aa84cd',
      '#7561b4',
      '#4b3d8e',
      '#221945',
      '#9477dd',
    ],
  },
  ocean: {
    name: 'Ocean',
    disc: [731, 117, 47],
    colors: [
      '#1379d7',
      '#63bdf6',
      '#ffefc4',
      '#fff7da',
      '#87bedd',
      '#508ccb',
      '#214b99',
      '#102752',
      '#318ae2',
    ],
  },
  jade: {
    name: 'Jade',
    disc: [621, 113, 42],
    colors: [
      '#308f91',
      '#8edbb7',
      '#f8f4b0',
      '#fffada',
      '#7ebca1',
      '#448e77',
      '#175f5c',
      '#073331',
      '#69b6a8',
    ],
  },
  ember: {
    name: 'Ember',
    disc: [634, 131, 68],
    colors: [
      '#db5641',
      '#ff9f43',
      '#ffe08a',
      '#fff3a4',
      '#f78a49',
      '#d85730',
      '#982f24',
      '#421525',
      '#df6740',
    ],
  },
  rose: {
    name: 'Rose',
    disc: [601, 146, 46],
    colors: [
      '#4a244d',
      '#e26485',
      '#ffb482',
      '#ffedbc',
      '#c5627e',
      '#8e406a',
      '#54264e',
      '#241326',
      '#e77583',
    ],
  },
  graphite: {
    name: 'Graphite',
    disc: [689, 109, 53],
    colors: [
      '#202333',
      '#707990',
      '#cbd5e3',
      '#fffcf1',
      '#94a1b5',
      '#626d83',
      '#343c50',
      '#151927',
      '#8791a6',
    ],
  },
} as const;

export function landscape(key: string, small: boolean, light: boolean): string {
  const { name, disc, colors } = landscapes[key as keyof typeof landscapes] ?? landscapes.violet;
  const [sky, mid, gold, sun, mist, ridge, cliff, ink, sea] = colors;
  const uid = (small ? 'art' : 'vista') + name + (light ? 'L' : 'D');
  let seed = 365;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const between = (x: number, y: number) => Math.round(x + random() * (y - x));
  const many = (n: number, f: (index: number) => string) =>
    Array.from({ length: n }, (_, i) => f(i)).join('');
  const gr = (id: string, stops: [number, string, number?][], attrs = 'x1="0" y1="0" x2="0" y2="1"') =>
    '<linearGradient id="' +
    uid +
    id +
    '" ' +
    attrs +
    '>' +
    stops
      .map(
        ([at, color, op = 1]) =>
          '<stop offset="' + at + '" stop-color="' + color + '" stop-opacity="' + op + '"/>',
      )
      .join('') +
    '</linearGradient>';
  const ref = (id: string) => 'url(#' + uid + id + ')';
  const p = (d: string, c: string, o = 1) => '<path d="' + d + '" fill="' + c + '" opacity="' + o + '"/>';
  const stroke = (d: string, c: string, w: number | string, o: number | string = 1) =>
    '<path fill="none" stroke-linecap="round" stroke-linejoin="round" d="' +
    d +
    '" stroke="' +
    c +
    '" stroke-width="' +
    w +
    '" opacity="' +
    o +
    '"/>';
  const circle = (x: number, y: number, r: number | string, c: string, o: number | string = 1) =>
    '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="' + c + '" opacity="' + o + '"/>';
  const group = (x: number, y: number, scale: number | string, body: string, rotate = 0) =>
    '<g transform="translate(' +
    x +
    ' ' +
    y +
    ') scale(' +
    scale +
    ') rotate(' +
    rotate +
    ')">' +
    body +
    '</g>';
  const pine = (x: number, y: number, h: number, c: string) =>
    group(
      x,
      y,
      (h / 100).toFixed(2),
      p(
        'M-2 1L-2-10 -22-9 -14-16 -21-14 -11-27 -18-24 -9-35 -16-33 -7-46 -13-43 -6-56 -10-52 -5-67 -8-65 0-100 7-70 5-71 11-54 6-57 14-40 8-44 18-29 9-33 18-20 12-22 22-11 16-12 23-7 2-10 2 0Z',
        c,
      ),
    );
  const woods = (a: number, b: number, y: (x: number) => number, h: number, c: string, n: number) =>
    many(n, (i) => {
      let x = Math.round(a + ((b - a) * i) / n);
      return pine(x, Math.round(y(x)), between(h * 0.25, h), c);
    });
  const bird = (x: number, y: number, k: number) =>
    group(x, y, k, stroke('M-11-2Q-4-3 0 3Q3-4 12-5', ink, 2.3));
  const boat = (x: number, y: number, k: number) =>
    group(
      x,
      y,
      k,
      p('M-23 0L22-1 13 5H-14Z', ink) +
        p('M-4-5L-2-51 17-6Z', sun) +
        p('M-8-32L-8-6H-20Z', sun, 0.92) +
        stroke('M-6-52V0', ink, 1.6) +
        stroke('M-24 7L13 8M-12 12H5', ink, 2, 0.46),
    );
  const flares = (x: number, y: number, k: number) =>
    group(
      x,
      y,
      k,
      '<g class="gleam" style="animation-delay:-' +
        k * 4 +
        's">' +
        p('M0-7Q1-1 6 0Q1 1 0 7Q-1 1-6 0Q-1-1 0-7', sun) +
        '</g>',
    );
  const rose = name === 'Rose',
    vio = name === 'Violet',
    blue = name === 'Ocean',
    jade = name === 'Jade',
    ember = name === 'Ember',
    gray = name === 'Graphite';
  const [cx, cy, r] = disc;
  let art =
    '<defs>' +
    gr('sky', [
      [0, light ? mid : sky],
      [light ? 0.49 : 0.46, light ? gold : mid],
      [0.69, light ? sun : gold],
      [1, gold],
    ]) +
    gr('sea', [
      [0, light ? gold : sea],
      [0.42, light ? sea : ridge],
      [1, cliff],
    ]) +
    gr(
      'beam',
      [
        [0, '#fff6c9', 0],
        [1, '#fff9cf', 0.64],
      ],
      'x2="1" y2="0"',
    ) +
    '<radialGradient id="' +
    uid +
    'glow"><stop stop-color="' +
    sun +
    '" stop-opacity=".6"/><stop offset=".6" stop-color="' +
    gold +
    '" stop-opacity=".18"/><stop offset="1" stop-color="' +
    gold +
    '" stop-opacity="0"/></radialGradient></defs>';
  art += p('M0 0H920V344H0Z', ref('sky')) + circle(cx, cy, 220, ref('glow'));
  if (!light)
    art += many(68, () =>
      circle(
        between(350, 918),
        between(2, 114),
        (random() * 1.1 + 0.35).toFixed(2),
        sun,
        (random() * 0.7 + 0.18).toFixed(2),
      ),
    );
  if (vio) art += p('M604 52A39 39 0 1 0 632 109A36 36 0 0 1 604 52', sun);
  else art += circle(cx, cy, r, sun) + circle(cx, cy, r + 5, sun, 0.09);
  if (gray) art += many(11, () => circle(between(660, 719), between(78, 131), between(2, 9), '#a3a7b5', 0.2));
  if (!light)
    art += flares(523, 73, 0.7) + flares(673, 45, 0.64) + flares(787, 65, 0.91) + flares(561, 30, 0.38);
  if (!gray)
    art += many(10, () =>
      group(
        between(380, 915),
        between(74, 175),
        (0.44 + random() * 0.98).toFixed(2),
        p('M-74 0L-24-2Q-13-6-5-5Q11-16 29-6L48-4 61-1 101 0 6 2Z', sun, 0.19),
      ),
    );
  art += p(
    'M0 143L241 144 298 135 406 193 458 163 502 182 536 174 552 184 574 178 611 194 655 176 688 172 701 162 735 171 815 126 920 172V235H0Z',
    mist,
    0.93,
  );
  if (vio || gray) {
    const peak =
      p(
        'M-205 162L-132 119 -112 95 -92 88 -73 69 -58 63 -37 31 -24 27 -5 2 0-2 9 14 16 16 35 44 46 48 79 85 102 93 116 113 176 138 186 163Z',
        ridge,
      ) +
      p(
        'M-205 162L-132 119 -112 95 -92 88 -73 69 -58 63 -37 31 -24 27 -5 2 0-2 -31 68 -24 62 -37 89 -26 82 -12 88 -93 129 -80 115Z',
        mist,
      ) +
      p(
        'M-92 88L-73 69 -58 63 -37 31 -24 27 -5 2 0-2 9 14 16 16 35 44 46 48 60 65 42 53 29 51 5 24 19 52 9 46 -1 34 -19 51 -8 26 -35 50 -30 36 -54 68 -66 72 -65 79Z',
        sun,
        0.96,
      ) +
      p('M-1 0L-9 24 -14 29 -12 18 -29 42 -27 32Z', sun);
    art +=
      group(gray ? 557 : 799, 112, 0.78, peak) +
      group(gray ? 640 : 682, gray ? 137 : 86, gray ? 0.71 : 0.98, peak);
  }
  if (ember) {
    const mesa = (x: number, y: number, s: number, c: string) =>
      group(
        x,
        y,
        s,
        p(
          'M-110 100L-64 74 -58 56 -49 55 -42 14 -36 11 -34 0 15 0 21 22 24 24 27 52 45 68 69 78 120 100Z',
          c,
        ) +
          p('M-34 1L-24 2 -29 48 -38 63 -51 65 -44 36 -39 16Z', '#ffb245', 0.62) +
          p('M-15 9V61L-8 28 -6 51 5 64 0 10Z', ink, 0.2),
      );
    art +=
      mesa(504, 105, 1.42, ridge) +
      mesa(741, 94, 1.19, ridge) +
      mesa(806, 138, 0.87, cliff) +
      mesa(587, 156, 0.74, ridge);
    art +=
      p('M0 220L436 182 502 210 584 214 635 219 720 200 832 187 920 109V344H0Z', ridge) +
      p('M420 245C480 213 710 223 920 246V344H0Z', sea) +
      p(
        'M517 216Q590 221 720 218L679 222H638L690 228H560L639 232L601 240L519 239L565 234 487 224Z',
        gold,
        0.66,
      );
    art +=
      p('M0 194L461 206Q560 222 690 270T920 308V344H0Z', cliff) +
      p('M920 182L824 207 786 226 714 235 679 250 556 279 453 308V344H920Z', ink);
    const cactus = (x: number, y: number, k: number) =>
      group(x, y, k, stroke('M0 1V-83M0-32Q-24-32-24-48V-65M0-25Q19-25 19-43V-50', ink, 10));
    art += cactus(757, 235, 1.16) + cactus(552, 279, 0.68) + cactus(712, 248, 0.34) + cactus(875, 219, 1.63);
  } else {
    if (jade) {
      art += p(
        'M0 240V100H330Q425 103 486 121Q524 128 534 172L583 196 654 208 676 190 707 186 728 164 765 150 784 120 920 107V226Z',
        ridge,
      );
      art +=
        woods(438, 610, (x) => 133 + (x - 438) * 0.46, 38, ridge, 50) +
        woods(675, 905, (x) => 209 - (x - 675) * 0.48, 45, ridge, 61);
    }
    art += p(
      'M0 140L351 160 438 172 488 190 530 186 559 198 610 211 638 213 672 203 755 197 791 168 861 148 920 99V238H0Z',
      ridge,
    );
    if (!blue) art += woods(457, 610, (x) => 185 + (x - 457) * 0.19, 15, ridge, 48);
    art += p('M0 217H920V345H0Z', ref('sea'));
    art += many(170, (i) => {
      let y = between(218, 342);
      return stroke(
        'M' + between(302, 921) + ' ' + y + 'h' + between(2, 38),
        i % 3 ? gold : cliff,
        (random() * 1.7 + 0.4).toFixed(2),
        (0.06 + random() * 0.24).toFixed(2),
      );
    });
    art += many(40, (i) =>
      stroke(
        'M' + (cx + between(-26 - i, 24 + i)) + ' ' + (217 + 2 * i) + 'h' + between(3, 32),
        sun,
        between(1, 3),
        (0.86 - i * 0.019).toFixed(2),
      ),
    );
    if (rose) {
      art += '<g class="beacon">' + p('M730 100L410 167 400 102Z', ref('beam'), 0.67) + '</g>';
      art += p(
        'M920 119L866 169 842 174 818 180 801 196 773 191 754 190 734 198 726 194 683 213 671 223 640 225 624 237 784 247 920 252Z',
        cliff,
      );
      art += woods(773, 917, (x) => 200 - (x - 773) * 0.33, 37, cliff, 45);
      art += group(
        732,
        189,
        1.02,
        p('M-16 5L-8-75H9L18 5Z', '#fff3da') +
          p('M-10-56H11L13-40H-12ZM-14-21H15L17-6H-16Z', '#db424f') +
          p('M4-74L9-74 18 4H7Z', cliff, 0.48) +
          p(
            'M-12-74H13L16-79H-15ZM-10-92L0-103L11-92Z M-9-93H10V-80H-9Z M-2-68H2V-61H-2Z M-2-35H2V-26H-2Z M-3 1V-10H3V1Z',
            ink,
          ) +
          p('M-6-90H7V-81H-6Z', sun) +
          circle(0, -86, 18, ref('glow')) +
          stroke('M0-103V-110M-15-80V-85H15V-80M-10-85V-80M10-85V-80', ink, 1.4) +
          p('M19 3V-13H45V4Z', sun) +
          p('M15-12L23-23H39L49-12Z', ink) +
          p('M23-9H27V-3H23ZM33 2V-8H38V2Z', cliff),
      );
      art +=
        p(
          'M920 148L847 199 810 213 766 201 744 190 725 189 696 197 677 214 658 217 649 227 617 235 672 234 697 237 667 241 763 249 757 259 712 263 689 271 620 285 912 317Z',
          ink,
        ) +
        p(
          'M718 193L683 211 690 204 679 206 703 193 729 189ZM682 215L652 226 668 215ZM755 203L716 201 732 198Z',
          ridge,
        );
      art +=
        woods(797, 921, (x) => 235 - (x - 797) * 0.52, 91, ink, 46) +
        pine(842, 221, 119, ink) +
        pine(882, 186, 140, ink) +
        boat(575, 245, 0.64);
    }
    if (blue) {
      art += boat(657, 246, 1.89) + boat(539, 228, 0.45) + boat(786, 232, 0.72);
      art += p('M920 153L798 189 769 211 724 221 755 224 920 226Z', cliff);
      for (let i = 0; i < 3; i++)
        art += group(
          i * -56,
          244 + i * 22,
          1,
          p('M290 20Q443-5 530 12T775 10T1040 4V145H290Z', [sea, cliff, ink][i]) +
            stroke('M290 20Q443-5 530 12T775 10T1040 4', sun, 2, 0.7),
        );
    }
    if (vio || gray || jade) {
      art += p(
        'M920 158L770 187 703 212 671 229 794 246 920 251ZM0 170L468 164 533 204 588 231 606 236 449 241 290 260 0 258Z',
        cliff,
      );
      art +=
        woods(438, 582, (x) => 166 + (x - 438) * 0.5, 49, cliff, 54) +
        woods(701, 920, (x) => 226 - (x - 701) * 0.32, 48, cliff, 62);
      if (jade)
        art += p(
          'M617 217L683 217 638 223 593 235 647 244 747 256 766 266 642 298 519 306 575 283 709 263 607 251 562 238 605 222Z',
          sun,
          0.48,
        );
      else art += boat(640, 250, 0.52);
    }
    if (!blue)
      art +=
        p('M0 186L419 198 486 233 528 249 564 264 597 294 684 304 810 251 920 193V344H0Z', ink) +
        woods(422, 559, (x) => 216 + (x - 422) * 0.38, rose ? 54 : 95, ink, 44) +
        woods(759, 930, (x) => 290 - (x - 759) * 0.47, 100, ink, 43) +
        pine(498, 253, rose ? 68 : 127, ink) +
        pine(801, 281, rose ? 77 : 157, ink);
  }
  if (!gray)
    art +=
      bird(546, 117, 0.72) +
      bird(514, 108, 0.5) +
      bird(530, 129, 0.42) +
      bird(658, 85, 0.48) +
      bird(671, 78, 0.34);
  return (
    '<svg aria-hidden="true" viewBox="' +
    (small ? '475 5 354 324' : '0 0 920 344') +
    '" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">' +
    art +
    '</svg>'
  );
}
