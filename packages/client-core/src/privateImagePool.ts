export type PrivateImageResource = { uri: string; dispose: () => void };
type Entry<T> = {
  refs: number;
  controller: AbortController;
  load: (signal: AbortSignal) => Promise<T>;
  resource?: PrivateImageResource;
  promise: Promise<string>;
  resolve: (uri: string) => void;
  reject: (reason: unknown) => void;
  settled: boolean;
};

/** Share only resources that are currently displayed, scoped to the authenticated client. */
export function createPrivateImagePool<T>(
  materialize: (response: T, signal: AbortSignal) => Promise<PrivateImageResource>,
  concurrency = 4,
) {
  const sessions = new WeakMap<object, Map<string, Entry<T>>>();
  const activeCaches = new Set<Map<string, Entry<T>>>();
  const waiting: Entry<T>[] = [];
  let loading = 0;
  function pump() {
    while (loading < concurrency && waiting.length) {
      const entry = waiting.shift()!;
      if (!entry.refs || entry.controller.signal.aborted) continue;
      loading++;
      void Promise.resolve()
        .then(() => entry.load(entry.controller.signal))
        .then((response) => materialize(response, entry.controller.signal))
        .then((photo) => {
          if (!entry.refs || entry.controller.signal.aborted) {
            photo.dispose();
            return;
          }
          entry.resource = photo;
          entry.settled = true;
          entry.resolve(photo.uri);
        })
        .catch((cause) => {
          if (!entry.settled) {
            entry.settled = true;
            entry.reject(cause);
          }
        })
        .finally(() => {
          loading--;
          pump();
        });
    }
  }
  function destroy(entry: Entry<T>) {
    entry.controller.abort();
    const index = waiting.indexOf(entry);
    if (index >= 0) waiting.splice(index, 1);
    entry.resource?.dispose();
    entry.resource = undefined;
    if (!entry.settled) {
      entry.settled = true;
      entry.reject(new Error('Photo no longer visible.'));
    }
  }
  return {
    clear(scope: object) {
      const cache = sessions.get(scope);
      if (!cache) return;
      sessions.delete(scope);
      for (const entry of cache.values()) destroy(entry);
      cache.clear();
      activeCaches.delete(cache);
    },
    clearAll() {
      for (const cache of activeCaches) {
        for (const entry of cache.values()) destroy(entry);
        cache.clear();
      }
      activeCaches.clear();
    },
    acquire(scope: object, key: string, load: Entry<T>['load']) {
      let cache = sessions.get(scope);
      if (!cache) {
        cache = new Map();
        sessions.set(scope, cache);
      }
      activeCaches.add(cache);
      let entry = cache.get(key);
      if (!entry) {
        let resolve!: Entry<T>['resolve'];
        let reject!: Entry<T>['reject'];
        const promise = new Promise<string>((yes, no) => {
          resolve = yes;
          reject = no;
        });
        entry = {
          refs: 0,
          controller: new AbortController(),
          load,
          promise,
          resolve,
          reject,
          settled: false,
        };
        cache.set(key, entry);
        waiting.push(entry);
      }
      entry.refs++;
      pump();
      const resource = entry;
      let released = false;
      return {
        uri: resource.promise,
        release() {
          if (released) return;
          released = true;
          resource.refs--;
          if (resource.refs > 0) return;
          if (cache.get(key) === resource) cache.delete(key);
          if (!cache.size) activeCaches.delete(cache);
          destroy(resource);
        },
      };
    },
  };
}

export type ImageVariant = 'thumbnail' | 'preview';
export function imageVariantPath(path: string, variant?: ImageVariant) {
  return variant ? path + (path.includes('?') ? '&' : '?') + 'variant=' + variant : path;
}

/** Browser materialization accepts only verified passive raster image formats. */
export async function browserPrivateImage(response: Blob | Uint8Array, signal: AbortSignal) {
  if (signal.aborted) {
    if (response instanceof Uint8Array) response.fill(0);
    throw new Error('Photo no longer visible.');
  }
  let blob: Blob;
  let header: Uint8Array;
  if (response instanceof Uint8Array) {
    try {
      if (response.length > 5 * 1024 * 1024) throw new Error('Ảnh vượt quá 5 MB.');
      header = response.slice(0, 8);
      blob = new Blob([new Uint8Array(response)]);
    } finally {
      response.fill(0);
    }
  } else {
    blob = response;
    if (!(blob instanceof Blob) || !blob.size || blob.size > 5 * 1024 * 1024)
      throw new Error('Ảnh trống hoặc vượt quá 5 MB.');
    const signature = blob.slice(0, 8);
    header =
      typeof signature.arrayBuffer === 'function'
        ? new Uint8Array(await signature.arrayBuffer())
        : await new Promise<Uint8Array>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
            reader.onerror = () => reject(new Error('Không đọc được ảnh.'));
            reader.readAsArrayBuffer(signature);
          });
  }
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((part, i) => header[i] === part);
  const jpeg = header[0] === 255 && header[1] === 216 && header[2] === 255;
  if (!png && !jpeg) throw new Error('Ảnh không phải PNG/JPEG hợp lệ.');
  const type = png ? 'image/png' : 'image/jpeg';
  const declared = blob.type.toLowerCase().split(';')[0]?.trim();
  if (declared && declared !== 'application/octet-stream' && declared !== type)
    throw new Error('Loại ảnh không khớp.');
  if (signal.aborted) throw new Error('Photo no longer visible.');
  const uri = URL.createObjectURL(blob.type === type ? blob : new Blob([blob], { type }));
  return { uri, dispose: () => URL.revokeObjectURL(uri) };
}
export const browserPrivateImages = createPrivateImagePool(browserPrivateImage);
