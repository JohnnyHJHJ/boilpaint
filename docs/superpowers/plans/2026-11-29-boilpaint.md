# Boilpaint Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an installable, offline web app for a Galaxy Tab + S Pen where every stroke and image boils like hand-drawn animation. It has layers and exports looping MP4s.

**Architecture:** The project is an immutable data model: layers of vector *items*, with undo as a list of project snapshots. A layer's items split into *runs* of the same boil setting. Each run rasterizes once with Canvas 2D (the brushes). Every frame, a WebGL2 compositor pushes each run through its boil shader for the current boil frame. Export runs that same compositor offscreen into WebCodecs H.264, muxed by Mediabunny.

**Tech Stack:** TypeScript, Vite 8, Vitest 5, WebGL2, Canvas 2D (OffscreenCanvas), Mediabunny 1.66 (WebCodecs MP4), idb 8 (IndexedDB), fflate 0.8 (zip), vite-plugin-pwa 2, GitHub Actions → GitHub Pages. No UI framework: plain DOM modules.

**Spec:** `docs/superpowers/specs/2026-11-29-boilpaint-design.md`

## Global Constraints

- Target: Chrome on Android, Galaxy Tab S-series, landscape-first. A mouse must also draw, for PC testing.
- Pen draws; fingers never draw. No pressure sensitivity: width is constant.
- Brush size 1–200 px.
- Canvas presets: 16:9 = 1920×1080, 9:16 = 1080×1920, 4:3 = 1440×1080, 3:4 = 1080×1440, 1:1 = 1080×1080. Custom W×H from 16 to 4096 px per side.
- Boil types: `boil`, `shimmer`, `sparkle`, `glow`, `none`. Strength 0–100.
- Timing: `hold` ∈ {1,2,3,4} video frames per boil frame (default 3), `frames` ∈ 2–8 (default 3). Preview and export run at 24 fps.
- Export length rounds to the nearest whole loop, minimum one loop, and the dialog shows the rounded length.
- Smooth parts of boil types (glow halo, shimmer flicker) complete a whole number of cycles per loop.
- Drawing order within a layer always holds.
- Works offline after first load. Projects are stored only on the device. The repo is public and holds code only.
- Undo stack: 100 steps.

## Review Focus

1. **Palm on the screen while the pen draws** → no marks, no pan jump. The pen stroke continues. *(Task 7: `routePointer` palm tests.)*
2. **Odd custom sizes (e.g. 1081×1921) exported to MP4** → the encoder gets even dimensions, padded with the background color, and doesn't throw. *(Task 2: `evenSize`; Task 12: export test.)*
3. **App backgrounded or killed right after drawing** → the last stroke is saved. *(Task 11: autosave flush on `visibilitychange`.)*
4. **Importing a 12-megapixel photo** → it is downscaled to fit the canvas (max 4096), so the tab doesn't run out of memory. *(Task 9: `fitImageSize`.)*
5. **Lasso that is a tap or a near-zero-area loop** → it selects the topmost item under the pen, or nothing, and never crashes. *(Task 4: `lassoSelect` tests.)*

---

## File structure

```
index.html
vite.config.ts            base './', PWA plugin
.github/workflows/deploy.yml
.claude/launch.json       dev server for the preview pane
public/icons/…            app icons (192, 512)
src/main.ts               boots router: projects screen ↔ editor
src/model/types.ts        all shared types
src/model/timing.ts       boil timing math
src/model/presets.ts      canvas presets, size clamping, even sizes, image fit
src/model/palette.ts      the 64-swatch palette
src/model/project.ts      pure project operations (create, layers, items)
src/model/runs.ts         split a layer's items into runs
src/model/history.ts      undo/redo snapshots
src/model/geometry.ts     Mat2D, bounds, point-in-polygon, hit tests
src/model/select.ts       lasso selection, transform selected items
src/model/flood.ts        flood fill → mask
src/model/rng.ts          seeded RNG (mulberry32)
src/render/brushes.ts     Canvas 2D drawing of each item kind/brush
src/render/raster.ts      run → OffscreenCanvas cache
src/render/gl.ts          WebGL2 helpers (program, texture, FBO, quad)
src/render/shaders.ts     GLSL for boil types, image posterize, composite
src/render/compositor.ts  draws a whole project for a given boil frame
src/render/view.ts        pan/zoom viewport math
src/input/pointer.ts      pointer routing, palm rejection, side button
src/input/gestures.ts     pinch/pan/tap classification
src/storage/db.ts         IndexedDB: projects, assets, thumbnails, autosave
src/storage/file.ts       .boil zip save/open
src/export/mp4.ts         MP4 + PNG export, share/download
src/ui/icons.ts           pixel-art SVG icons
src/ui/projects.ts        projects grid + new canvas dialog
src/ui/editor.ts          editor screen: wires canvas, tools, panels
src/ui/tools.ts           left tool rail + brush popover
src/ui/palette-panel.ts   right palette, recent, custom, HSV picker
src/ui/layers-panel.ts    layers sheet
src/ui/export-dialog.ts   export sheet
src/ui/style.css
src/spike/pen.html        S Pen event spike page
tests/…                   mirrors src/model, src/input, src/storage, src/export
```

