import { TextField, ValidatedForm } from '../../../components/common/ValidatedForm';
import { useRef, useState } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  Typography,
} from '@mui/material';
import { ApiError } from '../../../../../../packages/client-core/src/api';
import { OwnerFeedback } from '../../../components/common/OwnerWorkspace';
import {
  useOwnerAction,
  useOwnerQuery,
  type OwnerLocation,
} from '../../../hooks/useOwnerWorkspace';
import {
  todayVietnam,
  type EmploymentPeriod,
  type Staff,
  type StaffAssignment,
  type StaffChangePreview,
} from '../staffContracts';
import { assignmentDate, overlaps } from '../useLocationAssignments';

const unlimited = '9999-12-31';
function previousDate(date: string) {
  const day = new Date(date + 'T00:00:00Z');
  day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
}

export type AssignmentIntent = {
  mode: 'create' | 'replace' | 'period' | 'remove' | 'cancelFuture';
  locationId?: string;
  staffUserId?: string;
  assignment?: StaffAssignment;
};
const titles = {
  create: 'Tạo phân công nhân viên',
  replace: 'Thay người phụ trách',
  period: 'Chỉnh thời hạn phân công',
  remove: 'Gỡ người phụ trách',
  cancelFuture: 'Hủy phân công sắp tới',
};
export function ResponsibilityPreview({
  preview,
  mode,
}: {
  preview: StaffChangePreview;
  mode: 'replace' | 'remove';
}) {
  const labels: Record<string, string> = {
    GENERAL: 'Công việc vận hành',
    METER_READ: 'Ghi chỉ số điện nước',
    WORK_ORDER: 'Lệnh sửa chữa',
    MOVE_OUT_INSPECTION: 'Kiểm tra trả phòng',
  };
  const routes: Record<string, string> = {
    GENERAL: '/operational-tasks',
    METER_READ: '/meters',
    WORK_ORDER: '/maintenance',
    MOVE_OUT_INSPECTION: '/contracts',
  };
  return (
    <Alert
      severity={preview.openResponsibilities.some((item) => item.count > 0) ? 'warning' : 'info'}
    >
      <Typography sx={{ fontSize: 14 }}>Trách nhiệm đang mở</Typography>
      {preview.openResponsibilities.length
        ? preview.openResponsibilities.map((item) => (
            <Stack
              key={item.code}
              direction="row"
              sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1 }}
            >
              <Typography sx={{ fontSize: 13 }}>
                {labels[item.code] ?? item.code}: {item.count}
              </Typography>
              {routes[item.code] && (
                <Button
                  size="small"
                  href={`${routes[item.code]}?locationId=${encodeURIComponent(preview.locationId)}`}
                >
                  Xem
                </Button>
              )}
            </Stack>
          ))
        : 'Không có trách nhiệm đang mở.'}
      {!preview.canRemove && mode === 'remove' && (
        <Typography sx={{ fontSize: 13 }}>
          Chưa thể gỡ. Hãy xử lý trách nhiệm hoặc thay người phụ trách.
        </Typography>
      )}
      {mode === 'replace' && (
        <Typography sx={{ fontSize: 13 }}>
          Thay người phụ trách vẫn được thực hiện khi còn công việc đang mở. Công việc chưa hoàn tất
          sẽ chuyển cho nhân viên mới, giữ nguyên tiến độ, bằng chứng và lịch sử xử lý.
        </Typography>
      )}
    </Alert>
  );
}
export function AssignmentDialog({
  intent,
  locations,
  staff,
  close,
  saved,
}: {
  intent: AssignmentIntent;
  locations: OwnerLocation[];
  staff: Staff[];
  close: () => void;
  saved: () => Promise<void>;
}) {
  const action = useOwnerAction();
  const [locationId, setLocationId] = useState(intent.locationId ?? '');
  const [staffId, setStaffId] = useState(intent.staffUserId ?? '');
  const [startInput, setStart] = useState<string>();
  const [endInput, setEnd] = useState<string>();
  const [reason, setReason] = useState('');
  const [review, setReview] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [committed, setCommitted] = useState(false);
  const [refreshError, setRefreshError] = useState('');
  const submitting = useRef(false);
  const location = useOwnerQuery<OwnerLocation>(
    ['assignment-location', locationId],
    `/api/v1/locations/${locationId}`,
    !!locationId,
  );
  const assignments = useOwnerQuery<StaffAssignment[]>(
    ['staff-assignments', locationId],
    `/api/v1/staff-location-assignments?locationId=${locationId}`,
    !!locationId,
  );
  const needsPreview = intent.mode === 'replace' || intent.mode === 'remove';
  const preview = useOwnerQuery<StaffChangePreview>(
    ['staff-change-preview', locationId],
    `/api/v1/locations/${locationId}/staff-change-preview`,
    !!locationId && needsPreview,
  );
  const today = todayVietnam();
  const current = assignments.data?.find(
    (item) => item.startDate <= today && today <= item.endDate,
  );
  const period = intent.mode === 'create' || intent.mode === 'period';
  const needsEmployment = period || intent.mode === 'replace';
  const chosen =
    intent.assignment && assignments.data?.find((item) => item.id === intent.assignment!.id);
  const employmentStaffId = intent.mode === 'period' ? intent.assignment?.staffUserId : staffId;
  const employments = useOwnerQuery<EmploymentPeriod[]>(
    ['staff-employments', employmentStaffId],
    `/api/v1/staff/${encodeURIComponent(employmentStaffId ?? '')}/employments`,
    needsEmployment && !!employmentStaffId,
  );
  const employmentPeriods = Array.isArray(employments.data) ? employments.data : [];
  const activePeriods = employmentPeriods.filter(
    (item) => item.status.trim().toLowerCase() === 'active',
  );
  const initialEmployment = activePeriods
    .filter((item) => !item.endDate || item.endDate > today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
  const start =
    intent.mode === 'replace'
      ? today
      : (startInput ??
        (intent.mode === 'period'
          ? (intent.assignment?.startDate ?? today)
          : initialEmployment && initialEmployment.startDate > today
            ? initialEmployment.startDate
            : today));
  const coveringPeriods = employmentPeriods.filter(
    (item) => item.startDate <= start && (!item.endDate || start <= item.endDate),
  );
  const employment =
    coveringPeriods.length === 1 && coveringPeriods[0].status.trim().toLowerCase() === 'active'
      ? coveringPeriods[0]
      : undefined;
  const excludedId =
    intent.mode === 'replace'
      ? current?.id
      : intent.mode === 'period'
        ? intent.assignment?.id
        : undefined;
  const nextAssignment = (assignments.data ?? [])
    .filter((item) => item.id !== excludedId && item.startDate > start)
    .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
  const endLimits = [
    employment?.endDate ? previousDate(employment.endDate) : undefined,
    nextAssignment ? previousDate(nextAssignment.startDate) : undefined,
  ].filter((date): date is string => !!date);
  const maxEnd = endLimits.sort()[0];
  const existingEnd = intent.mode === 'period' ? intent.assignment?.endDate : undefined;
  const end =
    endInput ??
    (existingEnd && existingEnd !== unlimited
      ? existingEnd
      : maxEnd && maxEnd >= start
        ? maxEnd
        : '');
  const invalid =
    needsEmployment && start && end
      ? end === unlimited
        ? 'Ngày kết thúc phải có thời hạn xác định.'
        : end < start
          ? 'Ngày kết thúc không được trước ngày bắt đầu.'
          : employment?.endDate && end >= employment.endDate
            ? 'Ngày kết thúc phân công phải trước ngày kết thúc hợp đồng lao động.'
            : overlaps(assignments.data ?? [], start, end, excludedId)
              ? 'Khoảng thời gian trùng với một phân công tại cơ sở.'
              : ''
      : '';
  const periodInvalid =
    intent.mode === 'period' &&
    (!chosen ||
      chosen.endDate < today ||
      (chosen.startDate <= today ? start !== chosen.startDate || end < today : start < today));
  const cancelInvalid = intent.mode === 'cancelFuture' && (!chosen || chosen.startDate <= today);
  const busy =
    action.busy ||
    refreshing ||
    location.isFetching ||
    assignments.isFetching ||
    (needsPreview && preview.isFetching) ||
    (needsEmployment && !!employmentStaffId && employments.isFetching);
  const blocked =
    busy ||
    committed ||
    review ||
    !location.data ||
    !!location.error ||
    !assignments.data ||
    !!assignments.error ||
    !!invalid ||
    periodInvalid ||
    cancelInvalid ||
    ((intent.mode === 'create' || intent.mode === 'replace') &&
      location.data?.isActive === false) ||
    (needsEmployment &&
      (!start || !end || !employment || !!employments.error || (!!maxEnd && end > maxEnd))) ||
    (needsPreview && (!current || !preview.data || !!preview.error)) ||
    (intent.mode !== 'create' && !reason.trim()) ||
    ((intent.mode === 'create' || intent.mode === 'replace') &&
      !staff.some(
        (item) =>
          item.userId === staffId &&
          item.isActive &&
          (intent.mode !== 'replace' || item.userId !== current?.staffUserId),
      )) ||
    (intent.mode === 'remove' && !preview.data?.canRemove);
  async function reload() {
    setRefreshing(true);
    try {
      await Promise.all([
        location.refetch(),
        assignments.refetch(),
        ...(needsPreview ? [preview.refetch()] : []),
        ...(needsEmployment && employmentStaffId ? [employments.refetch()] : []),
      ]);
    } finally {
      setRefreshing(false);
    }
  }
  async function submit() {
    if (blocked || submitting.current) return;
    submitting.current = true;
    // Preserve the submitted values, including defaults, if a conflict refreshes the bounds.
    if (needsEmployment) {
      setStart(start);
      setEnd(end);
    }
    try {
      let conflict = false;
      const base = '/api/v1/staff-location-assignments';
      const ok = await action.run(
        async () => {
          try {
            return await action.command(
              intent.mode === 'create'
                ? base
                : intent.mode === 'period' || intent.mode === 'cancelFuture'
                  ? `${base}/assignment/${intent.assignment!.id}`
                  : `${base}/${locationId}`,
              intent.mode === 'create'
                ? 'POST'
                : intent.mode === 'remove' || intent.mode === 'cancelFuture'
                  ? 'DELETE'
                  : 'PUT',
              intent.mode === 'create'
                ? { locationId, staffUserId: staffId, startDate: start, endDate: end }
                : intent.mode === 'period'
                  ? {
                      startDate: start,
                      endDate: end,
                      locationVersion: location.data!.version,
                      reason: reason.trim(),
                    }
                  : intent.mode === 'cancelFuture'
                    ? { locationVersion: location.data!.version, reason: reason.trim() }
                    : {
                        ...(intent.mode === 'replace'
                          ? { staffUserId: staffId, endDate: end }
                          : {}),
                        effectiveFrom: today,
                        locationVersion: location.data!.version,
                        reason: reason.trim(),
                      },
            );
          } catch (error) {
            conflict = error instanceof ApiError && error.status === 409;
            throw error;
          }
        },
        undefined,
        false,
      );
      if (ok) {
        setCommitted(true);
        await refreshAfterSave();
      } else if (conflict) {
        setReview(true);
        await reload();
      }
    } finally {
      submitting.current = false;
    }
  }
  async function refreshAfterSave() {
    setRefreshing(true);
    setRefreshError('');
    try {
      await saved();
      close();
    } catch {
      setRefreshError('Đã lưu phân công, nhưng chưa làm mới được dữ liệu. Hãy tải lại danh sách.');
    } finally {
      setRefreshing(false);
    }
  }
  const name = (id?: string) =>
    staff.find((item) => item.userId === id)?.fullName ||
    staff.find((item) => item.userId === id)?.email ||
    id ||
    'Chưa có người phụ trách';
  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      onClose={() => {
        if (!busy) close();
      }}
      slotProps={{
        paper: {
          sx: {
            borderRadius: '12px',
            '& .MuiInputBase-root, & .MuiInputLabel-root': { fontSize: 14 },
          },
        },
      }}
    >
      <DialogTitle>{titles[intent.mode]}</DialogTitle>
      <DialogContent>
        <Stack
          component={ValidatedForm}
          id="assignment-editor"
          spacing={2}
          sx={{ pt: 1 }}
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <OwnerFeedback
            busy={busy}
            error={
              action.error ||
              location.error ||
              assignments.error ||
              (needsPreview && preview.error) ||
              (needsEmployment && employments.error)
            }
          />
          {(location.error || assignments.error || preview.error || employments.error) && (
            <Button onClick={() => void reload()}>Tải lại dữ liệu</Button>
          )}
          {intent.mode === 'create' ? (
            <TextField
              select
              required
              label="Cơ sở"
              value={locationId}
              onChange={(event) => setLocationId(event.target.value)}
            >
              {locations
                .filter((item) => item.isActive !== false)
                .map((item) => (
                  <MenuItem key={item.id} value={item.id}>
                    {item.name}
                  </MenuItem>
                ))}
            </TextField>
          ) : (
            <Typography sx={{ fontWeight: 600 }}>
              {location.data?.name ?? locations.find((item) => item.id === locationId)?.name}
            </Typography>
          )}
          {intent.mode !== 'create' && (
            <Typography>
              Nhân viên:{' '}
              {name(
                intent.mode === 'period' || intent.mode === 'cancelFuture'
                  ? intent.assignment?.staffUserId
                  : current?.staffUserId,
              )}
            </Typography>
          )}
          {(intent.mode === 'create' || intent.mode === 'replace') && (
            <TextField
              select
              required
              label={intent.mode === 'replace' ? 'Nhân viên thay thế' : 'Nhân viên phụ trách'}
              value={staffId}
              onChange={(event) => {
                setStaffId(event.target.value);
                setStart(undefined);
                setEnd(undefined);
              }}
            >
              {staff
                .filter(
                  (item) =>
                    item.isActive &&
                    (intent.mode !== 'replace' || item.userId !== current?.staffUserId),
                )
                .map((item) => (
                  <MenuItem key={item.userId} value={item.userId}>
                    {item.fullName || 'Chưa cập nhật tên'} · {item.email}
                  </MenuItem>
                ))}
            </TextField>
          )}
          {needsEmployment &&
            employmentStaffId &&
            !employments.isFetching &&
            !employments.error &&
            (employment ? (
              <Alert severity="info">
                Hợp đồng lao động: {employment.contractNumber || 'Chưa có số hợp đồng'} ·{' '}
                {assignmentDate(employment.startDate)} –{' '}
                {employment.endDate
                  ? assignmentDate(employment.endDate)
                  : 'Không xác định thời hạn'}
                {maxEnd && <>. Ngày kết thúc phân công tối đa: {assignmentDate(maxEnd)}.</>}
              </Alert>
            ) : (
              <Alert severity="warning">
                Không có hợp đồng lao động đang hiệu lực phù hợp với ngày bắt đầu phân công.
              </Alert>
            ))}
          {intent.mode === 'period' && (
            <Typography sx={{ fontSize: 13 }}>
              Thời hạn hiện tại:{' '}
              {chosen
                ? `${assignmentDate(chosen.startDate)} – ${assignmentDate(chosen.endDate)}`
                : 'Không tìm thấy phân công'}
            </Typography>
          )}
          {needsEmployment ? (
            <>
              <TextField
                required
                type="date"
                label="Ngày bắt đầu"
                value={start}
                disabled={
                  intent.mode === 'replace' ||
                  (intent.mode === 'period' && !!chosen && chosen.startDate <= today)
                }
                onChange={(event) => setStart(event.target.value)}
                slotProps={{
                  inputLabel: { shrink: true },
                  htmlInput: {
                    min:
                      intent.mode === 'period' && chosen && chosen.startDate > today
                        ? today
                        : undefined,
                  },
                }}
              />
              <TextField
                required
                type="date"
                label="Ngày kết thúc"
                value={end}
                onChange={(event) => setEnd(event.target.value)}
                slotProps={{
                  inputLabel: { shrink: true },
                  htmlInput: { min: start, max: maxEnd ?? '9999-12-30' },
                }}
                error={!!invalid}
                helperText={invalid || (!maxEnd ? 'Nhập ngày kết thúc cụ thể.' : '')}
              />
            </>
          ) : intent.mode === 'cancelFuture' ? (
            <Alert severity="warning">
              Hủy lịch từ {assignmentDate(intent.assignment!.startDate)} đến{' '}
              {assignmentDate(intent.assignment!.endDate)}. Phân công đang hiệu lực không thay đổi.
            </Alert>
          ) : (
            <Typography>Hiệu lực hôm nay: {assignmentDate(today)}</Typography>
          )}
          {periodInvalid && (
            <Alert severity="warning">
              Không thể sửa lịch sử đã kết thúc. Phân công đang hiệu lực chỉ được đổi ngày kết thúc;
              phân công sắp tới không được chuyển về quá khứ.
            </Alert>
          )}
          {cancelInvalid && (
            <Alert severity="warning">Chỉ có thể hủy phân công chưa đến ngày hiệu lực.</Alert>
          )}
          {needsPreview && preview.data && (
            <ResponsibilityPreview
              preview={preview.data}
              mode={intent.mode === 'replace' ? 'replace' : 'remove'}
            />
          )}
          {intent.mode === 'replace' && (
            <Alert severity="info">
              Kiểm kê và bàn giao tài sản toàn cơ sở là ngoại lệ: nhân viên mới nhận checklist kiểm
              kê riêng cho đợt phân công mới; checklist chưa hoàn tất của nhân viên cũ được lưu trữ
              với trạng thái đã chuyển giao. Những mục đã kiểm tra phù hợp có thể được kế thừa có
              đối chiếu, các mục khác cần kiểm tra lại. Biên bản và chữ ký đã hoàn tất vẫn thuộc về
              đúng người ký, không tự chuyển sang nhân viên mới.
            </Alert>
          )}
          {intent.mode !== 'create' && (
            <TextField
              required
              multiline
              minRows={2}
              label="Lý do thay đổi"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              slotProps={{ htmlInput: { maxLength: 500 } }}
            />
          )}
          {review && (
            <Alert severity="warning">
              Dữ liệu đã thay đổi. Thông tin mới đã được tải; nội dung bạn nhập được giữ nguyên.
              <Button disabled={busy} onClick={() => setReview(false)}>
                Tôi đã kiểm tra lại
              </Button>
            </Alert>
          )}
          {refreshError && (
            <Alert severity="warning">
              {refreshError}
              <Button disabled={busy} onClick={() => void refreshAfterSave()}>
                Tải lại danh sách
              </Button>
            </Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={close}>
          {committed ? 'Đóng' : 'Hủy'}
        </Button>
        <Button
          variant="contained"
          color={intent.mode === 'remove' || intent.mode === 'cancelFuture' ? 'error' : 'primary'}
          form="assignment-editor"
          type="submit"
          disabled={!!blocked}
        >
          {busy ? 'Đang xử lý…' : intent.mode === 'create' ? 'Tạo phân công' : 'Xác nhận'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
