export type BoilType = 'boil' | 'wiggle' | 'scratch' | 'shake' | 'chalk' | 'echo' | 'shimmer' | 'sparkle' | 'glow' | 'none';
export interface BoilSetting { type: BoilType; strength: number } // 0..300 (MAX_STRENGTH)
export type BrushId = 'pencil' | 'pen' | 'marker' | 'crayon' | 'spray' | 'pixel'
  | 'halftone' | 'tape' | 'fold' | 'riso' | 'linocut' | 'photocopy' | 'gouache' | 'watercolor' | 'charcoal' | 'glitter' | 'stitch' | 'staple' | 'coffee'
  | 'torn' | 'torn2' | 'masking' | 'bloom';
export type Mat2D = [number, number, number, number, number, number]; // a b c d e f (canvas setTransform order)
export interface Timing { hold: 1 | 2 | 3 | 4; frames: number } // frames 2..8
interface ItemBase { id: string; transform: Mat2D }
/**
 * A brush stroke. `w` and `a` (pen pressure, already put through the user's curve) hold one factor (0..1) per point
 * for the size and the opacity; absent = full size / full opacity all along.
 */
/** How a torn two-tone piece's middle blends with what is under it. */
export type InsideBlend = 'normal' | 'multiply' | 'screen' | 'add' | 'overlay';
/** A torn two-tone piece's middle: the second color, or a paper texture tinted with it. */
export interface Inside { fill: 'color' | PaperType; opacity: number; blend: InsideBlend }
/**
 * `merge`: drawn with Merge on (it joins overlapping Merge-on strokes of the same brush, color and boil).
 * `color2` / `inside`: the second color and middle of a torn two-tone stroke.
 */
export interface StrokeItem extends ItemBase { kind: 'stroke'; brush: BrushId; color: string; size: number; opacity: number; points: number[]; boil: BoilSetting; seed: number; w?: number[]; a?: number[]; merge?: true; color2?: string; inside?: Inside; closed?: true /* a lasso piece: the loop's inside is paper too */ }
export interface ShapeItem extends ItemBase { kind: 'shape'; shape: 'line' | 'rect' | 'ellipse'; brush: BrushId; color: string; size: number; opacity: number; a: [number, number]; b: [number, number]; boil: BoilSetting; seed: number; color2?: string; inside?: Inside }
/**
 * Lasso looks beyond a flat fill: 'raise' lifts what is inside off the page (light from the top left, a shadow
 * outside), 'press' pushes it into the page, 'torn' / 'cut' are pieces of colored paper laid on top, 'crumple' creases
 * what is inside, 'stamp' prints the color patchily and 'scribble' hatches it.
 */
export type FillEffect = 'raise' | 'press' | 'torn' | 'cut' | 'crumple' | 'stamp' | 'scribble' | 'collage';
/** A solid fill, or (with `effect`) a raised, pressed-in or torn-paper area; `depth`: how far it lifts, canvas px. */
export interface FillItem extends ItemBase { kind: 'fill'; color: string; opacity: number; mask: string /* asset id, 8-bit alpha PNG */; x: number; y: number; w: number; h: number; boil: BoilSetting; effect?: FillEffect; depth?: number }
/** `tape`: a peeled masking tape strip: it cuts along the tape's own outline (that tape's seed) instead of a round line. */
export interface EraseItem extends ItemBase { kind: 'erase'; size: number; points: number[]; tape?: number }
export type Item = StrokeItem | ShapeItem | FillItem | EraseItem;
export type DrawItem = Exclude<Item, EraseItem>;
/**
 * A drawing layer. A layer that is animated keeps one item list per animation frame in `frames` (its `items` is then
 * empty in storage; the editor works on a view where `items` is the current frame, see model/anim.ts).
 */