---

### Task 1: Scaffold, deploy, and S Pen spike

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `src/main.ts`, `src/spike/pen.html`, `.github/workflows/deploy.yml`, `.claude/launch.json`, `.gitignore`

**Interfaces:**
- Produces: `npm run dev` (Vite on port 5173), `npm test` (vitest run), `npm run build` → `dist/`. The live site is at `https://<user>.github.io/boilpaint/`, and the spike is at `…/spike/pen.html`.

- [ ] **Step 1:** `npm create vite@latest . -- --template vanilla-ts`, then add `vitest`, `mediabunny`, `idb`, `fflate`, `vite-plugin-pwa`. Set `base: './'` and add `src/spike/pen.html` as a second build input.
- [ ] **Step 2:** Write `src/spike/pen.html`: a full-screen area that logs `pointerType`, `button`, `buttons`, `width`/`height`, `pressure`, and the coalesced event count for every pointer event. Draw pen paths in black, touch paths in red, and show a big readout of the last `buttons` value.
- [ ] **Step 3:** Run `npm run build`. Expected: `dist/index.html` and `dist/spike/pen.html` exist.
- [ ] **Step 4:** Add the GitHub Actions workflow (`actions/configure-pages`, `upload-pages-artifact` of `dist`, `deploy-pages`). Create the public repo `boilpaint` with `gh repo create boilpaint --public --source . --push`, enable Pages for Actions with `gh api -X POST repos/{owner}/boilpaint/pages -f build_type=workflow`, and wait for the run with `gh run watch`.
- [ ] **Step 5:** Ask Jed to open the spike URL on the tablet and report what `buttons` shows with the S Pen side button held, and with a palm resting on the screen. Record the result in `docs/spike-results.md`. That value decides the `routePointer` side-button rule in Task 7.
- [ ] **Step 6:** Commit: `chore: scaffold Boilpaint, Pages deploy, S Pen spike`.

### Task 2: Types, timing, presets, palette, RNG

**Files:**
- Create: `src/model/types.ts`, `src/model/timing.ts`, `src/model/presets.ts`, `src/model/palette.ts`, `src/model/rng.ts`
- Test: `tests/model/timing.test.ts`, `tests/model/presets.test.ts`, `tests/model/palette.test.ts`

**Interfaces — Produces (`types.ts`):**
```ts
export type BoilType = 'boil' | 'shimmer' | 'sparkle' | 'glow' | 'none';
export interface BoilSetting { type: BoilType; strength: number }      // 0..100
export type BrushId = 'pencil' | 'pen' | 'marker' | 'crayon' | 'spray' | 'pixel';
export type Mat2D = [number, number, number, number, number, number];   // a b c d e f (canvas setTransform order)
export interface Timing { hold: 1 | 2 | 3 | 4; frames: number }         // frames 2..8
interface ItemBase { id: string; transform: Mat2D }
export interface StrokeItem extends ItemBase { kind: 'stroke'; brush: BrushId; color: string; size: number; opacity: number; points: number[]; boil: BoilSetting; seed: number }
export interface ShapeItem  extends ItemBase { kind: 'shape'; shape: 'line' | 'rect' | 'ellipse'; brush: BrushId; color: string; size: number; opacity: number; a: [number, number]; b: [number, number]; boil: BoilSetting; seed: number }
export interface FillItem   extends ItemBase { kind: 'fill'; color: string; opacity: number; mask: string /* asset id, 8-bit alpha PNG */; x: number; y: number; w: number; h: number; boil: BoilSetting }
export interface EraseItem  extends ItemBase { kind: 'erase'; size: number; points: number[] }
export type Item = StrokeItem | ShapeItem | FillItem | EraseItem;
export type DrawItem = Exclude<Item, EraseItem>;
export interface DrawingLayer { kind: 'drawing'; id: string; name: string; visible: boolean; opacity: number; items: Item[] }
export interface ImageLayer { kind: 'image'; id: string; name: string; visible: boolean; opacity: number; asset: string; w: number; h: number; transform: Mat2D; boil: BoilSetting; posterize: number /* 0 = off, else 2..32 */ }
export type Layer = DrawingLayer | ImageLayer;
export interface Project { id: string; name: string; width: number; height: number; background: string; timing: Timing; layers: Layer[]; activeLayerId: string; createdAt: number; updatedAt: number }
export const IDENTITY: Mat2D = [1, 0, 0, 1, 0, 0];
export const VIDEO_FPS = 24;
```
- `timing.ts`: `loopVideoFrames(t: Timing): number`, `boilFrameAt(videoFrame: number, t: Timing): number`, `roundExportLength(seconds: number, t: Timing): { frames: number; seconds: number }`, `DEFAULT_TIMING: Timing = { hold: 3, frames: 3 }`
- `presets.ts`: `CANVAS_PRESETS: { label: string; w: number; h: number }[]` (exact values in Global Constraints), `clampCanvasSize(w, h): [number, number]` (16..4096), `evenSize(w, h): [number, number]` (rounds each up to even), `fitImageSize(iw, ih, maxW, maxH): [number, number]` (keeps aspect, never upscales)
- `palette.ts`: `PALETTE: string[]` (64 `#rrggbb`, in hue rows: neutrals, skin tones, reds, oranges, yellows, greens, blues, purples, pastels)
- `rng.ts`: `mulberry32(seed: number): () => number`

