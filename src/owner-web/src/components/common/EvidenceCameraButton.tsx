import { useEffect, useId, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
} from '@mui/material';

type Photo = { file: File; preview: string };

function CameraDialog({
  label,
  onClose,
  onCapture,
}: {
  label: string;
  onClose: () => void;
  onCapture: (file: File) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const titleId = useId();
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (photo) return;
    let video: HTMLVideoElement | null = null;
    let cancelled = false;
    let stream: MediaStream | undefined;

    async function start() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('unsupported-camera');
        }
        const acquired = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' } },
        });
        video = videoRef.current;
        if (cancelled || !video) {
          acquired.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = acquired;
        video.srcObject = stream;
      } catch (cause) {
        if (cancelled) return;
        const name =
          typeof cause === 'object' && cause !== null && 'name' in cause ? cause.name : '';
        setError(
          !navigator.mediaDevices?.getUserMedia
            ? 'Trình duyệt không hỗ trợ camera tại địa chỉ này. Hãy dùng HTTPS hoặc localhost, hoặc tải ảnh có sẵn.'
            : name === 'NotAllowedError' || name === 'SecurityError'
              ? 'Chưa được cấp quyền camera. Hãy cho phép camera trong cài đặt trình duyệt rồi thử lại.'
              : name === 'NotFoundError'
                ? 'Không tìm thấy camera. Bạn vẫn có thể tải ảnh có sẵn.'
                : 'Không mở được camera. Kiểm tra camera có đang được ứng dụng khác sử dụng không rồi thử lại.',
        );
      }
    }

    void start();
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((track) => track.stop());
      if (video) video.srcObject = null;
    };
  }, [attempt, photo]);

  const retry = () => {
    setReady(false);
    setError('');
    setPhoto(null);
    setAttempt((value) => value + 1);
  };

  const capture = () => {
    const video = videoRef.current;
    if (!ready || !video?.videoWidth || !video.videoHeight) return;
    try {
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 1600 / Math.max(video.videoWidth, video.videoHeight));
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('canvas-unavailable');
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const preview = canvas.toDataURL('image/jpeg', 0.85);
      const prefix = 'data:image/jpeg;base64,';
      if (!preview.startsWith(prefix)) throw new Error('jpeg-unavailable');
      const bytes = Uint8Array.from(atob(preview.slice(prefix.length)), (char) =>
        char.charCodeAt(0),
      );
      if (!bytes.length || bytes.length > 5 * 1024 * 1024) throw new Error('invalid-photo-size');
      const file = new File([bytes], `camera-${Date.now()}.jpg`, { type: 'image/jpeg' });
      setPhoto({ file, preview });
      setReady(false);
      setError('');
    } catch {
      setError('Không thể lưu ảnh vừa chụp. Hãy thử lại hoặc tải ảnh có sẵn.');
    }
  };

  return (
    <Dialog open fullWidth maxWidth="sm" onClose={onClose} aria-labelledby={titleId}>
      <DialogTitle id={titleId}>Chụp ảnh bằng chứng · {label}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={1.5}>
          {error && <Alert severity="warning">{error}</Alert>}
          {photo ? (
            <Box
              component="img"
              src={photo.preview}
              alt="Ảnh vừa chụp"
              sx={{
                width: '100%',
                maxHeight: '55vh',
                objectFit: 'contain',
                bgcolor: 'black',
                borderRadius: 1,
              }}
            />
          ) : (
            <>
              {!ready && !error && <Typography color="text.secondary">Đang mở camera…</Typography>}
              <Box
                component="video"
                ref={videoRef}
                autoPlay
                playsInline
                muted
                aria-label="Camera trực tiếp"
                onCanPlay={() => setReady(true)}
                sx={{ width: '100%', maxHeight: '55vh', bgcolor: 'black', borderRadius: 1 }}
              />
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Hủy chụp</Button>
        {photo ? (
          <>
            <Button onClick={retry}>Chụp lại</Button>
            <Button variant="contained" onClick={() => onCapture(photo.file)}>
              Sử dụng ảnh
            </Button>
          </>
        ) : (
          <>
            {error && <Button onClick={retry}>Thử lại camera</Button>}
            <Button variant="contained" disabled={!ready || !!error} onClick={capture}>
              Chụp ảnh
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}

export function EvidenceCameraButton({
  label,
  disabled,
  onSelect,
}: {
  label: string;
  disabled: boolean;
  onSelect: (file: File) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        size="small"
        variant="outlined"
        disabled={disabled}
        aria-label={`Chụp ảnh · ${label}`}
        sx={{ alignSelf: 'flex-start' }}
        onClick={() => setOpen(true)}
      >
        Chụp ảnh
      </Button>
      {open && !disabled && (
        <CameraDialog
          label={label}
          onClose={() => setOpen(false)}
          onCapture={(file) => {
            setOpen(false);
            onSelect(file);
          }}
        />
      )}
    </>
  );
}
