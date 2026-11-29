import { usePrivateImage } from '../../components/common/usePrivateImage';
import { Box, CircularProgress, Typography } from '@mui/material';
import { useMeterApi } from '../meters/useMeterApi';

// Evidence is served behind Owner auth, so a plain <img src> cannot load it.
// Fetch the bytes with the session and render them through an object URL.
export function IncidentEvidencePreview({ path, alt }: { path: string; alt: string }) {
  const { request } = useMeterApi();
  const variantPath = path + (path.includes('?') ? '&' : '?') + 'variant=preview';
  const { uri: url, error } = usePrivateImage(request, variantPath, (signal) =>
    request<Blob>(variantPath, { signal }, 'blob'),
  );
  if (error)
    return (
      <Typography variant="caption" color="error">
        Không tải được ảnh xem trước.
      </Typography>
    );
  if (!url) return <CircularProgress size={24} aria-label="Đang tải ảnh bằng chứng" />;
  return (
    <Box
      component="a"
      href={url}
      target="_blank"
      rel="noopener"
      sx={{ display: 'inline-block', lineHeight: 0 }}
    >
      <Box
        component="img"
        src={url}
        alt={alt}
        sx={{
          width: 160,
          height: 160,
          objectFit: 'cover',
          borderRadius: 1,
          border: 1,
          borderColor: 'divider',
        }}
      />
    </Box>
  );
}