- [ ] **Step 1: Write failing tests**
```ts
test('loop of default timing is 9 video frames', () => expect(loopVideoFrames({hold:3,frames:3})).toBe(9));
test('boilFrameAt holds and wraps', () => {
  const t = {hold:3, frames:3} as const;
  expect([0,1,2,3,8,9].map(f => boilFrameAt(f, t))).toEqual([0,0,0,1,2,0]);
});
test('10 s rounds to 27 loops = 10.125 s', () => expect(roundExportLength(10, DEFAULT_TIMING)).toEqual({frames:243, seconds:10.125}));
test('tiny length is at least one loop', () => expect(roundExportLength(0.01, DEFAULT_TIMING).frames).toBe(9));
test('evenSize pads odd sizes', () => expect(evenSize(1081, 1921)).toEqual([1082, 1922]));
test('clamp', () => expect(clampCanvasSize(5, 9000)).toEqual([16, 4096]));
test('fitImageSize downsizes a 12MP photo into 1080x1920', () => expect(fitImageSize(4000, 3000, 1080, 1920)).toEqual([1080, 810]));
test('fitImageSize never upscales', () => expect(fitImageSize(100, 50, 1080, 1920)).toEqual([100, 50]));
test('palette has 64 unique hex colors', () => { expect(PALETTE).toHaveLength(64); expect(new Set(PALETTE).size).toBe(64); PALETTE.forEach(c => expect(c).toMatch(/^#[0-9a-f]{6}$/)); });
test('mulberry32 is deterministic', () => expect(mulberry32(7)()).toBe(mulberry32(7)()));
```
- [ ] **Step 2:** `npx vitest run tests/model` → FAIL (modules missing).
- [ ] **Step 3:** Implement the modules above.
- [ ] **Step 4:** `npx vitest run tests/model` → PASS.
- [ ] **Step 5:** Commit: `feat(model): types, timing, presets, palette`.

### Task 3: Project operations, runs, history

**Files:**
- Create: `src/model/project.ts`, `src/model/runs.ts`, `src/model/history.ts`
- Test: `tests/model/project.test.ts`, `tests/model/runs.test.ts`, `tests/model/history.test.ts`

