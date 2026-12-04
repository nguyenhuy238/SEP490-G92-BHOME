import { createContext, useContext } from 'react';
import { canCreateLocalSamplePhoto } from '../../../../packages/client-core/src/localSamplePhoto';
export {
  samplePhotoBytes,
  samplePhotoUri,
} from '../../../../packages/client-core/src/localSamplePhoto';

export const LocalSamplePhotoContext = createContext('');
export function useLocalSamplePhoto(): boolean {
  const actual = useContext(LocalSamplePhotoContext);
  return (
    process.env.EXPO_PUBLIC_API_BASE_URL === 'https://localhost:7240' &&
    canCreateLocalSamplePhoto(
      typeof __DEV__ !== 'undefined' && __DEV__,
      process.env.EXPO_PUBLIC_DEV_SAMPLE_PHOTOS === 'true',
      process.env.EXPO_PUBLIC_DEV_API_BASE_URL ?? '',
      actual,
    )
  );
}
