import { TextField } from '../../components/common/ValidatedForm';
import { useRef, useState, type ReactNode } from 'react';
import { Alert, MenuItem, Stack, Typography } from '@mui/material';
import { ValidatedInput } from '../../components/common/ValidatedForm';
import { LocalSamplePhotoButton } from '../../components/common/LocalSamplePhotoButton';
import { ConfirmDialog } from '../../components/common/PortalUI';
import { MoneyField } from '../../components/common/MoneyField';
import { useOwnerAction } from '../../hooks/useOwnerWorkspace';
import { guid, mutationKeys, vnd } from '../../../../../packages/client-core/src/contracts';
import { vietnamInstant } from '../tasks/taskContracts';
import { IncidentReferenceField, type IncidentReferenceScope } from './IncidentReferenceField';
export interface CommandField {
  name: string;
  label: string;
  type?: 'text' | 'money' | 'guid' | 'instant' | 'asset' | 'incident' | 'staff' | 'select';
  incidentScope?: IncidentReferenceScope;
  options?: Array<{ id: string; label: string }>;
  optional?: boolean;
  visibleWhen?: { field: string; value: string };
  maxLength?: number;
  future?: boolean;
  maxMoney?: number;
}
export interface IncidentCommand {
  title: string;
  path: string;
  version: number;
  fields: CommandField[];
  extra?: Record<string, unknown>;
  initialValues?: Record<string, string>;
  source?: ReactNode;
  onSaved?: () => void;
  directEvidence?: { incidentId: string; existingIds: string[] };
}
function futureDeadline(value: unknown) {
  return Date.parse(String(value)) > Date.now();
}
export function IncidentCommandDialog({
  command: c,
  close,
}: {
  command: IncidentCommand;
  close: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>(() => ({
    assetStatus: '0',
    ...(c.initialValues ?? {}),
  }));
  const [validation, setValidation] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [keys] = useState(() => mutationKeys(() => crypto.randomUUID()));
  const uploaded = useRef(new Map<string, string>());
  const pendingBodies = useRef(new Map<string, Record<string, unknown>>());
  const action = useOwnerAction();
  const visibleFields = c.fields.filter(
    (field) => !field.visibleWhen || values[field.visibleWhen.field] === field.visibleWhen.value,
  );
  async function save() {
    try {
      const body: Record<string, unknown> = { version: c.version, ...c.extra };
      for (const f of visibleFields) {
        const value = values[f.name]?.trim() ?? '';
        if (!value && !f.optional) throw new Error(`Nhập ${f.label.toLocaleLowerCase('vi-VN')}.`);
        if (value && f.maxLength && value.length > f.maxLength)
          throw new Error(`${f.label}: tối đa ${f.maxLength} ký tự.`);
        body[f.name] = !value
          ? null
          : f.type === 'guid' || f.type === 'incident' || f.type === 'staff'
            ? guid(value)
            : f.type === 'money'
              ? vnd(value)
              : f.type === 'instant'
                ? vietnamInstant(value)
                : f.type === 'asset'
                  ? Number(value)
                  : value;
        if (value && f.type === 'instant' && f.future && !futureDeadline(body[f.name]))
          throw new Error('Hạn hoàn thành mới phải ở tương lai.');
        if (
          value &&
          f.type === 'money' &&
          f.maxMoney != null &&
          (!Number.isSafeInteger(f.maxMoney) || BigInt(String(body[f.name])) > BigInt(f.maxMoney))
        )
          throw new Error('Chi phí thực tế không được vượt hạn mức chi phí đã duyệt.');
      }
      const direct = c.directEvidence;
      if (direct) {
        if (!files.length && !direct.existingIds.length)
          throw new Error('Cần ít nhất một ảnh kết quả xử lý.');
        if (files.length + direct.existingIds.length > 5)
          throw new Error('Tối đa 5 ảnh kết quả xử lý.');
        if (
          files.some(
            (file) => file.size > 5_000_000 || !['image/png', 'image/jpeg'].includes(file.type),
          )
        )
          throw new Error('Chọn ảnh PNG/JPEG không quá 5 MB.');
      }
      setValidation('');
      if (
        await action.run(async () => {
          if (direct) {
            const evidenceIds = [...direct.existingIds];
            for (const file of files) {
              const bytes = await file.arrayBuffer();
              const fingerprint = Array.from(
                new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
                (byte) => byte.toString(16).padStart(2, '0'),
              ).join('');
              let id = uploaded.current.get(fingerprint);
              if (!id) {
                const result = await action.request<{ resourceId: string }>(
                  `/api/v1/incidents/${direct.incidentId}/evidence?kind=Direct`,
                  {
                    method: 'PUT',
                    headers: {
                      'Content-Type': file.type,
                      'Idempotency-Key': keys.get('direct', fingerprint),
                    },
                    body: bytes,
                  },
                );
                id = result.resourceId;
                if (!id) throw new Error('Máy chủ chưa xác nhận ảnh đã tải.');
                uploaded.current.set(fingerprint, id);
                keys.confirmed('direct', fingerprint);
              }
              if (!evidenceIds.includes(id)) evidenceIds.push(id);
            }
            body.evidenceIds = evidenceIds;
            // Each upload increments Incident.version. Reuse the frozen body on an uncertain POST response.
            const fingerprint = JSON.stringify(body);
            let submission = pendingBodies.current.get(fingerprint);
            if (!submission) {
              const expectedVersion = c.version + uploaded.current.size;
              if (uploaded.current.size) {
                const latest = await action.request<{ version: number }>(
                  `/api/v1/incidents/${direct.incidentId}`,
                );
                if (latest.version !== expectedVersion)
                  throw new Error(
                    'Sự cố đã thay đổi. Vui lòng mở lại để kiểm tra trước khi xác nhận.',
                  );
              }
              submission = { ...body, version: expectedVersion };
              pendingBodies.current.set(fingerprint, submission);
            }
            return action.command(c.path, 'POST', submission);
          }
          return action.command(c.path, 'POST', body);
        })
      ) {
        close();
        c.onSaved?.();
      }
    } catch (e) {
      setValidation((e as Error).message);
    }
  }
  return (
    <ConfirmDialog
      open
      title={c.title}
      busy={action.busy}
      error={validation || action.error}
      onClose={close}
      onConfirm={() => void save()}
    >
      <Stack spacing={1.5} sx={{ pt: 1 }}>
        {c.source}
        {c.fields.some((field) => field.name === 'assetStatus' && field.options) &&
          values.assetStatus === '3' && (
            <Alert severity="warning">
              Tài sản sẽ tự động được loại khỏi danh mục đang sử dụng và checklist bàn giao. Staff
              không cần xác nhận lại. Không thay đổi biên bản đã ký.
            </Alert>
          )}
        {visibleFields.map((f) =>
          f.type === 'incident' && f.incidentScope ? (
            <IncidentReferenceField
              key={f.name}
              scope={f.incidentScope}
              disabled={action.busy}
              change={(id) => setValues((v) => ({ ...v, [f.name]: id }))}
            />
          ) : f.type === 'money' ? (
            <MoneyField
              key={f.name}
              required={!f.optional}
              label={f.label}
              value={values[f.name] ?? ''}
              disabled={action.busy}
              maxRawLength={18}
              onValueChange={(raw) => setValues((v) => ({ ...v, [f.name]: raw }))}
            />
          ) : (
            <TextField
              key={f.name}
              required={!f.optional}
              label={f.label}
              value={values[f.name] ?? ''}
              disabled={action.busy}
              select={f.type === 'asset' || f.type === 'staff' || f.type === 'select'}
              type={f.type === 'instant' ? 'datetime-local' : 'text'}
              slotProps={{
                inputLabel: { shrink: true },
                htmlInput: { maxLength: f.maxLength ?? 4000 },
              }}
              onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
            >
              {f.type === 'asset' &&
                !f.options && [
                  <MenuItem key="0" value="0">
                    Hoạt động
                  </MenuItem>,
                  <MenuItem key="1" value="1">
                    Cần sửa
                  </MenuItem>,
                  <MenuItem key="3" value="3">
                    Ngừng sử dụng
                  </MenuItem>,
                ]}
              {(f.type === 'staff' || f.type === 'select' || f.type === 'asset') &&
                (f.options ?? []).map((option) => (
                  <MenuItem key={option.id} value={option.id}>
                    {option.label}
                  </MenuItem>
                ))}
            </TextField>
          ),
        )}
        {c.directEvidence && (
          <Stack spacing={0.75}>
            <Typography variant="subtitle2">Ảnh kết quả xử lý (bắt buộc)</Typography>
            {!!c.directEvidence.existingIds.length && (
              <Alert severity="info">
                {c.directEvidence.existingIds.length} ảnh chưa được gắn vào kết quả xử lý sẽ được sử
                dụng.
              </Alert>
            )}
            <ValidatedInput
              aria-label="Ảnh kết quả xử lý trực tiếp"
              type="file"
              accept="image/png,image/jpeg"
              multiple
              disabled={action.busy}
              onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
            />
            <LocalSamplePhotoButton
              disabled={action.busy || files.length + c.directEvidence.existingIds.length >= 5}
              onSelect={(file) => setFiles((previous) => [...previous, file])}
            />
            <Typography variant="caption" color="text.secondary">
              PNG/JPEG · tối đa 5 ảnh, 5 MB/ảnh. {files.length} ảnh mới đã chọn.
            </Typography>
          </Stack>
        )}
      </Stack>
    </ConfirmDialog>
  );
}
