import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { newId } from '../model/project';
import { referencedAssets } from '../model/assets';
import { ANIM_FPS, MAX_ANIM_FRAMES, sanitizeAnim } from '../model/anim';
import { DEFAULT_TIMING } from '../model/timing';
import type { AnimFps, Layer, PaperType, Project, StickerLayer } from '../model/types';
import { PAPER_TYPES } from '../render/paper';

const NOT_BOIL = 'Not a Boilpaint file';

/** A .boil file is a zip: project.json ({format, version, project}) plus assets/<id>.png. */
export async function saveBoilFile(p: Project, assets: Map<string, Blob>): Promise<Blob> {
  const files: Zippable = {
    'project.json': [strToU8(JSON.stringify({ format: 'boilpaint', version: 1, project: p })), { level: 6 }],
  };
  // Pictures are already compressed: store them (level 0). Only assets the drawing still uses are written.
  // Every asset is named .png, though video frames are JPEG bytes: createImageBitmap sniffs the real type.
  const used = referencedAssets(p);
  for (const [id, blob] of assets) if (used.has(id)) files[`assets/${id}.png`] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
  return new Blob([zipSync(files) as BlobPart], { type: 'application/zip' });
}

const MAX_ENTRIES = 2000;
const MAX_JSON = 50 * 1024 * 1024;
const MAX_ASSET = 64 * 1024 * 1024;
const MAX_TOTAL = 512 * 1024 * 1024;
const ASSET_RE = /^assets\/[^/]{1,128}\.png$/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isSize = (v: unknown) => Number.isInteger(v) && (v as number) >= 16 && (v as number) <= 4096;

function validLayer(l: unknown): boolean {
  if (!isObj(l) || typeof l.id !== 'string') return false;
  if (l.kind === 'drawing') return Array.isArray(l.items) && (l.frames === undefined || (Array.isArray(l.frames) && l.frames.every(Array.isArray)));
  if (l.kind === 'image') return typeof l.asset === 'string' && isNum(l.w) && isNum(l.h);
  if (l.kind === 'video') {
    return typeof l.asset === 'string' && isNum(l.w) && isNum(l.h) && Array.isArray(l.frames) && l.frames.length >= 1
      && l.frames.length <= MAX_ANIM_FRAMES && l.frames.every((f) => typeof f === 'string');
  }
  if (l.kind === 'sticker') {
    return typeof l.stickerId === 'string' && isNum(l.w) && isNum(l.h) && isNum(l.rev) && ANIM_FPS.includes(l.fps as AnimFps) && Number.isInteger(l.count)
      && (l.count as number) >= 1 && (l.count as number) <= MAX_ANIM_FRAMES && Array.isArray(l.transform) && l.transform.length === 6
      && l.transform.every(isNum) && Array.isArray(l.layers) && l.layers.length <= 20
      && l.layers.every((x) => isObj(x) && (x.kind === 'drawing' || x.kind === 'image') && validLayer(x));
  }
  return false;
}

/** Optional per-layer settings that don't make a layer unreadable: kept when valid, dropped when not. */
function sanitizeLayerExtras(l: Layer): Layer {
  if (l.kind === 'drawing') {
    const { boilSpeed, ...rest } = l;
    return ['half', 'quarter', 'still'].includes(boilSpeed as string) ? l : rest;
  }
  if (l.kind !== 'sticker') return l;
  const { start, path, ...rest } = l as StickerLayer & { start?: unknown; path?: unknown };
  const out: StickerLayer = rest;
  if (Number.isInteger(start) && (start as number) > 0 && (start as number) < MAX_ANIM_FRAMES) out.start = start as number;
  const q = isObj(path) ? path : null;
  if (q && Array.isArray(q.pts) && q.pts.length >= 4 && q.pts.length % 2 === 0 && q.pts.length <= 4000 && q.pts.every(isNum)
    && Number.isInteger(q.frames) && (q.frames as number) >= 2 && (q.frames as number) <= MAX_ANIM_FRAMES) {
    out.path = { pts: q.pts as number[], frames: q.frames as number };
  }
  return out;
}

