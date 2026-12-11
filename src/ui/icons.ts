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

export const ICONS = {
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

export type IconName = keyof typeof ICONS;
