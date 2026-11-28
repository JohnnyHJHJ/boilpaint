import { expect, test } from 'vitest';
import { evenSize, clampCanvasSize, fitImageSize } from '../../src/model/presets';

test('evenSize pads odd sizes', () => expect(evenSize(1081, 1921)).toEqual([1082, 1922]));
test('clamp', () => expect(clampCanvasSize(5, 9000)).toEqual([16, 4096]));
test('fitImageSize downsizes a 12MP photo into 1080x1920', () => expect(fitImageSize(4000, 3000, 1080, 1920)).toEqual([1080, 810]));
test('fitImageSize never upscales', () => expect(fitImageSize(100, 50, 1080, 1920)).toEqual([100, 50]));
