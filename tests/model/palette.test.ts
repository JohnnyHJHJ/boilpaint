import { expect, test } from 'vitest';
import { PALETTE } from '../../src/model/palette';

test('palette has 64 unique hex colors', () => {
  expect(PALETTE).toHaveLength(64);
  expect(new Set(PALETTE).size).toBe(64);
  PALETTE.forEach(c => expect(c).toMatch(/^#[0-9a-f]{6}$/));
});
