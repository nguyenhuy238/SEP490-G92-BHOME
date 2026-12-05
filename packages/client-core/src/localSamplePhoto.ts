import { samplePhotoBase64 } from './localSamplePhotoData';

// A local launch must explicitly select a local API; a dev bundle alone is insufficient.
export function isLocalPhotoOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(host);
    const parts = host.split('.').map(Number);
    const privateIp =
      /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) &&
      parts.every((p) => p <= 255) &&
      (parts[0] === 10 ||
        (parts[0] === 192 && parts[1] === 168) ||
        (parts[0] === 172 && parts[1]! >= 16 && parts[1]! <= 31));
    return (
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === '/' &&
      ((url.protocol === 'https:' &&
        url.port === '7240' &&
        (loopback || privateIp || host.endsWith('.local'))) ||
        (url.protocol === 'http:' && url.port === '5240' && (loopback || privateIp)))
    );
  } catch {
    return false;
  }
}

export function canCreateLocalSamplePhoto(
  development: boolean,
  enabled: boolean,
  configured: string,
  actual: string,
): boolean {
  return (
    development &&
    enabled &&
    isLocalPhotoOrigin(configured) &&
    isLocalPhotoOrigin(actual) &&
    (new URL(configured).origin === new URL(actual).origin ||
      new URL(actual).origin === 'https://localhost:7240')
  );
}

let sequence = 0;
// JPEG COM segment preserves a valid image and makes repeated test photos distinct.
export function samplePhotoBytes(): Uint8Array<ArrayBuffer> {
  const raw = atob(samplePhotoBase64);
  const comment = `BHOME LOCAL SYNTHETIC ${Date.now()}-${++sequence}-${Math.random().toString(36).slice(2)}`;
  const length = comment.length + 2;
  const bytes = new Uint8Array(raw.length + length + 2);
  bytes.set([0xff, 0xd8, 0xff, 0xfe, length >> 8, length & 255]);
  for (let i = 0; i < comment.length; i++) bytes[6 + i] = comment.charCodeAt(i);
  for (let i = 2; i < raw.length; i++) bytes[i + length + 2] = raw.charCodeAt(i);
  return bytes;
}

export function samplePhotoUri(bytes: Uint8Array): string {
  let raw = '';
  for (let i = 0; i < bytes.length; i++) raw += String.fromCharCode(bytes[i]!);
  return 'data:image/jpeg;base64,' + btoa(raw);
}