**Interfaces:**
- Consumes: Task 2 types.
- Produces:
  - `project.ts` (all pure; they return a new `Project` and share untouched layers): `createProject(opts: { name: string; width: number; height: number; background: string }): Project` (one drawing layer "Layer 1", `DEFAULT_TIMING`), `newId(): string`, `addDrawingLayer(p, aboveId?)`, `addImageLayer(p, layer: Omit<ImageLayer,'id'|'kind'>)`, `removeLayer(p, id)` (never removes the last layer), `moveLayer(p, id, toIndex)`, `duplicateLayer(p, id)`, `mergeDown(p, id)` (drawing onto drawing only: concatenates items; a no-op otherwise), `updateLayer(p, id, patch)`, `appendItem(p, layerId, item)`, `updateItems(p, layerId, ids: string[], fn: (it: Item) => Item)`, `removeItems(p, layerId, ids)`, `getLayer(p, id)`.
  - `runs.ts`: `interface Run { key: string; boil: BoilSetting; ops: Item[] }`, `boilKey(b: BoilSetting): string`, `splitRuns(items: Item[]): Run[]`. A run is a maximal group of consecutive draw items with the same `boilKey` (erase items don't break a run). `ops` holds the run's draw items, plus every erase item that comes after the run's first draw item, in original order.
  - `history.ts`: `class History { constructor(initial: Project, limit = 100); get current(): Project; push(p: Project): void; undo(): Project | null; redo(): Project | null; canUndo: boolean; canRedo: boolean }`

- [ ] **Step 1: Write failing tests**
```ts
// runs
const b = {type:'boil',strength:50}, g = {type:'glow',strength:50};
test('A(boil) B(boil) is one run', () => expect(splitRuns([s('A',b), s('B',b)]).map(r => r.ops.map(o => o.id))).toEqual([['A','B']]));
test('order holds across effects', () => expect(splitRuns([s('A',b), s('B',g), s('C',b)]).map(r => r.ops.map(o => o.id))).toEqual([['A'],['B'],['C']]));
test('eraser cuts every run beneath it', () => expect(splitRuns([s('A',b), s('B',g), e('E'), s('C',b)]).map(r => r.ops.map(o => o.id))).toEqual([['A','E'],['B','E'],['C']]));
test('eraser does not split a run', () => expect(splitRuns([s('A',b), e('E'), s('B',b)]).map(r => r.ops.map(o => o.id))).toEqual([['A','E','B']]));
test('different strength = different run', () => expect(splitRuns([s('A',b), s('B',{type:'boil',strength:51})])).toHaveLength(2));
test('leading eraser belongs to no run', () => expect(splitRuns([e('E'), s('A',b)]).map(r => r.ops.map(o => o.id))).toEqual([['A']]));
// project
test('removeLayer keeps at least one layer', ...);
test('mergeDown concatenates items below-first', ...);
test('appendItem leaves other layers referentially equal', ...);
// history
test('undo/redo round-trip', ...); test('push after undo clears redo', ...); test('limit drops oldest', ...);
```
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit: `feat(model): project ops, runs, history`.

### Task 4: Geometry, lasso select, flood fill

**Files:**
- Create: `src/model/geometry.ts`, `src/model/select.ts`, `src/model/flood.ts`
- Test: `tests/model/geometry.test.ts`, `tests/model/select.test.ts`, `tests/model/flood.test.ts`

**Interfaces:**
- Produces:
  - `geometry.ts`: `mul(a: Mat2D, b: Mat2D): Mat2D`, `invert(m): Mat2D`, `apply(m, x, y): [number, number]`, `aroundPoint(m: Mat2D, cx, cy): Mat2D`, `itemBounds(it: DrawItem): { x; y; w; h }` (after transform, including half the brush size), `pointInPolygon(x, y, poly: number[]): boolean`, `segmentsIntersect(...)`.
  - `select.ts`: `lassoSelect(layer: DrawingLayer, poly: number[], tapRadius = 12): string[]`. An item is hit if any of its transformed points is inside `poly`, or any segment crosses a `poly` edge, or (fills) the polygon covers its bounds center. If the polygon's area is < 64 px², treat it as a tap at its centroid and return the topmost item within `tapRadius` (or `[]`). Erase items are never selected. Also `transformItems(layer, ids, m: Mat2D): DrawingLayer` (pre-multiplies `m` into each item's transform).
  - `flood.ts`: `floodFill(rgba: Uint8ClampedArray, w: number, h: number, x: number, y: number, tolerance = 32): { mask: Uint8Array; x: number; y: number; w: number; h: number } | null`. Scanline fill on RGBA distance. The mask is cropped to the filled bounds. It returns null if the start point is out of bounds.

- [ ] **Step 1: Write failing tests**
```ts
test('lasso around one of two strokes selects it', ...);
test('lasso crossing a stroke with no points inside still selects it', ...);
test('tap (zero-area lasso) selects topmost item under it', ...);
test('tap on empty space selects nothing', () => expect(lassoSelect(layer, [500,500,500,500,500,500])).toEqual([]));
test('self-intersecting lasso does not throw', ...);
test('erase items are never selected', ...);
test('transformItems moves bounds by translation', ...);
test('invert(mul(a,b)) round-trips a point', ...);
test('flood fills enclosed square and not outside', ...);
test('flood out of bounds returns null', () => expect(floodFill(px, 10, 10, -1, 3)).toBeNull());
```
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit: `feat(model): geometry, lasso select, flood fill`.

### Task 5: Brushes and run rasterizing (Canvas 2D)

**Files:**
- Create: `src/render/brushes.ts`, `src/render/raster.ts`, `src/dev/brushes.html` (dev-only visual test page)

**Interfaces:**
- Consumes: Task 2 types, `splitRuns`, `mulberry32`.
- Produces:
  - `brushes.ts`: `drawItem(ctx: OffscreenCanvasRenderingContext2D, it: Item, assets: AssetCache): void`. Erase items draw with `destination-out`. `interface AssetCache { get(id: string): ImageBitmap | undefined }`.
  - `raster.ts`: `class RunRaster { constructor(width: number, height: number); canvasFor(run: Run, assets: AssetCache): OffscreenCanvas; prune(liveKeys: Set<string>): void }`. The cache key is `run.key + ':' + run.ops.map(o => o.id + o.transform.join(',')).join('|')`. It re-rasterizes only when the key changes.

