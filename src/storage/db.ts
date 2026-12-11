import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Project } from '../model/types';

export interface ProjectMeta { id: string; name: string; updatedAt: number; thumb?: Blob }

interface Schema extends DBSchema {
  projects: { key: string; value: Project };
  meta: { key: string; value: ProjectMeta };
  assets: { key: string; value: Blob };
}

let dbp: Promise<IDBPDatabase<Schema>> | null = null;
let handle: IDBPDatabase<Schema> | null = null;

/** Opens (once) and caches the connection so writes can start their transaction synchronously. */
export function openDb(): Promise<IDBPDatabase<Schema>> {
  dbp ??= openDB<Schema>('boilpaint', 1, {
    upgrade(db) {
      db.createObjectStore('projects');
      db.createObjectStore('meta');
      db.createObjectStore('assets');
    },
    blocking() { handle?.close(); handle = null; dbp = null; }, // let a newer version upgrade instead of hanging
    terminated() { handle = null; dbp = null; },
  }).then((db) => {
    handle = db;
    db.addEventListener('close', () => { handle = null; dbp = null; });
    return db;
  }, (e) => { dbp = null; throw e; });
  return dbp;
}

/** Test hook: forget the cached connection. */
export function resetDb(): void { handle = null; dbp = null; }

const assetRange = (projectId: string) => IDBKeyRange.bound(`${projectId}/`, `${projectId}/￿`);

export async function listProjects(): Promise<ProjectMeta[]> {
  const db = await openDb();
  return (await db.getAll('meta')).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function loadProject(id: string): Promise<Project | null> {
  const db = await openDb();
  return (await db.get('projects', id)) ?? null;
}

/**
 * Stores the project and its meta row in one transaction. With the connection already open (see openDb) the
 * transaction starts before the first await, so calling this from pagehide/visibilitychange is safe.
 * Without a new thumb the previous one is kept.
 */
export async function saveProject(p: Project, thumb?: Blob): Promise<void> {
  const db = handle ?? (await openDb());
  const tx = db.transaction(['projects', 'meta'], 'readwrite');
  const projects = tx.objectStore('projects'), meta = tx.objectStore('meta');
  projects.put(p, p.id);
  const prev = thumb ? undefined : await meta.get(p.id);
  const row: ProjectMeta = { id: p.id, name: p.name, updatedAt: p.updatedAt };
  const t = thumb ?? prev?.thumb;
  if (t) row.thumb = t;
  meta.put(row, p.id);
  await tx.done;
}

export async function deleteProject(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['projects', 'meta', 'assets'], 'readwrite');
  tx.objectStore('projects').delete(id);
  tx.objectStore('meta').delete(id);
  tx.objectStore('assets').delete(assetRange(id));
  await tx.done;
}

export async function putAsset(projectId: string, assetId: string, blob: Blob): Promise<void> {
  const db = handle ?? (await openDb());
  await db.put('assets', blob, `${projectId}/${assetId}`);
}

/** Deletes this project's assets that are not in `keep` (frames of undone or replaced imports). Returns how many. */
export async function deleteAssetsExcept(projectId: string, keep: Set<string>): Promise<number> {
  const db = await openDb();
  const tx = db.transaction('assets', 'readwrite');
  const keys = await tx.store.getAllKeys(assetRange(projectId));
  let n = 0;
  for (const k of keys) {
    if (keep.has(String(k).slice(projectId.length + 1))) continue;
    void tx.store.delete(k);
    n++;
  }
  await tx.done;
  return n;
}

export async function getAssets(projectId: string): Promise<Map<string, Blob>> {
  const db = await openDb();
  const range = assetRange(projectId);
  const [keys, vals] = await Promise.all([db.getAllKeys('assets', range), db.getAll('assets', range)]);
  return new Map(keys.map((k, i) => [String(k).slice(projectId.length + 1), vals[i]]));
}

/**
 * Ask the browser not to evict our data. Asked on every launch until it is granted: Chrome decides from
 * engagement (installed, used often), so a "no" on the first launch often turns into a "yes" later.
 */
export async function requestPersistence(): Promise<boolean> {
  try {
    const storage = navigator.storage;
    if (!storage) return false;
    if (await storage.persisted?.()) return true;
    return (await storage.persist?.()) ?? false;
  } catch {
    return false;
  }
}

const RETRY_MS = 5000;

/** Debounced saver. flush() starts the pending write synchronously (no await first). A failed write keeps the project and retries. */
export class Autosaver {
  private pending: Project | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inflight: Promise<void> = Promise.resolve();
  private disposed = false;

  constructor(
    private save: (p: Project) => Promise<void>,
    private delayMs = 800,
    private onError?: (e: unknown) => void,
    private onOk?: () => void,
  ) {}

  /** Stops for good: clears the timer, drops the pending project, and makes schedule/flush no-ops. */
  dispose(): void {
    this.disposed = true;
    this.pending = null;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
  }

  schedule(p: Project): void {
    if (this.disposed) return;
    this.pending = p;
    this.arm(this.delayMs);
  }

  private arm(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.flush(); }, ms);
  }

  flush(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const p = this.disposed ? null : this.pending;
    if (p) {
      this.pending = null;
      const run = this.save(p).then(() => this.onOk?.(), (e) => {
        console.error('autosave failed', e);
        if (this.disposed) return;
        this.pending ??= p; // keep the newest project for the retry
        this.arm(RETRY_MS);
        this.onError?.(e);
      });
      this.inflight = Promise.all([this.inflight, run]).then(() => {});
    }
    return this.inflight;
  }
}
