// Pixel-art icons, 16x16, built from tiny grids and rendered as crisp SVG.
// Tool icons get an automatic dark outline (classic sprite look); top-bar icons are flat glyphs.

type Px = (string | null)[][];
const N = 16;
const INK = '#2b2840';
const GLYPH = '#3b3950';

const blank = (): Px => Array.from({ length: N }, () => Array<string | null>(N).fill(null));

/** Rows of chars -> pixels. '.' is empty. Palette values starting with '!' are drawn but never outlined. */
function grid(rows: string[], pal: Record<string, string>): { px: Px; raw: boolean[][] } {
  const px = blank();
  const raw = Array.from({ length: N }, () => Array<boolean>(N).fill(false));
  rows.forEach((row, y) => {
    for (let x = 0; x < Math.min(N, row.length); x++) {
      const v = pal[row[x]];
      if (!v) continue;
      px[y][x] = v.replace('!', '');
      raw[y][x] = v.startsWith('!');
    }
  });
  return { px, raw };
}

interface Seg { len: number; w: number; c: string; shade?: string; hi?: string }

/** A tool lying on the diagonal, tip at bottom-left, segments listed from the tip up. */
function diag(segs: Seg[], start = 2): Px {
  const px = blank();
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const d = x + y - 15;
      let k = Math.floor((x - y + 15) / 2) - start;
      if (k < 0) continue;
      for (const s of segs) {
        if (k < s.len) {
          if (Math.abs(d) <= s.w) px[y][x] = d > 0 && s.shade ? s.shade : d < 0 && s.hi ? s.hi : s.c;
          break;
        }
        k -= s.len;
      }
    }
  }
  return px;
}

function outline(px: Px, raw?: boolean[][]): Px {
  const out = px.map((r) => r.slice());
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      if (px[y][x]) continue;
      const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
        const nx = x + dx, ny = y + dy;
        return nx >= 0 && ny >= 0 && nx < N && ny < N && px[ny][nx] && !raw?.[ny][nx];
      });
      if (near) out[y][x] = INK;
    }
  }
  return out;
}

function svg(px: Px): string {
  let rects = '';
  for (let y = 0; y < N; y++) {
    let x = 0;
    while (x < N) {
      const c = px[y][x];
      if (!c) { x++; continue; }
      let e = x + 1;
      while (e < N && px[y][e] === c) e++;
      rects += `<rect x="${x}" y="${y}" width="${e - x}" height="1" fill="${c}"/>`;
      x = e;
    }
  }
  return `<svg viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges" aria-hidden="true">${rects}</svg>`;
}

const sprite = (rows: string[], pal: Record<string, string>) => {
  const g = grid(rows, pal);
  return svg(outline(g.px, g.raw));
};
const glyph = (rows: string[]) => svg(grid(rows, { k: GLYPH }).px);
const mirror = (rows: string[]) => rows.map((r) => r.padEnd(N, '.').split('').reverse().join(''));

const UNDO = [
  '................',
  '................',
  '.....k..........',
  '....kk..........',
  '...kkkkkkkkk....',
  '..kkkkkkkkkkk...',
  '...kkkkkkkkkkk..',
  '....kk.....kkk..',
  '.....k......kk..',
  '............kk..',
  '............kk..',
  '...........kkk..',
  '.....kkkkkkkk...',
  '.....kkkkkkk....',
  '................',
  '................',
];