Brush looks (spec table):
- **pen:** round caps and joins, smoothed with a quadratic midpoint path.
- **pencil:** the pen path at 90% alpha, masked by a seeded grain pattern (a 64 px noise tile) so the edge looks slightly grainy.
- **marker:** draw the path opaque into a scratch canvas, then composite with `opacity`, so a stroke never darkens where it overlaps itself.
- **crayon:** stamp a seeded waxy texture tile every `size*0.25` px along the path.
- **spray:** `size*size*0.02` seeded dots per 4 px of path, within a radius of `size/2`.
- **pixel:** `imageSmoothingEnabled = false`, integer-snapped square stamps along a Bresenham line.
- **shape:** builds a path for line/rect/ellipse between `a` and `b`, then strokes it with the item's brush.
- **fill:** draws the mask asset tinted with `color` at `x, y`.

- [ ] **Step 1:** Implement `brushes.ts` and `raster.ts`.
- [ ] **Step 2:** Build `src/dev/brushes.html`, which draws a sample zig-zag at sizes 1, 4, 16 and 64 for every brush, plus an eraser cut through a marker, using `RunRaster` onto a visible canvas.
- [ ] **Step 3:** Verify in the preview pane (`npm run dev`, open `/src/dev/brushes.html`). Expected: a 1 px line is visible and crisp, pixel squares have no blur, a marker overlap doesn't darken, and the eraser cut shows the background through it. Take a screenshot for the record.
- [ ] **Step 4:** Commit: `feat(render): brushes and run raster cache`.

### Task 6: Boil shaders, compositor, viewport

**Files:**
- Create: `src/render/gl.ts`, `src/render/shaders.ts`, `src/render/compositor.ts`, `src/render/view.ts`, `src/dev/boil.html`
- Test: `tests/render/view.test.ts`

**Interfaces:**
- Consumes: `RunRaster`, `splitRuns`, `boilFrameAt`, the types.
- Produces:
  - `compositor.ts`: `class Compositor { constructor(canvas: HTMLCanvasElement | OffscreenCanvas); setProject(p: Project, assets: AssetCache): void; render(boilFrame: number, view: View | null): void /* null = 1:1 full canvas, for export */; readPixel(x, y): [r,g,b,a]; dispose(): void }`
  - `view.ts`: `interface View { scale: number; tx: number; ty: number; rotation: number }`, `fitView(canvasW, canvasH, screenW, screenH, margin = 40): View`, `screenToCanvas(v, x, y)`, `canvasToScreen(v, x, y)`, `zoomAround(v, factor, sx, sy): View` (scale clamped 0.1–8).

Shader rules (`shaders.ts`; values tuned by eye later):
- Seed per boil frame: `seed = frameIndex * 7.31 + runHash`. Noise: 4-octave value-noise fBm, scale `1/24` canvas px. Displacement in canvas px = `strength/100 * 6`. The UV offset is `(fbm(p+seed) - .5, fbm(p+seed+19.1) - .5) * 2 * disp`.
- **shimmer:** after displacement, multiply RGB by `1 + 0.12*(hash(seed)-.5)` and shift hue by ±6°.
- **sparkle:** add white glints where a cell hash (cell size 10 px) > 0.93 and the source alpha > 0, with a 2–3 px plus-shaped falloff. Re-rolled per frame.
- **glow:** a halo made of 12 displaced alpha taps at radii 4 and 9 px, colored with the source color at max of the taps, alpha × 0.5 × strength/100, drawn under the line.
- **none:** a straight copy (no displacement).
- **image layers:** sample through the inverse transform, posterize RGB to `posterize` levels if > 0, then apply the boil type.
- Per layer: run passes go into a layer FBO in order, and the layer composites with `opacity`. Hidden layers are skipped. Clear to `project.background`.
- Per-frame textures upload only when `RunRaster` returns a new canvas.

- [ ] **Step 1: Write failing view tests**
```ts
test('fitView centers a 1080x1920 canvas in a 1600x1000 screen', ...);
test('screenToCanvas inverts canvasToScreen', ...);
test('zoomAround keeps the focus point fixed', ...);
test('zoom clamps to 0.1..8', ...);
```
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement `view.ts` → PASS.
- [ ] **Step 4:** Implement `gl.ts`, `shaders.ts`, `compositor.ts`.
- [ ] **Step 5:** Build `src/dev/boil.html`: five strokes, one per boil type, plus an image layer with posterize 6 and boil. It animates with `boilFrameAt(floor(t*24/1000), timing)` and has sliders for strength, hold and frames.
- [ ] **Step 6:** Verify in the preview: lines wobble on 3s by default and step rather than glide, `none` stays still, and strength 0 is still. Check `read_console_messages` for no GL errors. Screenshot.
- [ ] **Step 7:** Commit: `feat(render): boil shaders and compositor`.

### Task 7: Input — pen, palm rejection, gestures

