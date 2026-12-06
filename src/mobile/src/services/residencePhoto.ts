import { Image, Platform } from 'react-native';
import type { ImagePickerAsset } from 'expo-image-picker';
import { residenceImageType } from '../../../../packages/client-core/src/residence';
import { createPrivatePhoto } from '../lib/privatePhotoThumbnails';

export async function readResidencePhoto(asset: ImagePickerAsset) {
  if (asset.mimeType && !['image/jpeg', 'image/png'].includes(asset.mimeType))
    throw new Error('Chỉ nhận ảnh JPG hoặc PNG.');
  let bytes: Uint8Array<ArrayBuffer>;
  if (Platform.OS === 'web') {
    if (!asset.file) throw new Error('Không đọc được ảnh đã chọn.');
    bytes = new Uint8Array(await asset.file.arrayBuffer());
  } else {
    const { File } = await import('expo-file-system');
    const file = new File(asset.uri);
    bytes = await file.bytes();
  }
  try {
    residenceImageType(bytes);
    const dimensions = await imageDimensions(asset.uri, bytes);
    if (dimensions.width * dimensions.height > 12_000_000 || bytes.length > 5 * 1024 * 1024) {
      const resized = await resizePhoto(asset.uri);
      bytes.fill(0);
      bytes = resized;
      residenceImageType(bytes);
    }
    const privatePhoto = await createPrivatePhoto(bytes.slice(), new AbortController().signal);
    if (Platform.OS !== 'web') {
      const { File, Paths } = await import('expo-file-system');
      const source = new File(asset.uri);
      if (asset.uri.startsWith(Paths.cache.uri) && source.exists) source.delete();
    }
    return { bytes, ...privatePhoto };
  } catch (failure) {
    bytes.fill(0);
    throw failure;
  }
}

async function imageDimensions(uri: string, bytes: Uint8Array<ArrayBuffer>) {
  if (Platform.OS !== 'web') {
    return await Promise.race([
      new Promise<{ width: number; height: number }>((resolve) =>
        Image.getSize(
          uri,
          (width, height) => resolve({ width, height }),
          () => resolve({ width: 0, height: 0 }),
        ),
      ),
      new Promise<{ width: number; height: number }>((resolve) =>
        setTimeout(() => resolve({ width: 0, height: 0 }), 250),
      ),
    ]);
  }
  const url = URL.createObjectURL(new Blob([bytes]));
  try {
    return await new Promise<{ width: number; height: number }>((resolve) => {
      const image = document.createElement('img');
      image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
      image.onerror = () => resolve({ width: 0, height: 0 });
      image.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function resizePhoto(uri: string) {
  const module = await import('expo-image-manipulator');
  let result = await module.manipulateAsync(uri, [{ resize: { width: 1920, height: 1920 } }], {
    compress: 0.82,
    format: module.SaveFormat.JPEG,
  });
  if (Platform.OS !== 'web') {
    const { File, Paths } = await import('expo-file-system');
    let output = new File(result.uri);
    try {
      if (output.size > 5 * 1024 * 1024) {
        if (output.exists && result.uri.startsWith(Paths.cache.uri)) output.delete();
        result = await module.manipulateAsync(uri, [{ resize: { width: 1280, height: 1280 } }], {
          compress: 0.68,
          format: module.SaveFormat.JPEG,
        });
        output = new File(result.uri);
      }
      if (output.size > 5 * 1024 * 1024) throw new Error('Ảnh sau khi thu nhỏ vẫn vượt quá 5 MB.');
      return await output.bytes();
    } finally {
      if (result.uri.startsWith(Paths.cache.uri) && output.exists) output.delete();
    }
  }
  const response = await fetch(result.uri);
  return new Uint8Array(await response.arrayBuffer());
}