const PIXEL_ICONS = {
  pencil: svg(outline(diag([
    { len: 1, w: 0, c: '#3a3a48' },
    { len: 2, w: 1, c: '#f6d2a2', shade: '#e0a970' },
    { len: 7, w: 1, c: '#ffd23f', shade: '#e8a700', hi: '#fff09a' },
    { len: 1, w: 1, c: '#c9ccd6', shade: '#9a9eac' },
    { len: 2, w: 1, c: '#ff8fab', shade: '#e0607e' },
  ]))),
  pen: svg(outline(diag([
    { len: 1, w: 0, c: '#2b2840' },
    { len: 2, w: 1, c: '#d9dce6', shade: '#a6aab8' },
    { len: 7, w: 1, c: '#9b6be0', shade: '#7340c0', hi: '#c19cf5' },
    { len: 3, w: 1, c: '#5a3ea0', shade: '#3f2a78' },
  ]))),
  marker: svg(outline(diag([
    { len: 2, w: 0, c: '#3a86e0' },
    { len: 1, w: 1, c: '#eef3f9', shade: '#c2cad6' },
    { len: 7, w: 2, c: '#7cc6f2', shade: '#3a8fd0', hi: '#c4e6fb' },
    { len: 2, w: 2, c: '#2459c4', shade: '#1a3a8f' },
  ], 1))),
  crayon: svg(outline(diag([
    { len: 1, w: 0, c: '#f25f5c' },
    { len: 2, w: 1, c: '#f25f5c', shade: '#c1121f' },
    { len: 5, w: 1, c: '#ffe3a3', shade: '#e8c070' },
    { len: 1, w: 1, c: '#f25f5c', shade: '#c1121f' },
    { len: 2, w: 1, c: '#ffe3a3', shade: '#e8c070' },
    { len: 1, w: 1, c: '#f25f5c', shade: '#c1121f' },
  ], 3))),
  spray: sprite([
    '..........s.s...',
    '...........s.s..',
    '......n...s.s...',
    '.....ccc........',
    '....ccccc.......',
    '....rrrrr.......',
    '....rrrrR.......',
    '....ooooO.......',
    '....yyyyY.......',
    '....ggggG.......',
    '....bbbbB.......',
    '....ppppP.......',
    '....cccccc......',
    '................',
  ], {
    s: '!#9b6be0', n: '#5e5e5e', c: '#c9ccd6', r: '#ff6b6b', R: '#e63946', o: '#ffb35c', O: '#f77f00',
    y: '#ffe14d', Y: '#ffc800', g: '#8fd16a', G: '#3fa34d', b: '#66aaf0', B: '#2459c4', p: '#c19cf5', P: '#7340c0',
  }),
  pixel: sprite([
    '................',
    '................',
    '................',
    '....rrr...rrr...',
    '...rrrrr.rrrrr..',
    '...rwwrrrrrrrr..',
    '...rwrrrrrrrrr..',
    '...rrrrrrrrrrR..',
    '...rrrrrrrrrrR..',
    '....rrrrrrrrR...',
    '.....rrrrrrR....',
    '......rrrrR.....',
    '.......rrR......',
    '........R.......',
  ], { r: '#ff6b8a', R: '#d63e62', w: '#ffffff' }),
  eraser: svg(outline(diag([
    { len: 6, w: 2, c: '#ffadc2', shade: '#e8708f', hi: '#ffd6e0' },
    { len: 5, w: 2, c: '#7fb3ea', shade: '#4f86c6', hi: '#cfe8ff' },
  ], 2))),
  fill: sprite([
    '................',
    '................',
    '.....kkkkkk.....',
    '....k......k....',
    '....k......k....',
    '..gggggggggggg..',
    '..bbbbbbbbbbbbb.',
    '..gwggggggggg.b.',
    '...wggggggggg.b.',
    '...gggggggggg.bb',
    '...ggggggggGg...',
    '....ggggggGg....',
    '....gggggggg....',
    '................',
  ], { k: '!#5e5e5e', g: '#d9dce6', G: '#a6aab8', w: '#ffffff', b: '#3a86e0' }),
  lasso: sprite([
    '................',
    '....oooooo......',
    '..oooooooooo....',
    '.oooooooooooo...',
    '.ooowoooooooo...',
    '.oowoooooooooo..',
    '.ooooooooooooO..',
    '..ooooooooooOO..',
    '...ooooooooOO...',
    '.....OOOOOO.....',
    '......k.........',
    '.....k..........',
    '.....k..........',
    '......kk........',
    '........k.......',
    '................',
  ], { o: '#ffb347', O: '#d9822b', w: '#ffe2b8', k: '!#5e5e5e' }),
  eyedropper: svg(outline(diag([
    { len: 1, w: 0, c: '#3a86e0' },
    { len: 4, w: 1, c: '#e6f2ff', shade: '#9fcdf5' },
    { len: 1, w: 2, c: '#5e5e5e', shade: '#3a3a3a' },
    { len: 4, w: 2, c: '#ff7aa2', shade: '#d6487a', hi: '#ffb3c9' },
  ], 2))),
  shape: sprite([
    '................',
    '.bbbbb....yyy...',
    '.bbbbb...yyyyy..',
    '.bbbbb...yyyyy..',
    '.bbbbb...yyyyY..',
    '.bbbbB....yyY...',
    '................',
    '................',
    '.......p........',
    '......ppp.......',
    '.....ppppp......',
    '....pppppPP.....',
    '...pppppppPP....',
    '................',
  ], { b: '#66aaf0', B: '#2459c4', y: '#ffe14d', Y: '#d4a000', p: '#ff8fab', P: '#e0607e' }),
  select: glyph([
    '................',
    '....kk.kk.kk....',
    '..k..........k..',
    '.k............k.',
    '................',
    '.k............k.',
    '..k..........k..',
    '....kk.kk.kk....',
    '.......k........',
    '......k.........',
    '.....kkk........',
    '.....kkk........',
    '......k.........',
    '.......k........',
    '........k.......',
    '................',
  ]),
  undo: glyph(UNDO),
  redo: glyph(mirror(UNDO)),
  back: glyph([
    '................',
    '................',
    '................',
    '.........kk.....',
    '........kkk.....',
    '.......kkk......',
    '......kkk.......',
    '.....kkk........',
    '.....kkk........',
    '......kkk.......',
    '.......kkk......',
    '........kkk.....',
    '.........kk.....',
    '................',
  ]),
  layers: glyph([
    '................',
    '................',
    '.......kk.......',
    '.....kkkkkk.....',
    '...kkkkkkkkkk...',
    '.kkkkkkkkkkkkkk.',
    '...kkkkkkkkkk...',
    '.k...kkkkkk...k.',
    '..kk...kk...kk..',
    '....kk....kk....',
    '.k....kkkk....k.',
    '..kk........kk..',
    '....kk....kk....',
    '......kkkk......',
    '................',
  ]),
  image: glyph([
    '................',
    '............kk..',
    '............kk..',
    '..........kkkkkk',
    '.kkkkkkkk.kkkkkk',
    '.k..........kk..',
    '.k..........kk..',
    '.k...kk.......k.',
    '.k...kk.......k.',
    '.k......k.....k.',
    '.k.....kkk..k.k.',
    '.k....kkkkkkkkk.',
    '.k...kkkkkkkkkk.',
    '.kkkkkkkkkkkkkk.',
    '................',
  ]),
  sticker: glyph([
    '................',
    '..kkkkkkkkkk....',
    '.k..........k...',
    '.k...........k..',
    '.k...k...k....k.',
    '.k............k.',
    '.k............k.',
    '.k..k......k..k.',
    '.k...kkkkkk...k.',
    '.k............k.',
    '.k.........kkkk.',
    '.k........k..k..',
    '.k........k.k...',
    '..k.......kk....',
    '...kkkkkkkk.....',
    '................',
  ]),
  export: glyph([
    '................',
    '.......kk.......',
    '......kkkk......',
    '.....kkkkkk.....',
    '....kk.kk.kk....',
    '.......kk.......',
    '.......kk.......',
    '.......kk.......',
    '.......kk.......',
    '..kk...kk...kk..',
    '..kk........kk..',
    '..kk........kk..',
    '..kkkkkkkkkkkk..',
    '..kkkkkkkkkkkk..',
    '................',
  ]),
  timing: glyph([
    '................',
    '.....kkkkkk.....',
    '...kk......kk...',
    '..k....k.....k..',
    '..k....k.....k..',
    '.k.....k......k.',
    '.k.....k......k.',
    '.k.....kkkk...k.',
    '.k............k.',
    '.k............k.',
    '..k..........k..',
    '..k..........k..',
    '...kk......kk...',
    '.....kkkkkk.....',
    '................',
  ]),
  paper: glyph([
    '................',
    '..kkkkkkkk......',
    '..k......kk.....',
    '..k..k.k.k.k....',
    '..k......kkkk...',
    '..k.k.......k...',
    '..k.....k...k...',
    '..k..k......k...',
    '..k.......k.k...',
    '..k...k.....k...',
    '..k.........k...',
    '..k.k....k..k...',
    '..k.........k...',
    '..kkkkkkkkkkk...',
    '................',
    '................',
  ]),
  studio: glyph([
    '................',
    '.kkkkkkkkkkkkkk.',
    '.k...k....k...k.',
    '.k.k.k....k.k.k.',
    '.k...k....k...k.',
    '.k.k.k....k.k.k.',
    '.k...k....k...k.',
    '.k.k.k....k.k.k.',
    '.k...k....k...k.',
    '.k.k.k....k.k.k.',
    '.k...k....k...k.',
    '.k.k.k....k.k.k.',
    '.k...k....k...k.',
    '.kkkkkkkkkkkkkk.',
    '................',
    '................',
  ]),
  focus: glyph([
    '................',
    '.kkkkk....kkkkk.',
    '.kkkkk....kkkkk.',
    '.kk..........kk.',
    '.kk..........kk.',
    '.kk..........kk.',
    '................',
    '................',
    '................',
    '................',
    '.kk..........kk.',
    '.kk..........kk.',
    '.kk..........kk.',
    '.kkkkk....kkkkk.',
    '.kkkkk....kkkkk.',
    '................',
  ]),
  unfocus: glyph([
    '................',
    '....kk....kk....',
    '....kk....kk....',
    '....kk....kk....',
    '.kkkkk....kkkkk.',
    '.kkkkk....kkkkk.',
    '................',
    '................',
    '................',
    '................',
    '.kkkkk....kkkkk.',
    '.kkkkk....kkkkk.',
    '....kk....kk....',
    '....kk....kk....',
    '....kk....kk....',
    '................',
  ]),
  swap: glyph([
    '................',
    '................',
    '..........k.....',
    '..........kk....',
    '..kkkkkkkkkkk...',
    '..kkkkkkkkkkkk..',
    '..........kk....',
    '..........k.....',
    '.....k..........',
    '....kk..........',
    '...kkkkkkkkkkk..',
    '..kkkkkkkkkkkk..',
    '....kk..........',
    '.....k..........',
    '................',
    '................',
  ]),
} as const;

