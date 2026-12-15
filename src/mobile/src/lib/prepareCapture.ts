import type { PictureRef } from 'expo-camera';
import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { ownCapture } from './captureFiles';

// OcrController/OcrDiagnosticsController request limits, OcrOptions.MaxPixels,
// and CaptureRepository.SaveEvidenceAsync use these bounds in the current API.
export const captureMaxBytes = 5 * 1024 * 1024;
export const captureMaxPixels = 12_000_000;
// Preserve small card text until server-side card localization, while bounding upload size.
export const identityCaptureMaxDimension = 16000;

export class IdentityCaptureTooLargeError extends Error {}

export async function prepareCapture(
  picture: PictureRef | { sourceUri: string; width: number; height: number },
  current: () => boolean,
  purpose: 'ocr' | 'identity' | 'evidence' = 'ocr',
  browserMeter = false,
): Promise<string> {
  const { width, height } = picture;
  if (!Number.isFinite(width * height) || width <= 0 || height <= 0)
    throw new Error('Invalid capture dimensions.');
  const context = ImageManipulator.manipulate('sourceUri' in picture ? picture.sourceUri : picture);
  const evidence = purpose === 'evidence';
  // Keep enough detail to localize the card before the server resizes its crop.
  // Identity keeps all pixels allowed by the API. Try a bounded high-quality
  // JPEG fallback before asking the user to retake an oversized photo.
  let scale = evidence
    ? Math.min(1, 1600 / Math.max(width, height))
    : purpose === 'identity'
      ? Math.min(
          1,
          identityCaptureMaxDimension / Math.max(width, height),
          Math.sqrt(captureMaxPixels / (width * height)),
        )
      : Math.min(1, Math.sqrt(captureMaxPixels / (width * height)));
  try {
    // Bounded retries re-encode from the native source, never from a compressed JPEG.
    const identityQualities = [1, 0.95, 0.9] as const;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!current()) throw new Error('Capture session ended.');
      context.reset();
      if (scale < 1)
        context.resize({
          width: Math.max(1, Math.floor(width * scale)),
          height: Math.max(1, Math.floor(height * scale)),
        });
      const image = await context.renderAsync();
      let uri = '';
      try {
        const output = await image.saveAsync({
          format: SaveFormat.JPEG,
          compress: evidence ? 0.85 : purpose === 'identity' ? identityQualities[attempt]! : 0.95,
        });
        uri = output.uri;
        if (browserMeter) {
          if (!uri.startsWith('blob:')) throw new Error('Invalid temporary browser image.');
          const blob = await (await fetch(uri)).blob();
          if (
            current() &&
            blob.type === 'image/jpeg' &&
            blob.size > 0 &&
            blob.size <= captureMaxBytes
          ) {
            const owned = uri;
            uri = '';
            return owned;
          }
          scale *= Math.min(0.85, Math.sqrt(captureMaxBytes / Math.max(1, blob.size)) * 0.95);
          continue;
        }
        const file = new File(uri);
        if (current() && file.size > 0 && file.size <= captureMaxBytes) {
          const owned = ownCapture(uri);
          uri = '';
          return owned;
        }
        if (purpose !== 'identity')
          scale *= Math.min(0.85, Math.sqrt(captureMaxBytes / Math.max(1, file.size)) * 0.95);
      } finally {
        try {
          if (uri && browserMeter) URL.revokeObjectURL(uri);
          else if (uri) {
            const file = new File(uri);
            if (file.exists) file.delete();
          }
        } finally {
          image.release();
        }
      }
    }
    if (purpose === 'identity')
      throw new IdentityCaptureTooLargeError('Identity capture exceeds upload limits.');
    throw new Error('Capture exceeds upload limits.');
  } finally {
    context.release();
  }
}
