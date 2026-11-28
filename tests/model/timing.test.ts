import { expect, test } from 'vitest';
import { loopVideoFrames, boilFrameAt, roundExportLength, DEFAULT_TIMING } from '../../src/model/timing';
import { mulberry32 } from '../../src/model/rng';

test('loop of default timing is 9 video frames', () => expect(loopVideoFrames({ hold: 3, frames: 3 })).toBe(9));
test('boilFrameAt holds and wraps', () => {
  const t = { hold: 3, frames: 3 } as const;
  expect([0, 1, 2, 3, 8, 9].map(f => boilFrameAt(f, t))).toEqual([0, 0, 0, 1, 2, 0]);
});
test('10 s rounds to 27 loops = 10.125 s', () => expect(roundExportLength(10, DEFAULT_TIMING)).toEqual({ frames: 243, seconds: 10.125 }));
test('tiny length is at least one loop', () => expect(roundExportLength(0.01, DEFAULT_TIMING).frames).toBe(9));
test('mulberry32 is deterministic', () => expect(mulberry32(7)()).toBe(mulberry32(7)()));
