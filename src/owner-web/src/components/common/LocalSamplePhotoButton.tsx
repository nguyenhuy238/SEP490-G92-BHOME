import { Button, FormHelperText } from '@mui/material';
import { useState } from 'react';
import { samplePhotoBytes } from '../../../../../packages/client-core/src/localSamplePhoto';

// Vite sets this from the actual dev proxy target, not from browser-supplied input.
declare const __BHOME_LOCAL_SAMPLE_PHOTOS__: boolean;

export function localWebSampleEnabled() {
  return import.meta.env.DEV && import.meta.env.MODE === 'development' &&
    typeof __BHOME_LOCAL_SAMPLE_PHOTOS__ !== 'undefined' && __BHOME_LOCAL_SAMPLE_PHOTOS__ &&
    ['localhost', '127.0.0.1', '[::1]'].includes(globalThis.location?.hostname ?? '');
}

export function selectSampleFile(input: HTMLInputElement | null, file: File) {
  if (!input || input.disabled || input.type !== 'file') throw new Error('File input unavailable');
  const transfer = new DataTransfer();
  transfer.items.add(file);
  input.files = transfer.files;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

export function LocalSamplePhotoButton({disabled = false, onSelect}: {disabled?: boolean; onSelect: (file: File) => void}) {
  const [error,setError] = useState('');
  if (!localWebSampleEnabled()) return null;
  return <>
    <Button type="button" size="small" variant="outlined" disabled={disabled} sx={{alignSelf:'flex-start'}} onClick={event => {
      event.preventDefault();
      event.stopPropagation();
      if (disabled || !localWebSampleEnabled()) return;
      try {
        const bytes = samplePhotoBytes();
        const file = new File([bytes], `BHOME-DEV-TEST-${Date.now()}.jpg`, {type:'image/jpeg'});
        bytes.fill(0);
        onSelect(file);
        setError('');
      } catch { setError('Không tạo được ảnh mẫu. Hãy thử lại.'); }
    }}>Tạo ảnh mẫu</Button>
    {error && <FormHelperText error>{error}</FormHelperText>}
  </>;
}
