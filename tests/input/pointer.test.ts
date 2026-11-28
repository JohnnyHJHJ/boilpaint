import { describe, expect, test } from 'vitest';
import { isPalm, PALM_CONTACT_PX, routePointer, SIDE_BUTTON_MASK } from '../../src/input/pointer';

const st = { penActiveUntil: 0, now: 1000, eraserTool: false };

describe('routePointer', () => {
  test('touch while pen is down is ignored (palm)', () => {
    expect(routePointer({ pointerType: 'touch', button: 0, buttons: 1 }, { penActiveUntil: 2000, now: 1500, eraserTool: false })).toBe('ignore');
  });
  test('touch while pen is down (Infinity) is ignored', () => {
    expect(routePointer({ pointerType: 'touch', button: 0, buttons: 1 }, { penActiveUntil: Infinity, now: 1500, eraserTool: false })).toBe('ignore');
  });
  test('touch after pen lifted is a gesture', () => {
    expect(routePointer({ pointerType: 'touch', button: 0, buttons: 1 }, { penActiveUntil: 1500, now: 1500, eraserTool: false })).toBe('gesture');
    expect(routePointer({ pointerType: 'touch', button: 0, buttons: 1 }, st)).toBe('gesture');
  });
  test('pen draws with the draw tool, erases with the eraser tool', () => {
    expect(routePointer({ pointerType: 'pen', button: 0, buttons: 1 }, st)).toBe('draw');
    expect(routePointer({ pointerType: 'pen', button: 0, buttons: 1 }, { ...st, eraserTool: true })).toBe('erase');
  });
  test('pen eraser end erases', () => {
    expect(routePointer({ pointerType: 'pen', button: 5, buttons: 32 }, st)).toBe('erase');
    expect(routePointer({ pointerType: 'pen', button: 0, buttons: 1 | 32 }, st)).toBe('erase');
    expect(routePointer({ pointerType: 'pen', button: 5, buttons: 0 }, st)).toBe('erase');
  });
  test('pen side button erases', () => {
    expect(SIDE_BUTTON_MASK).toBe(2);
    expect(routePointer({ pointerType: 'pen', button: 0, buttons: 1 | SIDE_BUTTON_MASK }, st)).toBe('erase');
  });
  test('mouse draws (or erases with the eraser tool), ignoring buttons', () => {
    expect(routePointer({ pointerType: 'mouse', button: 0, buttons: 1 }, st)).toBe('draw');
    expect(routePointer({ pointerType: 'mouse', button: 0, buttons: 1 }, { ...st, eraserTool: true })).toBe('erase');
    expect(routePointer({ pointerType: 'mouse', button: 0, buttons: 3 }, st)).toBe('draw');
  });
  test('unknown pointer types are ignored', () => {
    expect(routePointer({ pointerType: 'xr', button: 0, buttons: 1 }, st)).toBe('ignore');
  });
});

describe('palm contacts', () => {
  const touch = (width: number, height: number) => ({ pointerType: 'touch', button: 0, buttons: 1, width, height });
  test('a fingertip-sized touch is a gesture', () => {
    expect(routePointer(touch(12, 14), st)).toBe('gesture');
    expect(routePointer(touch(PALM_CONTACT_PX, PALM_CONTACT_PX), st)).toBe('gesture');
  });
  test('a wide or tall contact is ignored as a palm', () => {
    expect(routePointer(touch(41, 10), st)).toBe('ignore');
    expect(routePointer(touch(10, 60), st)).toBe('ignore');
    expect(isPalm({ width: 80, height: 80 })).toBe(true);
  });
  test('no size reported: treated as a finger', () => {
    expect(isPalm({})).toBe(false);
  });
});