/**
 * Tool icons: simple shapes with a dark outline (the current text color, so the active tool's outline turns accent)
 * and cheerful flat colors inside, like the old pixel sprites but cleaner. 24×24.
 */
const line = (body: string) =>
  `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

const YELLOW = '#ffd23f', PINK = '#ff8fab', RED = '#ff5d5d', BLUE = '#5b9dff', SKY = '#cfe8ff', MINT = '#45c9a0';
const ORANGE = '#ff9f40', WOOD = '#f6c99a', STEEL = '#c3cad6', PURPLE = '#9b7bff', WHITE = '#ffffff';

const TOOL_ICONS: Partial<Record<keyof typeof PIXEL_ICONS, string>> = {
  // a yellow pencil with a pink eraser, point down-left
  pencil: line(`<path d="M15 5l4 4-9.5 9.5-4-4z" fill="${YELLOW}"/><path d="M15 5l2-2a1.4 1.4 0 0 1 2 0l2 2a1.4 1.4 0 0 1 0 2l-2 2z" fill="${PINK}"/>`
    + `<path d="M13.5 6.5l4 4" /><path d="M5.5 14.5l4 4L4 21l-1-1z" fill="${WOOD}"/><path d="M3.6 18.6L3 21l2.4-.6z" fill="currentColor"/>`),
  // a gold pen nib with a drop of blue ink
  pen: line(`<path d="M12 3l6 7.5-3.5 9.5h-5L6 10.5z" fill="${YELLOW}"/><path d="M12 3v9"/><circle cx="12" cy="13.2" r="1.6" fill="${WHITE}"/>`
    + `<path d="M9.5 20h5v1.5h-5z" fill="${BLUE}"/>`),
  // a felt marker: white barrel, red cap and tip
  marker: line(`<rect x="8" y="2.5" width="8" height="5" rx="1.5" fill="${RED}"/><rect x="8" y="7.5" width="8" height="7" fill="${WHITE}"/>`
    + `<path d="M8.5 14.5h7l-1.5 4h-4z" fill="${STEEL}"/><path d="M10.5 18.5h3l-.8 3h-1.4z" fill="${RED}"/>`),
  // an orange wax crayon with its paper band
  crayon: line(`<path d="M12 2.5l3 5H9z" fill="${ORANGE}"/><rect x="9" y="7.5" width="6" height="14" rx="1" fill="${ORANGE}"/>`
    + `<rect x="9" y="11" width="6" height="7" fill="#fff1d6"/><path d="M10.5 13.5h3M10.5 15.5h3"/>`),
  // a pink spray can and colored mist
  spray: line(`<rect x="4.5" y="9" width="9" height="12.5" rx="2" fill="${PINK}"/><path d="M6.5 9V6.5h5V9" fill="${STEEL}"/><path d="M11.5 7.5H14"/>`
    + `<rect x="6.5" y="13" width="5" height="4" rx="1" fill="${WHITE}"/>`
    + `<circle cx="17.5" cy="4.5" r="1" fill="${YELLOW}" stroke="none"/><circle cx="20.5" cy="7" r="1" fill="${BLUE}" stroke="none"/>`
    + `<circle cx="17" cy="9" r="1" fill="${MINT}" stroke="none"/><circle cx="21" cy="11" r="1" fill="${PINK}" stroke="none"/>`),
  // blocky pixels in two colors
  pixel: line(`<rect x="3.5" y="3.5" width="8" height="8" rx="1" fill="${PURPLE}"/><rect x="12.5" y="3.5" width="8" height="8" rx="1" fill="${WHITE}"/>`
    + `<rect x="3.5" y="12.5" width="8" height="8" rx="1" fill="${WHITE}"/><rect x="12.5" y="12.5" width="8" height="8" rx="1" fill="${MINT}"/>`),
  // a pink and blue eraser on a slant
  eraser: line(`<path d="M14.5 3.5l6 6-5.2 5.2-6-6z" fill="${PINK}"/><path d="M9.3 8.7l6 6L11 19H6.5l-3-3z" fill="${BLUE}"/><path d="M12 19h8.5"/>`),
  // a blue paint bucket pouring a red drop
  fill: line(`<path d="M11 3.5l7.5 7.5-6.8 6.8a2 2 0 0 1-2.8 0l-4.7-4.7a2 2 0 0 1 0-2.8z" fill="${SKY}"/><path d="M4.5 10.5h13.5l-6.3 6.3a2 2 0 0 1-2.8 0l-4.7-4.7z" fill="${BLUE}"/>`
    + `<path d="M8 2l3 3"/><path d="M20.5 14.5c1.2 1.9 1.8 3 1.8 3.9a1.8 1.8 0 0 1-3.6 0c0-.9.6-2 1.8-3.9z" fill="${RED}"/>`),
  // an orange lasso loop with its rope
  lasso: line(`<ellipse cx="13" cy="9" rx="8" ry="5.5" fill="${ORANGE}"/><ellipse cx="13" cy="9" rx="4.5" ry="2.5" fill="#ffd9a8" stroke="none"/>`
    + `<path d="M7.5 13c-1.5 1.5-2 3.5-.5 5s.5 3.5-2 3.5" stroke="#a0653a"/>`),
  // an eyedropper with a red bulb and a drop
  eyedropper: line(`<path d="M14 6.5l3.5-3.5a2.1 2.1 0 0 1 3 3L17 9.5z" fill="${RED}"/><path d="M12.5 5l6.5 6.5"/>`
    + `<path d="M15.5 8.5L7 17l-3 1 1-3 8.5-8.5z" fill="${SKY}"/><path d="M5 18l2-2" stroke="${RED}" stroke-width="2.2"/>`),
  // a blue square, a yellow circle and a pink triangle
  shape: line(`<rect x="2.5" y="10" width="9.5" height="9.5" rx="1.5" fill="${BLUE}"/><circle cx="16.5" cy="7.5" r="5" fill="${YELLOW}"/>`
    + `<path d="M17 13.5l4.5 7.5h-9z" fill="${PINK}"/>`),
  // a dashed box and a white pointer
  select: line(`<rect x="3" y="3" width="14" height="14" rx="1" fill="${SKY}" fill-opacity=".5" stroke-dasharray="3 3"/>`
    + `<path d="M12.5 12.5l8 3-3.5 1.5-1.5 3.5z" fill="${WHITE}"/>`),
};

/** Brushes that only have the line style. */
const MIXED_MEDIA_ICONS = {
  // newspaper dots: big in the middle, small at the edge
  halftone: line(`<rect x="3" y="3" width="18" height="18" rx="2" fill="${WHITE}"/>`
    + `<g fill="${RED}" stroke="none"><circle cx="8" cy="8" r="1"/><circle cx="12" cy="8" r="1.5"/><circle cx="16" cy="8" r="1"/>`
    + `<circle cx="8" cy="12" r="1.5"/><circle cx="12" cy="12" r="2.2"/><circle cx="16" cy="12" r="1.5"/>`
    + `<circle cx="8" cy="16" r="1"/><circle cx="12" cy="16" r="1.5"/><circle cx="16" cy="16" r="1"/></g>`),
  // a strip of mint washi tape with torn ends
  tape: line(`<path d="M3.5 13.5l1.2-1.6-.9-1.4L5 9l11.5-5.5 1.2 1.6.9-.2.4 1.8 1.5 1.2-.7 1.4L8 15.5l-1.4-.5-1 1.3z" fill="${MINT}" fill-opacity=".85"/>`
    + `<path d="M6.5 11.5l11-5.3" stroke="${WHITE}" stroke-width="1"/><path d="M8 20.5h12" stroke-dasharray="2 2"/>`),
  // a sheet folded corner-down, crease shaded
  fold: line(`<path d="M4 4h16v10l-6 6H4z" fill="${WHITE}"/><path d="M14 20v-6h6z" fill="${STEEL}"/><path d="M4 12l10 2" stroke-dasharray="2 2"/>`),
  // two out-of-line print layers, pink and blue
  riso: line(`<circle cx="10" cy="11" r="6.5" fill="#ff4fa3" fill-opacity=".85" stroke="none"/><circle cx="14" cy="13" r="6.5" fill="${BLUE}" fill-opacity=".75"/>`),
  // a carving gouge on a dark block with white cuts
  linocut: line(`<rect x="3" y="11" width="13" height="10" rx="1.5" fill="#2b2840"/><path d="M6 14.5l4-1M7 17.5l5-1.5" stroke="${WHITE}"/>`
    + `<path d="M13 9l6-6 2 2-6 6z" fill="${WOOD}"/><path d="M13 9l-2 3 3-1" fill="${STEEL}"/>`),
  // a copied page with toner specks
  photocopy: line(`<rect x="5" y="3" width="14" height="18" rx="1.5" fill="${WHITE}"/><path d="M8 8h8M8 11h8M8 14h5" stroke-width="2.2"/>`
    + `<circle cx="15.5" cy="17" r=".8" fill="currentColor" stroke="none"/><circle cx="9" cy="18" r=".6" fill="currentColor" stroke="none"/>`),
  // a flat brush with a thick, opaque yellow tip
  gouache: line(`<path d="M15 3l6 6-4 4-6-6z" fill="${WOOD}"/><path d="M11 7l6 6-3 3-6-6z" fill="${STEEL}"/><path d="M8 10l6 6c-2 3-6 5-11 5 0-5 2-9 5-11z" fill="${YELLOW}"/>`),
  // a soft blue wash with a darker pooled rim
  watercolor: line(`<path d="M4 15c0-5 4-10 9-10s7 4 7 8-4 7-9 7-7-1-7-5z" fill="${SKY}" stroke="${BLUE}"/><path d="M8 12c2-2 5-3 8-2" stroke="${WHITE}"/>`),
  // a black charcoal stick with smudge
  charcoal: line(`<path d="M4 20c4-1 8-3 12-6" stroke="${STEEL}" stroke-width="4" opacity=".6"/><path d="M13 5l6 6-5 5-6-6z" fill="#3a3a48"/>`),
  // sparkly flakes
  glitter: line(`<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" fill="${YELLOW}"/><path d="M18 15l.8 2.2L21 18l-2.2.8L18 21l-.8-2.2L15 18l2.2-.8z" fill="${PINK}"/><circle cx="6" cy="18" r="1.3" fill="${PURPLE}"/>`),
  // a needle and a dashed red thread
  stitch: line(`<path d="M3 18c4-6 10-8 18-9" stroke="${RED}" stroke-dasharray="3 2.5" stroke-width="2"/><path d="M15 4l5 5" stroke-width="2"/><circle cx="16.3" cy="5.3" r=".7" fill="${WHITE}"/>`),
  // a metal staple
  staple: line(`<path d="M5 15V9h14v6" fill="none" stroke-width="2.4"/><path d="M5 9h14" stroke="${STEEL}" stroke-width="1.2"/>`),
  // a brown coffee ring stain
  coffee: line(`<circle cx="12" cy="12" r="7.5" fill="#f3e3cc" stroke="#8a5a2b" stroke-width="2"/><path d="M6.5 9a7 7 0 0 1 6-4" stroke="#8a5a2b" stroke-width="1" opacity=".5"/><circle cx="20.5" cy="18" r="1" fill="#8a5a2b" stroke="none"/>`),
  // a beige roll-off strip of masking tape
  masking: line(`<path d="M3.5 13.5l1.2-1.6-.9-1.4L5 9l11.5-5.5 1.2 1.6.9-.2.4 1.8 1.5 1.2-.7 1.4L8 15.5l-1.4-.5-1 1.3z" fill="#e6d7a8" stroke="#a8925a"/>`),
  // a watercolor blot with a cauliflower bloom inside
  bloom: line(`<path d="M4 15c0-5 4-10 9-10s7 4 7 8-4 7-9 7-7-1-7-5z" fill="${SKY}" stroke="${BLUE}"/><path d="M10 10.5c1-1.5 2.5-1 3 0 1.4-.6 2.4.6 2 1.8 1 .8.4 2.4-.9 2.3-.6 1.2-2.3 1.2-2.8 0-1.3.3-2.2-1-1.5-2 -.7-.8-.4-1.9.2-2.1z" fill="${WHITE}" fill-opacity=".7" stroke="${BLUE}" stroke-width="1"/>`),
  torn: line(`<path d="M5 6l3 1 2-1.5 3 1.2 2.5-1 3.5 1.3-.8 3 1 2.5-1 3 .7 3-3 .7-2.5-1-3 1.2-2-1-3 .8.6-3-1-2.5 1-3z" fill="none" stroke-width="2.6"/><path d="M8.5 9.5h7v5h-7z" stroke="none" fill="none"/>`),
  torn2: line(`<path d="M5 6l3 1 2-1.5 3 1.2 2.5-1 3.5 1.3-.8 3 1 2.5-1 3 .7 3-3 .7-2.5-1-3 1.2-2-1-3 .8.6-3-1-2.5 1-3z" fill="#f3e3cc" stroke-width="2.6"/>`),
};

type IconKey = keyof typeof PIXEL_ICONS | keyof typeof MIXED_MEDIA_ICONS;
export const ICONS: Record<IconKey, string> = { ...PIXEL_ICONS, ...TOOL_ICONS, ...MIXED_MEDIA_ICONS } as Record<IconKey, string>;

export type IconName = keyof typeof ICONS;
