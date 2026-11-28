import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createProject } from '../../src/model/project';
import { Autosaver } from '../../src/storage/db';

const mk = (n: string) => createProject({ name: n, width: 100, height: 100, background: '#fff' });
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test('Autosaver debounces to one save', async () => {
  const save = vi.fn(async () => {});
  const a = new Autosaver(save, 800);
  a.schedule(mk('1')); vi.advanceTimersByTime(500);
  a.schedule(mk('2')); vi.advanceTimersByTime(500);
  const last = mk('3'); a.schedule(last);
  expect(save).not.toHaveBeenCalled();
  vi.advanceTimersByTime(800);
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith(last);
});

test('Autosaver.flush saves the pending project immediately (synchronously starts the write)', async () => {
  const save = vi.fn(async () => {});
  const a = new Autosaver(save, 800);
  const p = mk('x'); a.schedule(p);
  const done = a.flush();
  expect(save).toHaveBeenCalledWith(p); // started before any await
  await done;
  vi.advanceTimersByTime(2000);
  expect(save).toHaveBeenCalledTimes(1);
  await a.flush();
  expect(save).toHaveBeenCalledTimes(1);
});

test('Autosaver reports a failed save via onError, keeps the project and retries', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  let fail = true;
  const save = vi.fn(async () => { if (fail) throw new Error('quota'); });
  const onError = vi.fn(), onOk = vi.fn();
  const a = new Autosaver(save, 800, onError, onOk);
  const p = mk('q'); a.schedule(p);
  await a.flush();
  expect(onError).toHaveBeenCalledTimes(1);
  expect(onOk).not.toHaveBeenCalled();
  fail = false;
  await vi.advanceTimersByTimeAsync(6000); // retry timer
  expect(save).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenLastCalledWith(p);
  expect(onOk).toHaveBeenCalledTimes(1);
});

test('after dispose a pending retry never saves again', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const save = vi.fn(async () => { throw new Error('quota'); });
  const a = new Autosaver(save, 800);
  a.schedule(mk('d')); await a.flush();
  expect(save).toHaveBeenCalledTimes(1);
  a.dispose();
  await vi.advanceTimersByTimeAsync(20000);
  a.schedule(mk('e')); await a.flush();
  expect(save).toHaveBeenCalledTimes(1);
});
