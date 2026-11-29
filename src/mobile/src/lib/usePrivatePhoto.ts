import { useEffect, useMemo, useRef, useState } from 'react';
import { acquirePrivatePhotoThumbnail } from './privatePhotoThumbnails';

type Loader = (signal: AbortSignal) => Promise<Blob | Uint8Array>;

/** A lease is owned by the visible component; hiding or changing identity releases it. */
export function usePrivatePhoto(
  scope: object | null | undefined,
  key: string | null,
  load: Loader,
) {
  const identity = useMemo(() => ({ scope, key }), [scope, key]);
  const latest = useRef(load);
  useEffect(() => {
    latest.current = load;
  }, [load]);
  const [result, setResult] = useState<{
    identity: typeof identity;
    uri: string;
    error?: unknown;
  } | null>(null);
  useEffect(() => {
    if (!scope || !key) return;
    let active = true;
    // Capture the matching loader at acquisition time. A queued entry must
    // not read a newer render's path after the component changes identity.
    const photo = acquirePrivatePhotoThumbnail(scope, key, latest.current);
    void photo.uri.then(
      (uri) => {
        if (active) setResult({ identity, uri });
      },
      (error: unknown) => {
        if (active) setResult({ identity, uri: '', error });
      },
    );
    return () => {
      active = false;
      photo.release();
    };
  }, [scope, key, identity]);
  const current = scope && key && result?.identity === identity ? result : null;
  return {
    uri: current?.uri ?? '',
    error: current?.error,
    loading: !!scope && !!key && !current,
  };
}
