import { expect, it } from 'vitest';
import {
  canCreateLocalSamplePhoto,
  isLocalPhotoOrigin,
  samplePhotoBytes,
  samplePhotoUri,
} from '../../../../packages/client-core/src/localSamplePhoto';

const local = 'http://192.168.1.53:5240';
it('only allows the explicit local Development origin or its HTTPS loopback', () => {
  expect(canCreateLocalSamplePhoto(true, true, local, local)).toBe(true);
  expect(canCreateLocalSamplePhoto(true, true, local, 'https://localhost:7240')).toBe(true);
  expect(canCreateLocalSamplePhoto(false, true, local, local)).toBe(false);
  expect(canCreateLocalSamplePhoto(true, false, local, local)).toBe(false);
  for (const origin of [
    'https://api-staging.103.146.23.157.sslip.io',
    'https://api.103.146.23.157.sslip.io',
    'https://example.com:7240',
    'http://192.168.1.54:5240',
    'http://192.168.1.53:8081',
    'https://localhost:7240/path',
  ]) {
    expect(canCreateLocalSamplePhoto(true, true, local, origin)).toBe(false);
  }
  expect(isLocalPhotoOrigin('https://localhost:7240')).toBe(true);
  expect(isLocalPhotoOrigin('https://computer.local:7240')).toBe(true);
});

it('creates independent small JPEGs with a unique synthetic marker and reversible data URI', () => {
  const a = samplePhotoBytes(),
    b = samplePhotoBytes();
  expect([...a.slice(0, 4)]).toEqual([255, 216, 255, 254]);
  expect([...a.slice(-2)]).toEqual([255, 217]);
  expect(a.length).toBeLessThan(5 * 1024 * 1024);
  expect(a).not.toEqual(b);
  const size = (a[4]! << 8) | a[5]!;
  expect(String.fromCharCode(...a.slice(6, 4 + size))).toMatch(/^BHOME LOCAL SYNTHETIC/);
  expect(Uint8Array.from(atob(samplePhotoUri(a).split(',')[1]!), (c) => c.charCodeAt(0))).toEqual(
    a,
  );
});
