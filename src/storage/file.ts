import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { newId } from '../model/project';
import type { Project } from '../model/types';

const NOT_BOIL = 'Not a Boilpaint file';

/** A .boil file is a zip: project.json ({format, version, project}) plus assets/<id>.png. */
export async function saveBoilFile(p: Project, assets: Map<string, Blob>): Promise<Blob> {
  const files: Zippable = {
    'project.json': [strToU8(JSON.stringify({ format: 'boilpaint', version: 1, project: p })), { level: 6 }],
  };
  // PNGs are already compressed: store them (level 0).
  for (const [id, blob] of assets) files[`assets/${id}.png`] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
  return new Blob([zipSync(files) as BlobPart], { type: 'application/zip' });
}

const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

function validProject(x: unknown): x is Project {
  const p = x as Partial<Project> | null;
  return !!p && typeof p === 'object' && isNum(p.width) && isNum(p.height) && Array.isArray(p.layers) && p.layers.length > 0
    && typeof p.name === 'string' && typeof p.background === 'string' && !!p.timing && typeof p.activeLayerId === 'string';
}

export async function openBoilFile(blob: Blob): Promise<{ project: Project; assets: Map<string, Blob> }> {
  let entries: Record<string, Uint8Array>;
  let doc: { format?: unknown; version?: unknown; project?: unknown };
  try {
    entries = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    doc = JSON.parse(strFromU8(entries['project.json']));
  } catch {
    throw new Error(NOT_BOIL);
  }
  if (!doc || doc.format !== 'boilpaint' || doc.version !== 1 || !validProject(doc.project)) throw new Error(NOT_BOIL);
  const assets = new Map<string, Blob>();
  for (const [name, bytes] of Object.entries(entries)) {
    const m = /^assets\/(.+)\.png$/.exec(name);
    if (m) assets.set(m[1], new Blob([bytes as BlobPart], { type: 'image/png' }));
  }
  return { project: { ...doc.project, id: newId() }, assets };
}
