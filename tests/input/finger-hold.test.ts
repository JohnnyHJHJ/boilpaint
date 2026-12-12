import { describe, expect, test } from 'vitest';
import { FingerHold, FINGER_HOLD_MS, FINGER_HOLD_SLOP_PX } from '../../src/input/finger-hold';

describe('FingerHold', () => {
  test('one finger arms; the hold is due after the hold time, once', () => {
    const h = new FingerHold();
    expect(h.down(1, 100, 100, 0, 1)).toBe(true);
    expect(h.due(FINGER_HOLD_MS - 1)).toBe(false);
    expect(h.due(FINGER_HOLD_MS)).toBe(true);
    expect(h.picking).toBe(true);
    expect(h.due(FINGER_HOLD_MS + 50)).toBe(false);
  });
  test('a second finger disarms (pinch or two-finger tap)', () => {
    const h = new FingerHold();
    h.down(1, 100, 100, 0, 1);
    expect(h.down(2, 200, 100, 100, 2)).toBe(false);
    expect(h.due(1000)).toBe(false);
  });
  test('moving past the slop before the hold is a pan', () => {
    const h = new FingerHold();
    h.down(1, 100, 100, 0, 1);
    expect(h.move(1, 100 + FINGER_HOLD_SLOP_PX + 1, 100)).toBe('none');
    expect(h.due(1000)).toBe(false);
  });
  test('wobbling inside the slop keeps it armed', () => {
    const h = new FingerHold();
    h.down(1, 100, 100, 0, 1);
    h.move(1, 104, 103);
    expect(h.due(FINGER_HOLD_MS)).toBe(true);
  });
  test('while picking, moves of that finger aim the pick', () => {
    const h = new FingerHold();
    h.down(1, 100, 100, 0, 1);
    h.due(FINGER_HOLD_MS);
    expect(h.move(1, 300, 300)).toBe('pick');
    expect(h.move(9, 300, 300)).toBe('none');
  });
  test('lifting ends the pick and says it was one', () => {
    const h = new FingerHold();
    h.down(1, 100, 100, 0, 1);
    h.due(FINGER_HOLD_MS);
    expect(h.up(1)).toBe(true);
    expect(h.picking).toBe(false);
    expect(h.up(1)).toBe(false);
  });
  test('lifting before the hold is not a pick', () => {
    const h = new FingerHold();
    h.down(1, 100, 100, 0, 1);
    expect(h.up(1)).toBe(false);
    expect(h.due(1000)).toBe(false);
  });
  test('cancel (pen came down) resets everything', () => {
    const h = new FingerHold();
    h.down(1, 100, 100, 0, 1);
    h.due(FINGER_HOLD_MS);
    h.cancel();
    expect(h.picking).toBe(false);
  });
});
