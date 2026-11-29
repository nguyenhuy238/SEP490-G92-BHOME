import { useEffect, useMemo, useRef, useState } from 'react';
import { browserPrivateImages } from '../../../../../packages/client-core/src/privateImagePool';

export function usePrivateImage(
  scope: object | null,
  key: string | null,
  load: (signal: AbortSignal) => Promise<Blob | Uint8Array>,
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
    const lease = browserPrivateImages.acquire(scope, key, latest.current);
    void lease.uri.then(
      (uri) => {
        if (active) setResult({ identity, uri });
      },
      (error: unknown) => {
        if (active) setResult({ identity, uri: '', error });
      },
    );
    return () => {
      active = false;
      lease.release();
    };
  }, [scope, key, identity]);
  const current = result?.identity === identity ? result : null;
  return { uri: current?.uri ?? '', error: current?.error, loading: !!scope && !!key && !current };
}