**Files:**
- Create: `src/input/pointer.ts`, `src/input/gestures.ts`
- Test: `tests/input/pointer.test.ts`, `tests/input/gestures.test.ts`

**Interfaces:**
- Produces:
  - `pointer.ts`: `type Route = 'draw' | 'erase' | 'gesture' | 'ignore'`. `routePointer(e: { pointerType: string; button: number; buttons: number }, state: { penActiveUntil: number; now: number; eraserTool: boolean }): Route`. Pen: `buttons & 32` or `button === 5` → erase; side button (the rule taken from `docs/spike-results.md`, default `buttons & 2`) → erase; otherwise `eraserTool ? 'erase' : 'draw'`. Mouse: same as pen without the buttons. Touch: `'ignore'` while `now < penActiveUntil` (pen down, or hovered in the last 500 ms), else `'gesture'`. Also `class PenTracker` attaches to an element and emits `onStrokeStart/Move/End(points)` using `getCoalescedEvents()`, and draws a predicted tail from `getPredictedEvents()` in the live preview only. It calls `setPointerCapture`, and `touch-action: none` is set on the canvas.
  - `gestures.ts`: `class GestureTracker { down(id, x, y, t); move(id, x, y, t); up(id, t): GestureEvent | null; onTransform: (delta: { dx; dy; scale; cx; cy }) => void }`, with `GestureEvent = 'undo' | 'redo'`. A tap fires only if all fingers lift within 250 ms of the first down and none moved more than 10 px. Two fingers → undo, three → redo. One finger drags to pan; two pinch and pan.

- [ ] **Step 1: Write failing tests**
```ts
test('touch while pen is down is ignored (palm)', () => expect(routePointer({pointerType:'touch',button:0,buttons:1}, {penActiveUntil: 2000, now: 1500, eraserTool:false})).toBe('ignore'));
test('touch after pen lifted is a gesture', ...);
test('pen eraser end erases', () => expect(routePointer({pointerType:'pen',button:5,buttons:32}, st)).toBe('erase'));
test('pen side button erases', ...);
test('mouse draws', ...);
test('two-finger quick tap → undo', ...); test('three-finger tap → redo', ...);
test('two fingers that moved 20px is not a tap', ...);
test('slow tap (300ms) is not undo', ...);
test('pinch reports scale ≈ 2 when distance doubles', ...);
```
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit: `feat(input): pen routing, palm rejection, gestures`.

### Task 8: Editor screen — tools, palette, drawing loop

**Files:**
- Create: `src/ui/editor.ts`, `src/ui/tools.ts`, `src/ui/palette-panel.ts`, `src/ui/icons.ts`, `src/ui/style.css`; modify `src/main.ts`

**Interfaces:**
- Consumes: everything from Tasks 2–7.
- Produces: `openEditor(root: HTMLElement, project: Project, deps: { assets: AssetCache & { put(id, bmp) }, onChange(p: Project): void, onBack(): void }): { close(): void }`. `type ToolId = BrushId | 'eraser' | 'fill' | 'eyedropper' | 'shape' | 'select'`. Per-brush settings are kept in `localStorage['boilpaint.brushes.v1']`: `{ [brush]: { size; opacity; boil: BoilSetting } }`, with defaults from the spec table (strength 50; marker "soft" = boil 30; pixel "stepped" = boil 40; spray = sparkle 50).

Behavior:
- The layout matches `docs/reference/layout-reference.jpg`: a dotted background, a left tool rail, a right palette column, and a top bar with back, select/undo/redo in the center, and layers/import/export on the right.
- Tapping the active tool opens a popover with a size slider (1–200, plus a numeric field), opacity, five boil-type chips and a strength slider. The eraser popover has size only.
- **Drawing:** the live stroke draws on an overlay 2D canvas (no boil) while the pen is down. On lift, `appendItem` → `History.push` → `onChange` → `Compositor.setProject`.
- **fill:** reads the active layer's undisplaced raster (`RunRaster` canvases composited), runs `floodFill`, stores the mask as an asset, and appends a `FillItem` with the current brush's boil.
- **eyedropper:** `Compositor.readPixel` sets the current color.
- **shape:** drag defines `a`→`b`. A shape-kind chip (line/rect/ellipse) sits in its popover.
- **Palette panel:** `PALETTE` in two columns, then the last 8 colors, then custom swatches (long-press a swatch slot to save the current color), then an HSV picker opened from the top swatch, like the reference screenshot.
- Undo/redo buttons and two-/three-finger taps call `History`.
- **Boil timing:** a top-bar button opens a small sheet with **Speed** chips (on 1s / 2s / 3s / 4s → `timing.hold`) and a **Frames** stepper (2–8 → `timing.frames`), which updates `project.timing` live.
- The render loop uses `requestAnimationFrame`, computes `boilFrameAt(floor(now*24/1000), project.timing)`, and re-renders only when the boil frame, view or project changed.

