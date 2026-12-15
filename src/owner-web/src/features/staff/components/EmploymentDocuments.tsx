import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Chip,
  Divider,
  IconButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Stack,
  Typography,
} from '@mui/material';
import { Archive, ArrowDown, ArrowUp, FileText, MoreVertical, Trash2, Upload } from 'lucide-react';
import { PrivateEvidenceViewer } from '../../../components/common/PrivateEvidenceViewer';
import { ConfirmDialog } from '../../../components/common/PortalUI';
import { OwnerFeedback } from '../../../components/common/OwnerWorkspace';
import { useOwnerAction } from '../../../hooks/useOwnerWorkspace';
import { UserFeedbackError } from '../../../../../../packages/client-core/src/api';
import {
  salaryRateUnit,
  todayVietnam,
  type EmploymentDocument,
  type EmploymentPeriod,
} from '../staffContracts';

import {
  maxEmploymentFiles,
  maxBytes,
  employmentDocumentsPath,
  employmentFileError,
  uploadEmploymentFile,
  type PendingEmploymentFile,
} from './employmentDocumentApi';

export function EmploymentFilePicker({
  files,
  change,
  disabled = false,
  limit = maxEmploymentFiles,
  locked = false,
}: {
  files: PendingEmploymentFile[];
  change: (files: PendingEmploymentFile[]) => void;
  disabled?: boolean;
  limit?: number;
  locked?: boolean;
}) {
  const [error, setError] = useState('');
  function add(selected: File[]) {
    setError('');
    const next = [...files];
    for (const file of selected) {
      if (
        next.some(
          (item) =>
            item.file.name === file.name &&
            item.file.size === file.size &&
            item.file.lastModified === file.lastModified,
        )
      )
        continue;
      const ext = file.name.split('.').pop()?.toLowerCase();
      const mime =
        ext === 'pdf'
          ? 'application/pdf'
          : ext === 'png'
            ? 'image/png'
            : ['jpg', 'jpeg'].includes(ext ?? '')
              ? 'image/jpeg'
              : '';
      if (!mime || (file.type && file.type !== mime) || file.size <= 0 || file.size > maxBytes) {
        setError('Chỉ chọn ảnh JPG/PNG hoặc PDF hợp lệ, tối đa 10 MB mỗi tệp.');
        continue;
      }
      if (next.length >= limit) {
        setError('Chỉ được lưu tối đa 10 tài liệu đang sử dụng cho mỗi kỳ.');
        break;
      }
      next.push({ id: crypto.randomUUID(), file });
    }
    change(next);
  }
  function move(index: number, delta: number) {
    const next = [...files];
    const other = index + delta;
    if (other < 0 || other >= next.length) return;
    [next[index], next[other]] = [next[other]!, next[index]!];
    change(next);
  }
  return (
    <Stack spacing={1}>
      {!locked && (
        <Button
          component="label"
          variant="outlined"
          startIcon={<Upload size={16} />}
          disabled={disabled || files.length >= limit}
          sx={{ borderStyle: 'dashed', py: 1.5 }}
        >
          Chọn ảnh hoặc PDF hợp đồng
          <input
            hidden
            type="file"
            multiple
            accept=".jpg,.jpeg,.png,.pdf"
            aria-label="Chọn tài liệu hợp đồng"
            onChange={(e) => {
              add(Array.from(e.target.files ?? []));
              e.target.value = '';
            }}
          />
        </Button>
      )}
      {!locked && (
        <Typography variant="caption" color="text.secondary">
          Không bắt buộc · JPG, PNG, PDF · Tối đa 10 MB/tệp và 10 tệp/kỳ
        </Typography>
      )}
      {!!error && <Alert severity="error">{error}</Alert>}
      {files.map((item, index) => (
        <Stack
          key={item.id}
          spacing={1}
          sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 1 }}
        >
          <Stack direction="row" sx={{ alignItems: 'center' }} spacing={1}>
            <FileText size={18} />
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                {item.file.name}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {Math.ceil(item.file.size / 1024)} KB
              </Typography>
            </Box>
            {!locked && (
              <>
                <IconButton
                  size="small"
                  aria-label={`Đưa ${item.file.name} lên`}
                  disabled={disabled || index === 0}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUp size={16} />
                </IconButton>
                <IconButton
                  size="small"
                  aria-label={`Đưa ${item.file.name} xuống`}
                  disabled={disabled || index === files.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDown size={16} />
                </IconButton>
                <IconButton
                  size="small"
                  aria-label={`Bỏ ${item.file.name}`}
                  disabled={disabled}
                  onClick={() => change(files.filter((f) => f.id !== item.id))}
                >
                  <Trash2 size={16} />
                </IconButton>
              </>
            )}
          </Stack>
          <PrivateEvidenceViewer
            label={item.file.name}
            filename={item.file.name}
            fetchBlob={async () => item.file}
            expectedSize={item.file.size}
            cacheKey={item.id}
            showDownload={false}
            previewButtonLabel="Xem trước"
            disabled={disabled}
          />
        </Stack>
      ))}
    </Stack>
  );
}
export function EmploymentDocuments({
  staffId,
  fullName,
  period,
}: {
  staffId: string;
  fullName: string;
  period: EmploymentPeriod;
}) {
  const action = useOwnerAction();
  const cache = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [pending, setPending] = useState<PendingEmploymentFile[]>([]);
  const [uploadPlan, setUploadPlan] = useState<Array<{
    item: PendingEmploymentFile;
    order: number;
  }> | null>(null);
  const [archive, setArchive] = useState<EmploymentDocument | null>(null);
  const [documentMenu, setDocumentMenu] = useState<{
    anchor: HTMLElement;
    file: EmploymentDocument;
  } | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const all = [...(period.documents ?? [])].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id),
  );
  const active = all.filter((item) => item.status === 'Active');
  const archived = all.filter((item) => item.status === 'Archived');
  const editable =
    period.status === 'Active' && (!period.endDate || period.endDate >= todayVietnam());
  const path = employmentDocumentsPath(staffId, period.id);
  async function upload() {
    if (!editable || !pending.length) return;
    const plan =
      uploadPlan ??
      pending.map((item, index) => ({
        item,
        order: Math.max(-1, ...all.map((d) => d.sortOrder)) + index + 1,
      }));
    setUploadPlan(plan);
    const ok = await action.run(async () => {
      for (const entry of plan) {
        try {
          await uploadEmploymentFile(action.request, path, entry.item, entry.order);
        } catch (error) {
          throw new UserFeedbackError(employmentFileError(error));
        }
      }
    }, 'Đã lưu tài liệu hợp đồng.');
    if (ok) {
      setPending([]);
      setUploadPlan(null);
      setAdding(false);
    } else {
      void cache.invalidateQueries({ queryKey: ['owner-workspace'] });
    }
  }
  const date = (value: string | null) =>
    value ? value.split('-').reverse().join('/') : 'Không xác định thời hạn';
  const fileType = (contentType: EmploymentDocument['contentType']) =>
    contentType === 'application/pdf' ? 'PDF' : contentType === 'image/png' ? 'PNG' : 'JPG';
  return (
    <Stack spacing={1.25} sx={{ minWidth: 0 }}>
      <Stack
        direction="row"
        sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}
      >
        <Typography sx={{ fontWeight: 600, fontSize: 15 }}>
          Tài liệu hợp đồng ({active.length})
        </Typography>
        {editable && !adding && active.length < maxEmploymentFiles && (
          <Button size="small" aria-label="Thêm tài liệu" onClick={() => setAdding(true)}>
            + Thêm
          </Button>
        )}
      </Stack>
      <OwnerFeedback {...action} />
      {!active.length && (
        <Typography variant="body2" color="text.secondary">
          Chưa có tài liệu đính kèm.
        </Typography>
      )}
      {[...active, ...(showArchived ? archived : [])].map((file) => (
        <Stack
          key={file.id}
          spacing={0.75}
          sx={{
            minWidth: 0,
            border: 1,
            borderColor: 'divider',
            borderRadius: 1.5,
            p: 1.25,
          }}
        >
          <Stack direction="row" sx={{ alignItems: 'center', minWidth: 0 }} spacing={1.25}>
            <Box
              sx={{
                width: 36,
                height: 40,
                flexShrink: 0,
                display: 'grid',
                placeItems: 'center',
                borderRadius: 1,
                bgcolor: file.contentType === 'application/pdf' ? 'error.light' : 'primary.light',
                color: file.contentType === 'application/pdf' ? 'error.dark' : 'primary.dark',
              }}
            >
              <Stack spacing={0} sx={{ alignItems: 'center' }}>
                <FileText size={16} />
                <Typography sx={{ fontSize: 8, lineHeight: 1, fontWeight: 800 }}>
                  {fileType(file.contentType)}
                </Typography>
              </Stack>
            </Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography
                variant="body2"
                title={file.fileName}
                sx={{
                  fontWeight: 600,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {file.fileName}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {Math.ceil(file.fileSize / 1024)} KB ·{' '}
                {new Date(file.uploadedAt).toLocaleDateString('vi-VN')}
              </Typography>
            </Box>
            {file.status === 'Archived' ? (
              <Chip size="small" label="Đã ngừng sử dụng" />
            ) : (
              editable && (
                <IconButton
                  disabled={action.busy || !!uploadPlan}
                  aria-label={`Thao tác tài liệu ${file.fileName}`}
                  size="small"
                  aria-haspopup="menu"
                  aria-expanded={documentMenu?.file.id === file.id ? 'true' : undefined}
                  onClick={(event) => setDocumentMenu({ anchor: event.currentTarget, file })}
                >
                  <MoreVertical size={18} />
                </IconButton>
              )
            )}
          </Stack>
          <Divider />
          <PrivateEvidenceViewer
            label={file.fileName}
            filename={file.fileName}
            contentType={file.contentType}
            expectedSize={file.fileSize}
            cacheKey={`${staffId}:${period.id}:${file.id}`}
            fetchBlob={(signal) =>
              action.request<Blob>(
                `/api/v1/employment-documents/${encodeURIComponent(file.id)}/file`,
                { signal },
                'blob',
              )
            }
            previewButtonLabel="Xem & đối chiếu"
            compactActions
            errorMessage={employmentFileError}
            comparison={
              <Stack spacing={1.5} sx={{ p: 1 }}>
                <Typography variant="h6">Thông tin trên hệ thống</Typography>
                <Divider />
                {[
                  ['Nhân viên', fullName],
                  ['Số hợp đồng', period.contractNumber || 'Chưa cập nhật'],
                  ['Ngày bắt đầu', date(period.startDate)],
                  ['Ngày kết thúc', date(period.endDate)],
                  [
                    'Mức lương',
                    period.baseRate == null
                      ? 'Chưa thiết lập'
                      : `${period.baseRate.toLocaleString('vi-VN')} ${salaryRateUnit(period.salaryType)}`,
                  ],
                ].map(([label, value]) => (
                  <Box key={label}>
                    <Typography variant="caption" color="text.secondary">
                      {label}
                    </Typography>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {value}
                    </Typography>
                  </Box>
                ))}
                <Typography variant="caption" color="text.secondary">
                  Đối chiếu thủ công với tài liệu đã ký. Tệp không tự thay đổi thông tin hợp đồng.
                </Typography>
              </Stack>
            }
          />
        </Stack>
      ))}
      <Menu
        anchorEl={documentMenu?.anchor ?? null}
        open={!!documentMenu}
        onClose={() => setDocumentMenu(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        <MenuItem
          onClick={() => {
            if (documentMenu) setArchive(documentMenu.file);
            setDocumentMenu(null);
          }}
        >
          <ListItemIcon>
            <Archive size={16} />
          </ListItemIcon>
          <ListItemText>Ngừng sử dụng</ListItemText>
        </MenuItem>
      </Menu>
      {!!archived.length && (
        <Button size="small" onClick={() => setShowArchived((v) => !v)}>
          {showArchived ? 'Ẩn' : 'Xem'} tài liệu đã ngừng sử dụng ({archived.length})
        </Button>
      )}
      {adding && (
        <Stack spacing={1}>
          <EmploymentFilePicker
            files={pending}
            change={setPending}
            disabled={action.busy}
            locked={!!uploadPlan}
            limit={Math.max(0, maxEmploymentFiles - active.length)}
          />
          <Stack direction="row" sx={{ justifyContent: 'flex-end' }}>
            <Button
              disabled={action.busy}
              onClick={() => {
                setAdding(false);
                setPending([]);
                setUploadPlan(null);
              }}
            >
              Đóng
            </Button>
            <Button
              variant="contained"
              disabled={action.busy || !pending.length || !editable}
              onClick={() => void upload()}
            >
              {uploadPlan ? 'Thử tải lại' : 'Lưu tài liệu'}
            </Button>
          </Stack>
          {uploadPlan && (
            <Typography variant="caption" color="text.secondary">
              Nếu một số tệp đã được lưu, thử lại sẽ không tạo bản trùng.
            </Typography>
          )}
        </Stack>
      )}
      {!editable && (
        <Typography variant="caption" color="text.secondary">
          Kỳ hợp đồng đã kết thúc; tài liệu chỉ dùng để tra cứu.
        </Typography>
      )}
      <ConfirmDialog
        title="Ngừng sử dụng tài liệu?"
        open={!!archive}
        busy={action.busy}
        error={action.error}
        onClose={() => setArchive(null)}
        onConfirm={() => {
          if (archive)
            void action
              .run(
                () =>
                  action.request(path + '/' + encodeURIComponent(archive.id), { method: 'DELETE' }),
                'Đã lưu lịch sử tài liệu.',
              )
              .then((ok) => {
                if (ok) setArchive(null);
              });
        }}
      >
        Tài liệu sẽ không còn hiển thị với Staff. Owner vẫn có thể xem lại bản lưu.
      </ConfirmDialog>
    </Stack>
  );
}
