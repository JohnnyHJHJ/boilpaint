export type BoilType = 'boil' | 'wiggle' | 'scratch' | 'shake' | 'chalk' | 'echo' | 'shimmer' | 'sparkle' | 'glow' | 'none';
export interface BoilSetting { type: BoilType; strength: number } // 0..300 (MAX_STRENGTH)
export type BrushId = 'pencil' | 'pen' | 'marker' | 'crayon' | 'spray' | 'pixel';
export type Mat2D = [number, number, number, number, number, number]; // a b c d e f (canvas setTransform order)
export interface Timing { hold: 1 | 2 | 3 | 4; frames: number } // frames 2..8
interface ItemBase { id: string; transform: Mat2D }
export interface StrokeItem extends ItemBase { kind: 'stroke'; brush: BrushId; color: string; size: number; opacity: number; points: number[]; boil: BoilSetting; seed: number }
export interface ShapeItem extends ItemBase { kind: 'shape'; shape: 'line' | 'rect' | 'ellipse'; brush: BrushId; color: string; size: number; opacity: number; a: [number, number]; b: [number, number]; boil: BoilSetting; seed: number }
export interface FillItem extends ItemBase { kind: 'fill'; color: string; opacity: number; mask: string /* asset id, 8-bit alpha PNG */; x: number; y: number; w: number; h: number; boil: BoilSetting }
export interface EraseItem extends ItemBase { kind: 'erase'; size: number; points: number[] }
export type Item = StrokeItem | ShapeItem | FillItem | EraseItem;
export type DrawItem = Exclude<Item, EraseItem>;
export interface DrawingLayer { kind: 'drawing'; id: string; name: string; visible: boolean; opacity: number; items: Item[] }
export interface ImageLayer { kind: 'image'; id: string; name: string; visible: boolean; opacity: number; asset: string; w: number; h: number; transform: Mat2D; boil: BoilSetting; posterize: number /* 0 = off, else 2..32 */ }
export type Layer = DrawingLayer | ImageLayer;
export interface Project { id: string; name: string; width: number; height: number; background: string; timing: Timing; layers: Layer[]; activeLayerId: string; createdAt: number; updatedAt: number }
export const IDENTITY: Mat2D = [1, 0, 0, 1, 0, 0];
export const VIDEO_FPS = 24;