- [ ] **Step 1:** Implement the modules. `main.ts` temporarily opens a fresh 1080×1920 project.
- [ ] **Step 2:** Verify in the preview with the mouse: draw with every brush, change size to 1 and to 200, switch boil types, erase, fill a closed shape, eyedropper a color, draw a rect, undo and redo. Check `read_console_messages` for no errors. Screenshot.
- [ ] **Step 3:** Commit: `feat(ui): editor with tools, palette and drawing`.

### Task 9: Layers and image layers

**Files:**
- Create: `src/ui/layers-panel.ts`; modify `src/ui/editor.ts`

**Interfaces:**
- Consumes: the Task 3 layer ops, `fitImageSize`.
- Produces: `openLayersPanel(anchor: HTMLElement, ctx: { project(): Project; commit(p: Project): void })`.

Behavior:
- A sheet listing layers top-first, each with a thumbnail, name (tap to rename), eye toggle, opacity slider and drag handle to reorder. It has buttons for add drawing layer, duplicate, merge down and delete. Delete asks for confirmation if the layer has content.
- Image layers also show a boil-type chip row, an **intensity** slider and a **posterize** slider (Off, 2–32).
- **Import image:** an `<input type=file accept=image/*>`. The image is decoded with `createImageBitmap`, downscaled to `fitImageSize(w, h, project.width, project.height)` and stored as a PNG asset. A new `ImageLayer` goes above the active layer, centered, with boil `{ type: 'boil', strength: 50 }`.
- Maximum 20 layers; the add buttons disable at 20.

- [ ] **Step 1: Write failing test** (`tests/model/project.test.ts`): `test('imported 4000x3000 into 1080x1920 project is 1080x810 and centered', …)`, using a helper `imageLayerFor(p, iw, ih, assetId): Omit<ImageLayer,'id'|'kind'>` exported from `project.ts`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement the helper and the panel. **Step 4:** Run → PASS.
- [ ] **Step 5:** Verify in the preview: import a photo, set posterize 6 and boil strength 80, hide/show it, reorder it above strokes, and merge two drawing layers. Screenshot.
- [ ] **Step 6:** Commit: `feat(ui): layers panel and image layers`.

### Task 10: Select tool

**Files:**
- Modify: `src/ui/editor.ts`; create `src/ui/selection.ts`

**Interfaces:**
- Consumes: `lassoSelect`, `transformItems`, `itemBounds`, `aroundPoint`.
- Produces: `class SelectionOverlay { constructor(overlay: HTMLCanvasElement, view: () => View); begin(layer: Layer): void; ... onCommit(m: Mat2D, ids: string[]): void }`

Behavior (spec "Select tool"):
- On a drawing layer, the pen draws a lasso. On lift, `lassoSelect` runs and a dashed box with corner handles (scale) and a top knob (rotate) appears around the selected items. Dragging inside moves them. The transform previews live and commits as one `transformItems` + `History.push` when you tap outside or switch tools.
- A small action bar offers Delete, Duplicate and Recolor (to the current color).
- On an image layer, the select tool shows the same box around the whole image and edits `layer.transform`.

- [ ] **Step 1:** Implement.
- [ ] **Step 2:** Verify in the preview: lasso two strokes, move/scale/rotate them, undo returns them in one step, a tap on empty space clears the selection, and the image layer rotates. Screenshot.
- [ ] **Step 3:** Commit: `feat(ui): lasso select with move, scale, rotate`.

### Task 11: Storage, projects screen, new canvas, backups

**Files:**
- Create: `src/storage/db.ts`, `src/storage/file.ts`, `src/ui/projects.ts`; modify `src/main.ts`, `src/ui/editor.ts`
- Test: `tests/storage/file.test.ts`, `tests/storage/autosave.test.ts`

**Interfaces:**
- Produces:
  - `db.ts`: `listProjects(): Promise<{ id; name; updatedAt; thumb?: Blob }[]>`, `loadProject(id): Promise<Project | null>`, `saveProject(p: Project, thumb?: Blob): Promise<void>`, `deleteProject(id)`, `putAsset(projectId, assetId, blob)`, `getAssets(projectId): Promise<Map<string, Blob>>`, `requestPersistence(): Promise<boolean>`, and `class Autosaver { constructor(save: (p: Project) => Promise<void>, delayMs = 800); schedule(p: Project): void; flush(): Promise<void> }`. The editor calls `flush()` on `visibilitychange` → hidden and on `pagehide`.
  - `file.ts`: `saveBoilFile(p: Project, assets: Map<string, Blob>): Promise<Blob>` (a zip of `project.json` + `assets/<id>.png`, plus `"format": "boilpaint", "version": 1`), `openBoilFile(blob: Blob): Promise<{ project: Project; assets: Map<string, Blob> }>` (assigns a new project id and rejects other formats with `Error('Not a Boilpaint file')`).
