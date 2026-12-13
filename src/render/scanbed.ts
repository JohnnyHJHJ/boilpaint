import { dustMarks, tapePieces } from '../model/scan';

/** Longest side of the scanner-bed pictures; they are stretched over the canvas. */
const BED_MAX = 2048;

/** Dust and hairs on the glass, drawn dark on see-through, at up to BED_MAX px. */
export function dustCanvas(seed: number, w: number, h: number): OffscreenCanvas {
  const s = Math.min(1, BED_MAX / Math.max(w, h));
  const c = new OffscreenCanvas(Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s)));
  const g = c.getContext('2d')!;
  g.scale(s, s);
  const m = dustMarks(seed, w, h);
  for (const d of m.specks) {
    g.fillStyle = `rgba(30, 28, 26, ${d.a})`;
    g.beginPath();
    g.ellipse(d.x, d.y, d.r, d.r * 0.8, d.x, 0, Math.PI * 2);
    g.fill();
  }
  g.strokeStyle = 'rgba(25, 22, 20, 0.7)';
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.lineWidth = Math.max(1, Math.max(w, h) / 1080) * 1.1;
  for (const hair of m.hairs) {
    g.beginPath();
    g.moveTo(hair[0], hair[1]);
    for (let i = 2; i < hair.length; i += 2) g.lineTo(hair[i], hair[i + 1]);
    g.stroke();
  }
  return c;
}

/** Tape across the sheet's corners: pale, a little see-through, with a faint edge. */
export function tapeCanvas(seed: number, w: number, h: number): OffscreenCanvas {
  const s = Math.min(1, BED_MAX / Math.max(w, h));
  const c = new OffscreenCanvas(Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s)));
  const g = c.getContext('2d')!;
  g.scale(s, s);
  for (const piece of tapePieces(seed, w, h)) {
    const q = piece.pts;
    g.beginPath();
    g.moveTo(q[0], q[1]);
    for (let i = 2; i < q.length; i += 2) g.lineTo(q[i], q[i + 1]);
    g.closePath();
    g.fillStyle = 'rgba(236, 226, 196, 0.62)';
    g.fill();
    g.strokeStyle = 'rgba(160, 145, 110, 0.35)';
    g.lineWidth = 1;
    g.stroke();
  }
  return c;
}
