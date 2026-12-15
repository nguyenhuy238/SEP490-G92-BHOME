import { useRef, useState } from 'react';
import {
  Alert,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import type { Field, Kind } from './templateApi';

const labels = {
  Required: 'Thiết yếu',
  Conditional: 'Có điều kiện',
  Optional: 'Tùy chọn',
  Internal: 'Nội bộ',
};

export function TemplateVariableLibrary({
  kind,
  load,
  onInsert,
  onOpen,
  disabled,
}: {
  kind: Kind;
  load: (kind: Kind) => Promise<Field[]>;
  onInsert?: (token: string) => void;
  onOpen?: () => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [fields, setFields] = useState<Field[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const requestVersion = useRef(0);
  const classification = (field: Field) =>
    field.classification ?? (field.requiredInTemplate ? 'Required' : 'Optional');
  async function fetchFields() {
    const version = ++requestVersion.current;
    setBusy(true);
    setError('');
    setNotice('');
    setFields([]);
    try {
      const result = await load(kind);
      if (requestVersion.current === version) setFields(result);
    } catch {
      if (requestVersion.current === version)
        setError('Không tải được danh sách biến. Vui lòng thử lại.');
    } finally {
      if (requestVersion.current === version) setBusy(false);
    }
  }
  function show() {
    onOpen?.();
    setQuery('');
    setFilter('all');
    setOpen(true);
    void fetchFields();
  }
  function close() {
    requestVersion.current++;
    setOpen(false);
  }
  async function copy(field: Field) {
    try {
      await navigator.clipboard.writeText(field.example ?? '{{' + field.key + '}}');
      setNotice('Đã sao chép biến ' + field.key);
    } catch {
      setNotice('Không thể sao chép tự động. Hãy chọn và sao chép nội dung biến.');
    }
  }
  const visible = fields.filter(
    (f) =>
      classification(f) !== 'Internal' &&
      (!onInsert || f.usableInConfiguration === true) &&
      (filter === 'all' || classification(f) === filter) &&
      [f.key, f.meaning, f.group ?? '']
        .join(' ')
        .toLocaleLowerCase('vi')
        .includes(query.trim().toLocaleLowerCase('vi')),
  );
  return (
    <>
      <Button disabled={disabled} onClick={show}>
        {onInsert ? 'Chèn biến điều khoản' : 'Thư viện biến dữ liệu'}
      </Button>
      <Dialog open={open} onClose={close} fullWidth maxWidth="md">
        <DialogTitle>Thư viện biến – {kind === 'Main' ? 'Thuê chính thức' : 'Giữ chỗ'}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2}>
            <Typography color="text.secondary" variant="body2">
              {onInsert
                ? 'Chỉ hiển thị biến được Backend hỗ trợ trong điều khoản cấu hình.'
                : 'Chèn biến vào Word. Có thể dùng biến tổng hợp thay cho các biến thành phần; dữ liệu lấy từ hợp đồng đã chốt.'}
            </Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
              <TextField
                size="small"
                fullWidth
                label="Tìm biến"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <TextField
                size="small"
                select
                label="Phân loại"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                sx={{ minWidth: 150 }}
              >
                <MenuItem value="all">Tất cả</MenuItem>
                {Object.entries(labels)
                  .filter(([key]) => key !== 'Internal')
                  .map(([key, value]) => (
                    <MenuItem key={key} value={key}>
                      {value}
                    </MenuItem>
                  ))}
              </TextField>
            </Stack>
            {busy && <LinearProgress />}
            {error && (
              <Alert
                severity="error"
                action={
                  <Button disabled={disabled} onClick={() => void fetchFields()}>
                    Thử lại
                  </Button>
                }
              >
                {error}
              </Alert>
            )}
            {notice && <Alert severity="info">{notice}</Alert>}
            {!busy && !error && visible.length === 0 && (
              <Typography>Không có biến phù hợp.</Typography>
            )}
            {visible.map((f) => (
              <Stack
                key={f.key}
                spacing={0.5}
                sx={{ borderBottom: 1, borderColor: 'divider', pb: 1.5 }}
              >
                <Stack
                  direction="row"
                  sx={{ alignItems: 'center', justifyContent: 'space-between' }}
                  spacing={1}
                >
                  <Typography sx={{ fontWeight: 600 }}>{f.meaning}</Typography>
                  <Chip size="small" label={labels[classification(f)]} />
                </Stack>
                <Stack
                  direction="row"
                  sx={{ alignItems: 'center', justifyContent: 'space-between' }}
                  spacing={1}
                >
                  <Typography component="code" sx={{ overflowWrap: 'anywhere' }}>
                    {f.example ?? '{{' + f.key + '}}'}
                  </Typography>
                  <Button size="small" disabled={disabled} onClick={() => void copy(f)}>
                    Sao chép
                  </Button>
                  {onInsert && (
                    <Button
                      size="small"
                      disabled={disabled}
                      onClick={() => {
                        onInsert(f.example ?? '{{' + f.key + '}}');
                        close();
                      }}
                    >
                      Chèn
                    </Button>
                  )}
                </Stack>
                {f.group && <Typography variant="caption">{f.group}</Typography>}
                {!!f.covers?.length && (
                  <Typography variant="body2" color="text.secondary">
                    Thay thế: {f.covers.join(', ')}
                  </Typography>
                )}
                {f.requiredCondition && (
                  <Typography variant="caption" color="text.secondary">
                    {f.requiredCondition}
                  </Typography>
                )}
              </Stack>
            ))}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={close}>Đóng</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
