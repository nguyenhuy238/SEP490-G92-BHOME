import { usePrivateImage } from '../../../../components/common/usePrivateImage';
import { useId, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Dialog,
  DialogContent,
  DialogTitle,
  IconButton,
  Skeleton,
  Stack,
  Typography,
} from '@mui/material';
import { X } from 'lucide-react';

/** Read-only, authenticated image evidence. Never shows a download or exposes a storage URL. */
export function InlineHandoverEvidence({
  imageKey,
  label,
  fetchBlob,
  fetchImageVariant,
  imageScope,
}: {
  imageKey: string;
  label: string;
  fetchBlob: (signal: AbortSignal) => Promise<Blob>;
  fetchImageVariant?: (signal: AbortSignal, variant: 'thumbnail' | 'preview') => Promise<Blob>;
  imageScope?: object;
}) {
  const dialogTitle = useId();
  const fallbackScope = useRef({});
  const scope = imageScope ?? fallbackScope.current;
  const [expanded, setExpanded] = useState(false);
  const thumbnail = usePrivateImage(scope, imageKey + ':thumbnail', (signal) =>
    fetchImageVariant ? fetchImageVariant(signal, 'thumbnail') : fetchBlob(signal),
  );
  const preview = usePrivateImage(
    scope,
    expanded && fetchImageVariant ? imageKey + ':preview' : null,
    (signal) => fetchImageVariant!(signal, 'preview'),
  );
  const url = thumbnail.uri;
  const error = thumbnail.error;
  return (
    <>
      {url ? (
        <Box
          component="button"
          type="button"
          onClick={() => setExpanded(true)}
          aria-label={`Xem lớn ${label}`}
          sx={{
            display: 'block',
            width: 104,
            height: 82,
            p: 0,
            cursor: 'zoom-in',
            border: '1px solid',
            borderColor: 'divider',
            borderRadius: 1,
            bgcolor: 'background.paper',
            overflow: 'hidden',
            flexShrink: 0,
          }}
        >
          <Box
            component="img"
            src={url}
            alt={label}
            sx={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        </Box>
      ) : error ? (
        <Alert severity="warning" sx={{ py: 0 }}>
          <Typography variant="caption">Không xem được ảnh riêng tư này.</Typography>
        </Alert>
      ) : (
        <Skeleton aria-label={`Đang tải ${label}`} variant="rounded" width={104} height={82} />
      )}
      <Dialog
        open={expanded && !!url}
        onClose={() => setExpanded(false)}
        maxWidth="md"
        fullWidth
        aria-labelledby={dialogTitle}
      >
        <DialogTitle id={dialogTitle}>
          <Stack
            direction="row"
            sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1 }}
          >
            <Typography variant="subtitle1">{label}</Typography>
            <IconButton aria-label="Đóng ảnh" onClick={() => setExpanded(false)}>
              <X size={20} />
            </IconButton>
          </Stack>
        </DialogTitle>
        <DialogContent
          dividers
          sx={{
            display: 'grid',
            placeItems: 'center',
            minHeight: 150,
            bgcolor: 'background.default',
          }}
        >
          {url && (
            <Box
              component="img"
              src={preview.uri || url}
              alt={label}
              sx={{ maxWidth: '100%', maxHeight: '80vh', objectFit: 'contain' }}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
