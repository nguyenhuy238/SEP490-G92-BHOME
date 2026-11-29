import { expect, it, vi } from 'vitest';
import {
  createPrivateImagePool,
  imageVariantPath,
} from '../../../../packages/client-core/src/privateImagePool';

it('shares an active resource only within its session and releases it on the last lease', async () => {
  const dispose = vi.fn();
  const load = vi.fn(async () => 'private');
  const pool = createPrivateImagePool(async (uri: string) => ({ uri, dispose }));
  const session = {};
  const a = pool.acquire(session, 'photo:preview', load);
  const b = pool.acquire(session, 'photo:preview', load);
  await Promise.all([a.uri, b.uri]);
  expect(load).toHaveBeenCalledTimes(1);
  a.release();
  expect(dispose).not.toHaveBeenCalled();
  const c = pool.acquire({}, 'photo:preview', load);
  await c.uri;
  expect(load).toHaveBeenCalledTimes(2);
  b.release();
  expect(dispose).toHaveBeenCalledTimes(1);
  pool.clearAll();
  expect(dispose).toHaveBeenCalledTimes(2);
  c.release();
  expect(dispose).toHaveBeenCalledTimes(2);
  const again = pool.acquire(session, 'photo:preview', load);
  await again.uri;
  expect(load).toHaveBeenCalledTimes(3);
  again.release();
});

it('aborts queued and in-flight downloads on release and bounds concurrent work', async () => {
  const callbacks: Array<() => void> = [];
  const signals: AbortSignal[] = [];
  const pool = createPrivateImagePool(async (uri: string) => ({ uri, dispose: vi.fn() }), 1);
  const session = {};
  const load = vi.fn(
    (signal: AbortSignal) =>
      new Promise<string>((resolve) => {
        signals.push(signal);
        callbacks.push(() => resolve('private'));
      }),
  );
  const a = pool.acquire(session, 'a', load);
  const b = pool.acquire(session, 'b', load);
  const rejectedA = expect(a.uri).rejects.toThrow();
  const rejectedB = expect(b.uri).rejects.toThrow();
  await Promise.resolve();
  expect(load).toHaveBeenCalledTimes(1);
  b.release();
  a.release();
  await Promise.all([rejectedA, rejectedB]);
  expect(signals[0].aborted).toBe(true);
  callbacks[0]();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(load).toHaveBeenCalledTimes(1);
});

it('keeps original paths untouched and distinguishes derived variants', () => {
  expect(imageVariantPath('/evidence')).toBe('/evidence');
  expect(imageVariantPath('/evidence', 'thumbnail')).toBe('/evidence?variant=thumbnail');
  expect(imageVariantPath('/evidence?x=1', 'preview')).toBe('/evidence?x=1&variant=preview');
});
