import { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Divider,
  FormControlLabel,
  LinearProgress,
  Stack,
  Typography,
} from '@mui/material';
import { TextField } from '../../../components/common/ValidatedForm';
import { usePrivateImage } from '../../../components/common/usePrivateImage';
import {
  residenceAction,
  residenceAlert,
  residenceError,
  residenceStatus,
  type ResidenceClient,
  type ResidenceTask,
} from '../../../../../../packages/client-core/src/residence';
import { useResidenceRecord } from '../../../../../../packages/client-core/src/useResidenceRecord';
import { formatInstant } from '../../../../../../packages/client-core/src/localization';
import { displayContractDate } from '../../../../../../packages/client-core/src/contracts';
export function OwnerResidenceRecord({
  api,
  contractId,
  residentId,
  listRecord,
  onSaved,
  onBusyChange,
}: {
  api: ResidenceClient;
  contractId: string;
  residentId: string;
  listRecord?: ResidenceTask;
  onSaved?: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const record = useResidenceRecord(api, contractId, residentId);
  useEffect(() => {
    onBusyChange?.(record.busy);
  }, [record.busy, onBusyChange]);
  const mutate = (write: () => Promise<ResidenceTask>, message: string) =>
    record.mutate(async () => {
      const saved = await write();
      onSaved?.();
      return saved;
    }, message);
  const reload = record.reload;
  useEffect(() => {
    if (listRecord) void reload();
  }, [listRecord, reload]);
  const { task } = record;
  const [note, setNote] = useState(''),
    [validation, setValidation] = useState('');
  async function confirm() {
    if (
      !task ||
      task.status !== 'Completed' ||
      !task.hasEvidence ||
      task.ownerConfirmed ||
      record.busy ||
      record.loading ||
      record.review
    )
      return;
    if (!note.trim() || note.trim().length > 1000) {
      setValidation('Nhập ghi chú xác nhận từ 1 đến 1.000 ký tự.');
      return;
    }
    setValidation('');
    if (await mutate(() => api.confirm(task, note), 'Đã xác nhận kết quả trong BHOME.'))
      setNote('');
  }
  return (
    <Box sx={{ p: { xs: 2, sm: 3 } }}>
      <Stack spacing={2}>
        {record.loading && <LinearProgress />}
        {!!record.error && <Alert severity="error">{record.error}</Alert>}
        {!!record.notice && <Alert severity="success">{record.notice}</Alert>}
        {(record.error || record.review) && (
          <Button
            sx={{ alignSelf: 'flex-start' }}
            disabled={record.loading || record.busy}
            onClick={() => void record.reload()}
          >
            Tải lại hồ sơ
          </Button>
        )}
        {record.review && (
          <Alert
            severity="warning"
            action={
              <Button disabled={record.loading || !!record.error} onClick={record.acknowledge}>
                Đã đối chiếu
              </Button>
            }
          >
            Tải lại và đối chiếu dữ liệu trước khi gửi tiếp.
          </Alert>
        )}
        {task && (
          <>
            <Typography variant="subtitle2" color="text.secondary">
              Thông tin khách thuê
            </Typography>
            <Typography variant="h6">
              Phòng {task.roomNumber} · {task.residentLabel}
            </Typography>
            <Typography variant="body2">
              {task.locationName ?? listRecord?.locationName ?? 'Cơ sở'} · Phòng {task.roomNumber}
            </Typography>
            <Typography>
              {task.residentRole === 'Representative' ? 'Người đại diện' : 'Người ở cùng'} ·{' '}
              {residenceStatus[task.status] ?? 'Chưa rõ trạng thái'}
            </Typography>
            <Divider />
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
              Thông tin đăng ký tạm trú
            </Typography>
            <Typography>
              {task.registrationRequired === false
                ? 'Không thuộc diện đăng ký'
                : 'Thuộc diện phải đăng ký'}
            </Typography>
            <Typography>
              Bắt đầu cư trú: {displayContractDate(task.residenceFrom)}
              {task.actualResidenceFrom
                ? ` · Thực tế: ${displayContractDate(task.actualResidenceFrom)}`
                : ''}
            </Typography>
            {task.resultAt && <Typography>Có kết quả: {formatInstant(task.resultAt)}</Typography>}
            {task.registrationExpiresOn && (
              <Typography>
                Hết hạn tạm trú: {displayContractDate(task.registrationExpiresOn)}
              </Typography>
            )}
            {!!residenceAlert(task) && <Alert severity="warning">{residenceAlert(task)}</Alert>}
            <Typography>
              {task.householdCompleted
                ? 'Tất cả thành viên thuộc diện đăng ký đã được Owner xác nhận.'
                : 'Còn thành viên thuộc diện đăng ký chưa hoàn thành.'}
            </Typography>
            <Typography>
              {task.ownerConfirmed
                ? 'Owner đã xác nhận'
                : task.status === 'Completed'
                  ? 'Chờ Owner xác nhận'
                  : 'Chưa có kết quả để xác nhận'}
            </Typography>
            {task.ownerConfirmedAt && (
              <Typography>Xác nhận lúc: {formatInstant(task.ownerConfirmedAt)}</Typography>
            )}
            {task.registrationDeadline && (
              <Typography>Hạn đăng ký: {displayContractDate(task.registrationDeadline)}</Typography>
            )}
            <Divider />
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
              Minh chứng
            </Typography>
            {!task.hasEvidence ? (
              <Typography>Chưa có ảnh minh chứng</Typography>
            ) : task.evidence?.length ? (
              <Stack direction="row" useFlexGap sx={{ flexWrap: 'wrap', gap: 2 }}>
                {task.evidence.map((item, index) => (
                  <EvidencePreview
                    key={item.id}
                    api={api}
                    task={task}
                    evidenceId={item.id}
                    index={index}
                    revision={record.revision}
                  />
                ))}
              </Stack>
            ) : (
              <LegacyEvidencePreview api={api} task={task} revision={record.revision} />
            )}
            <Divider />
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
              Thao tác nghiệp vụ
            </Typography>
            <ResidenceSettings
              key={task.reference}
              task={task}
              api={api}
              disabled={record.busy || record.review || record.loading}
              mutate={mutate}
            />
            {task.trackingActive && !task.accommodationConfirmed && (
              <AccommodationConfirmation
                task={task}
                api={api}
                disabled={record.busy || record.review || record.loading}
                mutate={mutate}
              />
            )}
            {task.accommodationConfirmed && (
              <Typography>Đã ghi nhận xác nhận chỗ ở trên kênh chính thức.</Typography>
            )}
            {task.status === 'Completed' && task.hasEvidence && !task.ownerConfirmed && (
              <>
                <TextField
                  label="Ghi chú xác nhận"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  multiline
                  minRows={2}
                  disabled={record.busy || record.review || record.loading}
                  slotProps={{ htmlInput: { maxLength: 1000 } }}
                />
                {!!validation && <Alert severity="error">{validation}</Alert>}
                <Button
                  variant="contained"
                  disabled={record.busy || record.review || record.loading}
                  onClick={() => void confirm()}
                >
                  Xác nhận kết quả trong BHOME
                </Button>
              </>
            )}
            {!!task.history.length && (
              <>
                <Typography variant="subtitle1">Lịch sử cập nhật</Typography>
                {[...task.history].reverse().map((entry, index) => (
                  <Typography key={index} variant="body2">
                    {residenceAction[entry.action] ?? 'Cập nhật hồ sơ'} ·{' '}
                    {formatInstant(entry.occurredAt)}
                    {entry.note ? ` · ${entry.note}` : ''}
                  </Typography>
                ))}
              </>
            )}
          </>
        )}
      </Stack>
    </Box>
  );
}

function EvidencePreview({
  api,
  task,
  evidenceId,
  index,
  revision,
}: {
  api: ResidenceClient;
  task: ResidenceTask;
  evidenceId: string;
  index: number;
  revision: number;
}) {
  const [retry, setRetry] = useState(0);
  const image = usePrivateImage(
    api,
    `${task.contractId}:${task.residentId}:${evidenceId}:${revision}:${retry}`,
    (signal) => api.evidenceImage(task, evidenceId, signal, 'preview'),
  );
  if (image.error)
    return (
      <Alert
        severity="warning"
        action={<Button onClick={() => setRetry((value) => value + 1)}>Tải lại</Button>}
      >
        Ảnh {index + 1}: {residenceError(image.error)}
      </Alert>
    );
  if (!image.uri)
    return (
      <Box sx={{ width: 180, height: 120, display: 'grid', placeItems: 'center' }}>
        <LinearProgress sx={{ width: '100%' }} />
      </Box>
    );
  return (
    <a href={image.uri} target="_blank" rel="noreferrer">
      <img
        src={image.uri}
        alt={`Ảnh minh chứng tạm trú ${index + 1}`}
        style={{
          width: 180,
          height: 150,
          objectFit: 'contain',
          borderRadius: 8,
          background: '#f5f7fb',
        }}
      />
    </a>
  );
}

function LegacyEvidencePreview({
  api,
  task,
  revision,
}: {
  api: ResidenceClient;
  task: ResidenceTask;
  revision: number;
}) {
  const [retry, setRetry] = useState(0);
  const image = usePrivateImage(
    api,
    `${task.contractId}:${task.residentId}:${revision}:${retry}:legacy`,
    (signal) => api.image(task, signal, 'preview'),
  );
  if (image.error)
    return (
      <Alert
        severity="warning"
        action={<Button onClick={() => setRetry((value) => value + 1)}>Tải lại</Button>}
      >
        {residenceError(image.error)}
      </Alert>
    );
  if (!image.uri) return <LinearProgress />;
  return (
    <a href={image.uri} target="_blank" rel="noreferrer">
      <img
        src={image.uri}
        alt="Ảnh minh chứng tạm trú"
        style={{ maxWidth: '100%', maxHeight: 320, objectFit: 'contain' }}
      />
    </a>
  );
}

function ResidenceSettings({
  task,
  api,
  disabled,
  mutate,
}: {
  task: ResidenceTask;
  api: ResidenceClient;
  disabled: boolean;
  mutate: (write: () => Promise<ResidenceTask>, message: string) => Promise<boolean>;
}) {
  const [required, setRequired] = useState(task.registrationRequired !== false);
  const [expires, setExpires] = useState(task.registrationExpiresOn ?? '');
  const [reason, setReason] = useState('');
  return (
    <Stack spacing={1} component="details">
      <Typography component="summary" sx={{ cursor: 'pointer', py: 1 }}>
        Cập nhật diện đăng ký và thời hạn
      </Typography>
      <FormControlLabel
        label="Thành viên thuộc diện phải đăng ký"
        control={
          <Checkbox
            checked={required}
            disabled={disabled}
            onChange={(_, value) => setRequired(value)}
          />
        }
      />
      <TextField
        type="date"
        label="Ngày hết hạn tạm trú"
        value={expires}
        onChange={(e) => setExpires(e.target.value)}
        disabled={disabled}
        slotProps={{ inputLabel: { shrink: true } }}
      />
      <Typography variant="caption">
        Cảnh báo từ 15 ngày trước ngày hết hạn. Owner ghi nhận diện đăng ký theo hồ sơ thực tế.
      </Typography>
      <TextField
        label="Lý do cập nhật"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        disabled={disabled}
        slotProps={{ htmlInput: { maxLength: 1000 } }}
      />
      <Button
        disabled={disabled || !reason.trim()}
        onClick={() =>
          void mutate(
            () => api.configure(task, required, expires || null, reason),
            'Đã cập nhật theo dõi tạm trú.',
          )
        }
      >
        Lưu theo dõi
      </Button>
    </Stack>
  );
}

function AccommodationConfirmation({
  task,
  api,
  disabled,
  mutate,
}: {
  task: ResidenceTask;
  api: ResidenceClient;
  disabled: boolean;
  mutate: (write: () => Promise<ResidenceTask>, message: string) => Promise<boolean>;
}) {
  const [note, setNote] = useState('');
  const [deadline, setDeadline] = useState('');
  return (
    <Stack spacing={1}>
      <TextField
        label="Ghi chú xác nhận chỗ ở trên kênh chính thức"
        value={note}
        onChange={(event) => setNote(event.target.value)}
        disabled={disabled}
        slotProps={{ htmlInput: { maxLength: 1000 } }}
      />
      <TextField
        type="date"
        label="Hạn đăng ký nếu đã xác định"
        value={deadline}
        onChange={(event) => setDeadline(event.target.value)}
        disabled={disabled}
        slotProps={{ inputLabel: { shrink: true } }}
      />
      <Button
        disabled={disabled || !note.trim()}
        onClick={() =>
          void mutate(
            () => api.confirmAccommodation(task, note, deadline || null),
            'Đã ghi nhận xác nhận chỗ ở.',
          )
        }
      >
        Ghi nhận xác nhận chỗ ở
      </Button>
    </Stack>
  );
}
