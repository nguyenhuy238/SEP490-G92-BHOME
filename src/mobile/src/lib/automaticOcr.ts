// Bounded in-memory copy for post-capture clarification, never file storage.
export class TemporaryOcrImage {
  bytes: Uint8Array<ArrayBuffer> | null = null;
  replace(input: Uint8Array<ArrayBuffer>) {
    this.clear();
    this.bytes = input.slice();
  }
  clear() {
    this.bytes?.fill(0);
    this.bytes = null;
  }
}
// No spreading a multi-megabyte array and no Node/native encoding shim.
export function ocrPreview(input: Uint8Array) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const chunks: string[] = [];
  let chunk = '';
  for (let i = 0; i < input.length; i += 3) {
    const a = input[i]!,
      b = input[i + 1] ?? 0,
      c = input[i + 2] ?? 0;
    chunk +=
      alphabet[a >> 2]! +
      alphabet[((a & 3) << 4) | (b >> 4)]! +
      (i + 1 < input.length ? alphabet[((b & 15) << 2) | (c >> 6)] : '=') +
      (i + 2 < input.length ? alphabet[c & 63] : '=');
    if (chunk.length >= 16384) {
      chunks.push(chunk);
      chunk = '';
    }
  }
  chunks.push(chunk);
  return `data:image/${input[0] === 137 ? 'png' : 'jpeg'};base64,${chunks.join('')}`;
}
