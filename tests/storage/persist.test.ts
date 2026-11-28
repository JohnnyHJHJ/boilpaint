import { afterEach, expect, test, vi } from 'vitest';
import { requestPersistence } from '../../src/storage/db';

afterEach(() => vi.unstubAllGlobals());

const stub = (persisted: boolean, grant: boolean) => {
  const persist = vi.fn(async () => grant);
  vi.stubGlobal('navigator', { storage: { persisted: vi.fn(async () => persisted), persist } });
  return persist;
};

test('asks again on every launch while not yet persisted', async () => {
  const persist = stub(false, false);
  expect(await requestPersistence()).toBe(false);
  expect(await requestPersistence()).toBe(false);
  expect(persist).toHaveBeenCalledTimes(2);
});

test('stops asking once persisted', async () => {
  const persist = stub(true, true);
  expect(await requestPersistence()).toBe(true);
  expect(persist).not.toHaveBeenCalled();
});

test('a granted request reports true', async () => {
  stub(false, true);
  expect(await requestPersistence()).toBe(true);
});

test('no storage API: false, no throw', async () => {
  vi.stubGlobal('navigator', {});
  expect(await requestPersistence()).toBe(false);
});