/** How fast a layer boils next to the rest: half (each shape held twice as long), quarter, or still (it never moves). */
export type BoilSpeed = 'half' | 'quarter' | 'still';
/** `shift`: render-only (never saved): a sticker piece on a path, drawn moved by this many canvas px. */
export interface DrawingLayer { kind: 'drawing'; id: string; name: string; visible: boolean; opacity: number; items: Item[]; frames?: Item[][]; boilSpeed?: BoilSpeed; shift?: [number, number] }
export interface ImageLayer { kind: 'image'; id: string; name: string; visible: boolean; opacity: number; asset: string; w: number; h: number; transform: Mat2D; boil: BoilSetting; posterize: number /* 0 = off, else 2..32 */ }
/**
 * An imported video: one picture asset per animation frame (`frames` always has the animation's frame count; short
 * clips repeat their last frame). `asset` is frames[0] in storage and the current frame's id in an atFrame view, so
 * the renderer can treat it like an image layer.
 */
export interface VideoLayer { kind: 'video'; id: string; name: string; visible: boolean; opacity: number; asset: string; frames: string[]; w: number; h: number; transform: Mat2D; boil: BoilSetting; posterize: number }
/** Layers that show a picture asset (images, and video in a frame view). */
export type PictureLayer = ImageLayer | VideoLayer;
/** What a sticker is made of: its source's visible drawing and picture layers (in order), frames kept. */
export type StickerPart = DrawingLayer | ImageLayer;
/**
 * A placed sticker: a copy of a library sticker's layers, moved by `transform` (sticker px -> canvas px). It shows on
 * every frame and loops its own `count` frames at its own `fps`. `rev` is the library version it was copied from.
 */
/** A line a placed sticker travels along (canvas px, x,y pairs), one step per drawing over `frames` drawings. */
export interface StickerPath { pts: number[]; frames: number }
/** start: the drawing it appears on (hidden before; its own animation starts there). path: it moves along a line from where it was placed. */
export interface StickerLayer { kind: 'sticker'; id: string; name: string; visible: boolean; opacity: number; stickerId: string; rev: number; w: number; h: number; fps: AnimFps; count: number; layers: StickerPart[]; transform: Mat2D; start?: number; path?: StickerPath }
export type Layer = DrawingLayer | ImageLayer | VideoLayer | StickerLayer;
/** Drawings per second; each divides 24 so every drawing holds a whole number of video frames. */
export type AnimFps = 2 | 3 | 4 | 6 | 8 | 12 | 24;
/** Frame-by-frame animation settings. Absent = a single still drawing. */
/** A color mark on a frame, just for sorting your own animation. */
export type FrameTag = 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple';
/** tags: one per frame (null = none); absent on drawings that never tagged a frame. */
/** pingpong: play to the last drawing, then back to the first, instead of starting over. */
export interface Anim { count: number; fps: AnimFps; onion: boolean; tags?: (FrameTag | null)[]; pingpong?: boolean }
export type PaperType = 'sketch' | 'watercolor' | 'canvas' | 'kraft' | 'newsprint' | 'rice';
/** A paper texture over the whole drawing. strength 0..100; `moves`: it shifts each boil frame, like re-shot paper. */
export interface Paper { type: PaperType; strength: number; moves: boolean }
/** Print & scan: each animation frame looks printed, drawn on and rescanned. strength 0..100; `edge`: show the sheet's edge. */
export interface Scan { strength: number; edge: boolean; dust?: boolean; tape?: boolean }
export interface Project { id: string; name: string; width: number; height: number; background: string; timing: Timing; layers: Layer[]; activeLayerId: string; createdAt: number; updatedAt: number; anim?: Anim; paper?: Paper; scan?: Scan }
export const IDENTITY: Mat2D = [1, 0, 0, 1, 0, 0];
export const VIDEO_FPS = 24;
export const isPicture = (l: Layer): l is PictureLayer => l.kind === 'image' || l.kind === 'video';
/** Layers moved as one whole (a box with w, h and a transform): pictures, videos and stickers. */
export const isPlaced = (l: Layer): l is PictureLayer | StickerLayer => isPicture(l) || l.kind === 'sticker';
