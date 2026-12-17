import React from 'react';
import { Image, type ImageProps } from 'react-native';
import { usePrivatePhoto } from '../lib/usePrivatePhoto';

/** Preview only: retain the original upload buffer owned by the parent. */
export function LocalEvidenceImage({
  bytes,
  ...props
}: Omit<ImageProps, 'source'> & { bytes: Uint8Array }) {
  const { uri } = usePrivatePhoto(bytes, 'local-photo', async () => bytes.slice());
  return uri ? <Image {...props} source={{ uri }} /> : null;
}