/** Checks the shape of an untrusted project and fills safe defaults for timing / activeLayerId. */
export function sanitizeProject(x: unknown): Project | null {
  if (!isObj(x) || !isSize(x.width) || !isSize(x.height) || typeof x.name !== 'string' || typeof x.background !== 'string') return null;
  if (!Array.isArray(x.layers) || x.layers.length < 1 || x.layers.length > 20 || !x.layers.every(validLayer)) return null;
  const layers = x.layers as Project['layers'];
  const t = isObj(x.timing) ? x.timing : {};
  const hold = [1, 2, 3, 4].includes(t.hold as number) ? (t.hold as 1 | 2 | 3 | 4) : DEFAULT_TIMING.hold;
  const frames = isNum(t.frames) && Number.isInteger(t.frames) && t.frames >= 2 && t.frames <= 8 ? t.frames : DEFAULT_TIMING.frames;
  const activeLayerId = layers.some((l) => l.id === x.activeLayerId) ? (x.activeLayerId as string) : layers[0].id;
  const now = Date.now();
  const pp = isObj(x.paper) ? x.paper : null;
  const paper = pp && PAPER_TYPES.includes(pp.type as PaperType)
    ? { type: pp.type as PaperType, strength: isNum(pp.strength) ? Math.max(0, Math.min(100, Math.round(pp.strength))) : 60, moves: pp.moves === true }
    : undefined;
  const sc = isObj(x.scan) ? x.scan : null;
  const scan = sc && isNum(sc.strength)
    ? { strength: Math.max(0, Math.min(100, Math.round(sc.strength))), edge: sc.edge === true, ...(sc.dust === true ? { dust: true } : {}), ...(sc.tape === true ? { tape: true } : {}) }
    : undefined;
  return sanitizeAnim({
    ...(x as unknown as Project), layers: layers.map(sanitizeLayerExtras), timing: { hold, frames }, activeLayerId, paper, scan,
    createdAt: isNum(x.createdAt) ? x.createdAt : now, updatedAt: isNum(x.updatedAt) ? x.updatedAt : now,
  });
}

export async function openBoilFile(blob: Blob): Promise<{ project: Project; assets: Map<string, Blob> }> {
  let entries: Record<string, Uint8Array>;
  let doc: { format?: unknown; version?: unknown; project?: unknown };
  try {
    let count = 0, declared = 0;
    entries = unzipSync(new Uint8Array(await blob.arrayBuffer()), {
      filter(f) {
        if (++count > MAX_ENTRIES) throw new Error('too many entries');
        const ok = f.name === 'project.json' ? f.originalSize <= MAX_JSON : ASSET_RE.test(f.name) && f.originalSize <= MAX_ASSET;
        if (!ok) return false; // unexpected paths are skipped, oversized declared entries too
        declared += f.originalSize;
        if (declared > MAX_TOTAL) throw new Error('too large');
        return true;
      },
    });
    const json = entries['project.json'];
    if (!json || json.length > MAX_JSON) throw new Error('no project');
    doc = JSON.parse(strFromU8(json));
  } catch {
    throw new Error(NOT_BOIL);
  }
  if (!doc || doc.format !== 'boilpaint' || doc.version !== 1) throw new Error(NOT_BOIL);
  const project = sanitizeProject(doc.project);
  if (!project) throw new Error(NOT_BOIL);
  const assets = new Map<string, Blob>();
  let total = 0;
  for (const [name, bytes] of Object.entries(entries)) {
    if (name === 'project.json') continue;
    total += bytes.length;
    if (bytes.length > MAX_ASSET || total > MAX_TOTAL) throw new Error(NOT_BOIL);
    assets.set(name.slice(7, -4), new Blob([bytes as BlobPart], { type: 'image/png' }));
  }
  return { project: { ...project, id: newId() }, assets };
}
