import { expect, it } from 'vitest';
import { TemporaryOcrImage, ocrPreview } from '../../../src/mobile/src/lib/automaticOcr';

it('keeps an owned image copy and zeroes it on replacement and disposal', () => {
  const image = new TemporaryOcrImage();
  const input = new Uint8Array([1, 2, 3]);
  image.replace(input);
  const previous = image.bytes!;
  input.fill(0);
  expect([...previous]).toEqual([1, 2, 3]);
  image.replace(new Uint8Array([4]));
  expect([...previous]).toEqual([0, 0, 0]);
  const current = image.bytes!;
  image.clear();
  expect([...current]).toEqual([0]);
  expect(image.bytes).toBeNull();
});
it.each([0, 1, 2, 3, 100000])(
  'encodes an in-memory preview without corrupting %i bytes',
  (length) => {
    const bytes = Uint8Array.from({ length }, (_, i) => i % 256);
    expect(ocrPreview(bytes).split(',')[1]).toBe(Buffer.from(bytes).toString('base64'));
  },
);
