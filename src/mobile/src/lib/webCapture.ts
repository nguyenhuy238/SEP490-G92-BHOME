import type { CameraCapturedPicture } from 'expo-camera';
import {
  captureMaxBytes,
  captureMaxPixels,
  identityCaptureMaxDimension,
  IdentityCaptureTooLargeError,
} from './prepareCapture';

const jpegPrefix = 'data:image/jpeg;base64,';

export function webCaptureBytes(uri: string): Uint8Array<ArrayBuffer> {
  if (!uri.startsWith(jpegPrefix)) throw new Error('Invalid capture format.');
  const raw = atob(uri.slice(jpegPrefix.length));
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index++) bytes[index] = raw.charCodeAt(index);
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff)
    throw new Error('Invalid capture JPEG.');
  return bytes;
}

function jpegSize(uri: string): number {
  const bytes = webCaptureBytes(uri);
  const size = bytes.length;
  bytes.fill(0);
  return size;
}

// Expo Camera on Web returns a data URI instead of a native PictureRef.
// Keep the image in memory; never use the native filesystem for browser captures.
export async function prepareWebCapture(
  picture: CameraCapturedPicture,
  current: () => boolean,
  purpose: 'ocr' | 'identity' | 'evidence',
): Promise<string> {
  const { width, height, uri } = picture;
  if (!current() || !Number.isFinite(width * height) || width <= 0 || height <= 0)
    throw new Error('Invalid capture or session.');
  const size = jpegSize(uri);
  const dimensionLimit = purpose === 'evidence' ? 1600 : identityCaptureMaxDimension;
  let scale = Math.min(
    1,
    dimensionLimit / Math.max(width, height),
    Math.sqrt(captureMaxPixels / (width * height)),
  );
  if (scale === 1 && size <= captureMaxBytes) return uri;

  const image = document.createElement('img');
  image.src = uri;
  const canvas = document.createElement('canvas');
  try {
    await image.decode();
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Canvas unavailable.');
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!current()) throw new Error('Capture session ended.');
      canvas.width = Math.max(1, Math.floor(width * scale));
      canvas.height = Math.max(1, Math.floor(height * scale));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const quality =
        purpose === 'evidence' ? 0.85 : purpose === 'identity' ? [1, 0.95, 0.9][attempt] : 0.95;
      const output = canvas.toDataURL('image/jpeg', quality);
      const outputSize = jpegSize(output);
      if (current() && outputSize <= captureMaxBytes) return output;
      if (purpose !== 'identity')
        scale *= Math.min(0.85, Math.sqrt(captureMaxBytes / outputSize) * 0.95);
    }
    if (purpose === 'identity')
      throw new IdentityCaptureTooLargeError('Identity capture exceeds upload limits.');
    throw new Error('Capture exceeds upload limits.');
  } finally {
    image.removeAttribute('src');
    canvas.width = 0;
    canvas.height = 0;
  }
}
