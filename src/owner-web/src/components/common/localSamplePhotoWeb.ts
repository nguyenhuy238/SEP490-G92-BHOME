// Vite sets this from the actual dev proxy target, not from browser-supplied input.
declare const __BHOME_LOCAL_SAMPLE_PHOTOS__: boolean;

export function localWebSampleEnabled() {
  return (
    import.meta.env.DEV &&
    import.meta.env.MODE === 'development' &&
    typeof __BHOME_LOCAL_SAMPLE_PHOTOS__ !== 'undefined' &&
    __BHOME_LOCAL_SAMPLE_PHOTOS__ &&
    ['localhost', '127.0.0.1', '[::1]'].includes(globalThis.location?.hostname ?? '')
  );
}

export function selectSampleFile(input: HTMLInputElement | null, file: File) {
  if (!input || input.disabled || input.type !== 'file') throw new Error('File input unavailable');
  const transfer = new DataTransfer();
  transfer.items.add(file);
  input.files = transfer.files;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}