- Projects screen: a grid like the reference (thumbnail, name, ⋯ menu: rename, duplicate, delete with confirm, save as file), a **+ New** tile, and an **Open file** button. The New Canvas dialog has the five presets (icons as in `docs/reference/wigglypaint-new-canvas.jpg`), a Custom W×H field (clamped), a background color, and shows the resolution.

- [ ] **Step 1: Write failing tests**
```ts
test('saveBoilFile → openBoilFile round-trips project and assets with a new id', ...);
test('openBoilFile rejects a random zip', async () => await expect(openBoilFile(randomZip)).rejects.toThrow('Not a Boilpaint file'));
test('Autosaver debounces to one save', ...);          // fake timers
test('Autosaver.flush saves the pending project immediately', ...);
```
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement (`fake-indexeddb` as a dev dependency if db tests need it). **Step 4:** Run → PASS.
- [ ] **Step 5:** Verify in the preview: create a 9:16 project, draw, go back (thumbnail shows), reload the page (project still there), save as file, open file (copy appears), and make a custom 1081×1921 canvas.
- [ ] **Step 6:** Commit: `feat: projects, storage, autosave, .boil files`.

### Task 12: Export — looping MP4 and PNG

**Files:**
- Create: `src/export/mp4.ts`, `src/ui/export-dialog.ts`
- Test: `tests/export/plan.test.ts`

**Interfaces:**
- Consumes: `Compositor`, `roundExportLength`, `boilFrameAt`, `evenSize`.
- Produces: `planExport(p: Project, seconds: number): { frames: number; seconds: number; width: number; height: number; bitrate: number }` (pure; bitrate = `clamp(width*height*24*0.12, 2e6, 12e6)`), `exportMp4(p, assets, seconds, onProgress: (f: number) => void, signal: AbortSignal): Promise<Blob>`, `exportPng(p, assets, boilFrame = 0): Promise<Blob>`, `saveOrShare(blob: Blob, filename: string): Promise<void>` (`navigator.canShare({ files })` → share, else an `<a download>`).

The MP4 path: an `OffscreenCanvas(evenW, evenH)` filled with the background, with the compositor drawn at 1:1 into the top-left. Mediabunny: `new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() })`, `new CanvasSource(canvas, { codec: 'avc', bitrate })`. For each frame `f`, `render(boilFrameAt(f, timing))` and then `await source.add(f/24, 1/24)`. Report progress and check `signal.aborted` each frame (on abort, call `output.cancel()` and reject with an `AbortError`). If `canEncodeVideo('avc')` is false, show "This browser can't make MP4s" instead.

Export dialog: a length field in seconds (default 6), showing "Will export 6.000 s (16 loops)" from `planExport`. It has MP4 and PNG buttons, a progress bar with Cancel, and then the share/save sheet. The file name is `<project name>.mp4`.

- [ ] **Step 1: Write failing tests**
```ts
test('planExport rounds 10 s to 10.125 s for default timing', ...);
test('planExport pads 1081x1921 to 1082x1922', ...);
test('bitrate is clamped', ...);
```
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Verify in the preview: export a 3 s MP4 of a 1081×1921 project with all five boil types. Check that the download has the expected length (`frames/24`), that it plays, and that looping in a `<video loop>` shows no jump at the seam. Cancel mid-export leaves no file and no console error.
- [ ] **Step 6:** Commit: `feat: looping MP4 and PNG export`.

### Task 13: Offline PWA, deploy, tablet check

**Files:**
- Modify: `vite.config.ts`; create `public/icons/icon-192.png`, `public/icons/icon-512.png`, `docs/tablet-checklist.md`

- [ ] **Step 1:** Configure `vite-plugin-pwa`: `registerType: 'autoUpdate'`, precache all build output, manifest `name: 'Boilpaint'`, `display: 'standalone'`, `orientation: 'any'`, `theme_color` and the icons. Call `requestPersistence()` on first launch.
- [ ] **Step 2:** Run `npm run build && npx vite preview`. In the preview pane, load once, then use the DevTools-equivalent check: `navigator.serviceWorker.controller` is non-null after a reload. Stop the server and reload; the app still loads.
- [ ] **Step 3:** Run `npm test` → all pass. Push to `main` and `gh run watch` → deploy succeeds.
- [ ] **Step 4:** Write `docs/tablet-checklist.md` for Jed: add to home screen, airplane-mode launch, palm while drawing, side-button erase, two-/three-finger undo/redo, pinch zoom, 1 px brush, a 30 s MP4 exported and sent through a messaging app, loop seam, and a reload after an update.
- [ ] **Step 5:** Commit: `feat: offline PWA and tablet checklist`.
