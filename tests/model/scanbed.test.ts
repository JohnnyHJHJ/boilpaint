import { expect, test } from 'vitest';
import { dustMarks, tapePieces } from '../../src/model/scan';

test('dust and a hair sit on the glass, the same every time for one drawing', () => {
  const a = dustMarks(42, 1080, 1350), b = dustMarks(42, 1080, 1350);
  expect(a).toEqual(b);
  expect(a.specks.length).toBeGreaterThan(10);
  expect(a.hairs.length).toBeGreaterThanOrEqual(1);
  for (const s of a.specks) { expect(s.x).toBeGreaterThanOrEqual(0); expect(s.x).toBeLessThanOrEqual(1080); expect(s.y).toBeLessThanOrEqual(1350); }
  expect(dustMarks(43, 1080, 1350)).not.toEqual(a);
});

test('tape holds two or more corners of the sheet', () => {
  const t = tapePieces(7, 1000, 800);
  expect(t.length).toBeGreaterThanOrEqual(2);
  for (const piece of t) expect(piece.pts.length).toBeGreaterThanOrEqual(8);
});
