import './ui/style.css';
import { createProject } from './model/project';
import type { Project } from './model/types';
import { openEditor, type EditorAssets } from './ui/editor';

const app = document.querySelector<HTMLDivElement>('#app')!;

// In-memory assets for now; Task 11 persists them.
const bitmaps = new Map<string, ImageBitmap>();
const blobs = new Map<string, Blob>();
const assets: EditorAssets = {
  get: (id) => bitmaps.get(id),
  put: (id, bmp) => { bitmaps.set(id, bmp); },
  putBlob: (id, blob) => { blobs.set(id, blob); },
};

let project: Project = createProject({ name: 'Untitled', width: 1080, height: 1920, background: '#ffffff' });

openEditor(app, project, {
  assets,
  onChange: (p) => { project = p; },
  onBack: () => { /* Task 11: back to the projects screen */ },
});

if (import.meta.env.DEV) {
  (window as unknown as { __bp: unknown }).__bp = { get project() { return project; }, bitmaps, blobs };
}
