import { Platform } from 'react-native';
import { UserFeedbackError } from '../../../../packages/client-core/src/api';
import { randomUUID } from './randomUUID';
import {
  createPrivateImagePool,
  browserPrivateImage,
} from '../../../../packages/client-core/src/privateImagePool';

/** Private image resources live only while displayed; never persist across navigation or API sessions. */
type PrivatePhoto = { uri: string; dispose: () => void };
type PhotoResponse = Blob | Uint8Array;
function imageExtension(bytes: Uint8Array): 'png' | 'jpg' {
  if (bytes.length > 5 * 1024 * 1024) throw new UserFeedbackError('Ảnh vượt quá 5 MB.');
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)) return 'png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpg';
  throw new UserFeedbackError('Ảnh không phải PNG/JPEG hợp lệ.');
}

export async function createPrivatePhoto(
  response: PhotoResponse,
  signal: AbortSignal,
): Promise<PrivatePhoto> {
  if (signal.aborted) {
    if (response instanceof Uint8Array) response.fill(0);
    throw new Error('Photo no longer visible.');
  }
  if (Platform.OS === 'web') return browserPrivateImage(response, signal);
  const bytes = response as Uint8Array;
  let extension: 'png' | 'jpg';
  try {
    extension = imageExtension(bytes);
  } catch (cause) {
    bytes.fill(0);
    throw cause;
  }
  const { Directory, File, Paths } = await import('expo-file-system');
  const directory = new Directory(Paths.cache, 'bhome-private-photo-thumbnails');
  directory.create({ idempotent: true, intermediates: true });
  const file = new File(directory, `${randomUUID()}.${extension}`);
  file.create();
  try {
    await file.write(bytes);
    bytes.fill(0);
    if (signal.aborted) throw new Error('Photo no longer visible.');
    return {
      uri: file.uri,
      dispose: () => {
        if (file.exists) file.delete();
      },
    };
  } catch (cause) {
    bytes.fill(0);
    if (file.exists) file.delete();
    throw cause;
  }
}

const pool = createPrivateImagePool(createPrivatePhoto);
export const acquirePrivatePhotoThumbnail = pool.acquire;
export const clearPrivatePhotos = pool.clearAll;

export async function clearAbandonedPrivatePhotos() {
  if (Platform.OS === 'web') return;
  const { Directory, File, Paths } = await import('expo-file-system');
  const directory = new Directory(Paths.cache, 'bhome-private-photo-thumbnails');
  if (directory.exists) directory.delete();
}
