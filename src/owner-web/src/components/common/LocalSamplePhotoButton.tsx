import { Button, FormHelperText } from '@mui/material';
import { useState } from 'react';
import { samplePhotoBytes } from '../../../../../packages/client-core/src/localSamplePhoto';

import { localWebSampleEnabled } from './localSamplePhotoWeb';

export function LocalSamplePhotoButton({
  disabled = false,
  onSelect,
}: {
  disabled?: boolean;
  onSelect: (file: File) => void;
}) {
  const [error, setError] = useState('');
  if (!localWebSampleEnabled()) return null;
  return (
    <>
      <Button
        type="button"
        size="small"
        variant="outlined"
        disabled={disabled}
        sx={{ alignSelf: 'flex-start' }}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (disabled || !localWebSampleEnabled()) return;
          try {
            const bytes = samplePhotoBytes();
            const file = new File([bytes], `BHOME-DEV-TEST-${Date.now()}.jpg`, {
              type: 'image/jpeg',
            });
            bytes.fill(0);
            onSelect(file);
            setError('');
          } catch {
            setError('Không tạo được ảnh mẫu. Hãy thử lại.');
          }
        }}
      >
        Tạo ảnh mẫu
      </Button>
      {error && <FormHelperText error>{error}</FormHelperText>}
    </>
  );
}
