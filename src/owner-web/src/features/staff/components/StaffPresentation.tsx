import { useState, type ReactNode } from 'react';
import {
  Avatar,
  Alert,
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Box,
  Button,
  Chip,
  Dialog,
  Divider,
  IconButton,
  Stack,
  Tab,
  Tabs,
  Typography,
  useMediaQuery,
} from '@mui/material';
import { ChevronDown, Pencil, Plus, X } from 'lucide-react';
import { OwnerFeedback, OwnerTable } from '../../../components/common/OwnerWorkspace';
import { useOwnerQuery } from '../../../hooks/useOwnerWorkspace';
import { formatInstant } from '../../../../../../packages/client-core/src/localization';
import { EmploymentDocuments } from './EmploymentDocuments';
import {
  todayVietnam,
  salaryRateUnit,
  salaryTypeLabel,
  type Staff,
  type EmploymentPeriod,
  type EmploymentHistoryEntry,
  type StaffResponsibilities,
} from '../staffContracts';

const staffName = (staff: Staff) => staff.fullName?.trim() || 'Chưa cập nhật tên';
const staffDate = (date: string | null) =>
  date ? date.split('-').reverse().join('/') : 'Không xác định thời hạn';
function Initials({ staff }: { staff: Staff }) {
  return (
    <Avatar sx={{ width: 40, height: 40, bgcolor: '#edf2ff', color: 'primary.main', fontSize: 15 }}>
      {staff.fullName
        ?.trim()
        .split(/\s+/)
        .slice(-2)
        .map((word) => word[0])
        .join('')
        .toUpperCase() || '?'}
    </Avatar>
  );
}
export function AccountBadge({ active }: { active: boolean }) {
  return (
    <Chip
      size="small"
      label={active ? 'Đang hoạt động' : 'Đã ngừng hoạt động'}
      color={active ? 'success' : 'default'}
      variant="outlined"
      sx={{ fontSize: 12, height: 28 }}
    />
  );
}
export function EmploymentBadge({
  status,
  startDate,
  endDate,
}: {
  status: string;
  startDate?: string;
  endDate?: string | null;
}) {
  const today = todayVietnam();
  const future = status === 'Active' && !!startDate && startDate > today;
  const expired = status === 'Active' && !!endDate && endDate < today;
  return (
    <Chip
      size="small"
      label={
        future
          ? 'Sắp hiệu lực'
          : expired
            ? 'Đã hết hạn'
            : status === 'Active'
              ? 'Đang làm việc'
              : status === 'Ended'
                ? 'Đã kết thúc'
                : status
      }
      color={future ? 'info' : expired ? 'warning' : status === 'Active' ? 'success' : 'default'}
      sx={{ fontSize: 12, height: 26 }}
    />
  );
}
function ExpiryHint({ staff }: { staff: Staff }) {
  const employment = staff.employment;
  if (!employment?.endDate || employment.status !== 'Active') return null;
  const days = Math.round((Date.parse(employment.endDate) - Date.parse(todayVietnam())) / 86400000);
  return days < 0 || days <= 30 ? (
    <Typography sx={{ fontSize: 12, color: 'warning.dark' }}>
      {days < 0 ? 'Đã quá ngày kết thúc' : `Hết hạn trong ${days} ngày`}
    </Typography>
  ) : null;
}
export function StaffTable({
  rows,
  select,
  loading,
  error,
  retry,
}: {
  rows: Staff[];
  select: (staff: Staff) => void;
  loading: boolean;
  error: unknown;
  retry: () => void;
}) {
  const mobile = useMediaQuery('(max-width:599px)');
  if (mobile && rows.length && !error)
    return (
      <Stack divider={<Divider />}>
        {rows.map((staff) => (
          <Stack key={staff.userId} spacing={1.5} sx={{ p: 2 }}>
            <Stack direction="row" spacing={1.5}>
              <Initials staff={staff} />
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontSize: 14, fontWeight: 600 }}>{staffName(staff)}</Typography>
                <Typography sx={{ fontSize: 13, overflowWrap: 'anywhere' }}>
                  {staff.email}
                </Typography>
              </Box>
            </Stack>
            <Typography sx={{ fontSize: 14 }}>
              Điện thoại: {staff.phone || 'Chưa cập nhật'}
            </Typography>
            <Field label="Tài khoản">
              <AccountBadge active={staff.isActive} />
            </Field>
            <Field label="Hợp đồng">
              {staff.employment ? (
                <Stack spacing={0.5}>
                  <EmploymentBadge {...staff.employment} />
                  <Typography sx={{ fontSize: 12 }}>
                    {staffDate(staff.employment.startDate)} – {staffDate(staff.employment.endDate)}
                  </Typography>
                  <ExpiryHint staff={staff} />
                </Stack>
              ) : (
                'Chưa có hợp đồng'
              )}
            </Field>
            <Button variant="outlined" onClick={() => select(staff)}>
              Chi tiết
            </Button>
          </Stack>
        ))}
      </Stack>
    );
  return (
    <OwnerTable
      rows={rows}
      id={(row) => row.userId}
      select={select}
      selectLabel="Chi tiết"
      label="Danh sách nhân viên"
      loading={loading}
      error={error}
      retry={retry}
      columns={[
        {
          label: 'Nhân viên',
          render: (staff) => (
            <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
              <Initials staff={staff} />
              <Box sx={{ minWidth: 180 }}>
                <Typography sx={{ fontSize: 14, fontWeight: 600 }}>{staffName(staff)}</Typography>
                <Typography
                  sx={{ fontSize: 13, color: 'text.secondary', overflowWrap: 'anywhere' }}
                >
                  {staff.email}
                </Typography>
              </Box>
            </Stack>
          ),
        },
        { label: 'Liên hệ', render: (staff) => staff.phone || 'Chưa cập nhật' },
        {
          label: 'Hợp đồng làm việc',
          render: (staff) =>
            staff.employment ? (
              <Stack spacing={0.75} sx={{ alignItems: 'flex-start' }}>
                <EmploymentBadge {...staff.employment} />
                <ExpiryHint staff={staff} />
                <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
                  {staffDate(staff.employment.startDate)} – {staffDate(staff.employment.endDate)}
                </Typography>
              </Stack>
            ) : (
              'Chưa có hợp đồng'
            ),
        },
        { label: 'Tài khoản', render: (staff) => <AccountBadge active={staff.isActive} /> },
      ]}
    />
  );
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: { xs: 'minmax(0,1fr)', sm: '145px minmax(0,1fr)' },
        gap: { xs: 0.25, sm: 1 },
        py: 0.75,
      }}
    >
      <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{label}</Typography>
      <Box sx={{ fontSize: 14, overflowWrap: 'anywhere' }}>{children}</Box>
    </Box>
  );
}
export function StaffDetailDialog({
  open,
  staff,
  busy,
  error,
  notice,
  close,
  edit,
  renew,
  invite,
  retry,
  actionBusy,
}: {
  open: boolean;
  staff?: Staff;
  busy: boolean;
  error: unknown;
  notice: string;
  close: () => void;
  edit: (staff: Staff) => void;
  renew: (staff: Staff) => void;
  invite: () => void;
  retry: () => void;
  actionBusy: boolean;
}) {
  const employment = staff?.employment;
  const [tab, setTab] = useState<'summary' | 'contract' | 'operations'>('contract');
  const handleClose = () => {
    setTab('contract');
    close();
  };
  const responsibilities = useOwnerQuery<StaffResponsibilities>(
    ['staff-responsibilities', staff?.userId],
    `/api/v1/staff/${staff?.userId}/responsibilities`,
    open && !!staff,
  );
  const periods = useOwnerQuery<EmploymentPeriod[]>(
    ['staff-employments', staff?.userId],
    `/api/v1/staff/${staff?.userId}/employments`,
    open && !!staff,
  );
  const employmentPeriods = Array.isArray(periods.data) ? periods.data : undefined;
  const currentPeriod = employmentPeriods?.find((period) => period.id === employment?.id);
  return (
    <Dialog
      open={open}
      onClose={handleClose}
      fullWidth
      maxWidth="lg"
      aria-label="Chi tiết nhân viên"
      slotProps={{
        paper: {
          role: 'dialog',
          'aria-label': 'Chi tiết nhân viên',
          sx: {
            width: { xs: '100%', sm: 'min(1100px, calc(100vw - 48px))' },
            maxWidth: 'none',
            // Let short tabs (especially Summary) size to their content instead
            // of reserving an entire viewport. Long tabs still stay bounded and
            // scroll inside the content region.
            height: { xs: '100dvh', sm: 'auto' },
            maxHeight: { xs: '100dvh', sm: '88dvh' },
            m: { xs: 0, sm: 2 },
            borderRadius: { xs: 0, sm: 2 },
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          },
        },
      }}
    >
      <Stack
        direction="row"
        spacing={1.5}
        sx={{
          alignItems: 'center',
          px: { xs: 2, sm: 2.5 },
          py: 1.25,
          borderBottom: 1,
          borderColor: 'divider',
          flexShrink: 0,
        }}
      >
        {staff && <Initials staff={staff} />}
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: 18, fontWeight: 700, overflowWrap: 'anywhere' }}>
            {staff ? staffName(staff) : 'Chi tiết nhân viên'}
          </Typography>
          {staff && <AccountBadge active={staff.isActive} />}
        </Box>
        <IconButton aria-label="Đóng chi tiết" onClick={handleClose}>
          <X size={20} />
        </IconButton>
      </Stack>
      {staff && (
        <Tabs
          value={tab}
          onChange={(_, value: typeof tab) => setTab(value)}
          variant="scrollable"
          scrollButtons="auto"
          aria-label="Chi tiết nhân viên"
          sx={{
            px: { xs: 1, sm: 2 },
            minHeight: 44,
            borderBottom: 1,
            borderColor: 'divider',
            flexShrink: 0,
            '& .MuiTab-root': {
              minHeight: 44,
              minWidth: { xs: 112, sm: 150 },
              px: 2,
              textTransform: 'none',
              fontSize: 14,
              fontWeight: 600,
            },
          }}
        >
          <Tab value="summary" label="Tổng quan" />
          <Tab value="contract" label="Hợp đồng làm việc" />
          <Tab value="operations" label="Vận hành" />
        </Tabs>
      )}
      <Box
        sx={{
          p: { xs: 2, sm: 2.25 },
          // Grow only as much as the selected tab needs; shrink and scroll
          // when content exceeds the dialog's maxHeight.
          flex: '0 1 auto',
          minHeight: 0,
          overflowY: 'auto',
          overscrollBehavior: 'contain',
        }}
      >
        <OwnerFeedback busy={busy} error={error} notice={notice} />
        {!!error && <Button onClick={retry}>Tải lại hồ sơ</Button>}
        {staff && (
          <Stack spacing={2}>
            {tab === 'summary' && (
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: {
                    xs: 'minmax(0,1fr)',
                    md: 'minmax(0,1.15fr) minmax(280px,.85fr)',
                  },
                  gap: { xs: 2, md: 2.5 },
                }}
              >
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="h6" sx={{ fontSize: 16, mb: 1 }}>
                    Thông tin cá nhân
                  </Typography>
                  <Field label="Họ và tên">{staffName(staff)}</Field>
                  <Field label="Email">{staff.email}</Field>
                  <Field label="Số điện thoại">{staff.phone || 'Chưa cập nhật'}</Field>
                </Box>
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="h6" sx={{ fontSize: 16, mb: 1 }}>
                    Tài khoản
                  </Typography>
                  <Field label="Trạng thái">
                    <AccountBadge active={staff.isActive} />
                  </Field>
                  <Stack spacing={1} sx={{ mt: 1.5 }}>
                    <Button variant="contained" disabled={busy} onClick={() => edit(staff)}>
                      Chỉnh sửa hồ sơ
                    </Button>
                    <Button
                      variant="outlined"
                      disabled={actionBusy || !staff.isActive}
                      onClick={invite}
                    >
                      Gửi tài khoản và mật khẩu mới
                    </Button>
                  </Stack>
                  {!staff.isActive && (
                    <Typography sx={{ fontSize: 12, mt: 1 }} color="text.secondary">
                      Chỉ gửi thông tin cho tài khoản đang hoạt động.
                    </Typography>
                  )}
                </Box>
              </Box>
            )}
            {tab === 'contract' && (
              <Stack spacing={1.5}>
                <Stack
                  direction={{ xs: 'column', sm: 'row' }}
                  sx={{
                    alignItems: { xs: 'stretch', sm: 'center' },
                    justifyContent: 'space-between',
                    gap: 1,
                  }}
                >
                  <Box>
                    <Typography variant="h6" sx={{ fontSize: 18, fontWeight: 700 }}>
                      Hợp đồng hiện tại
                    </Typography>
                    {employment && <EmploymentBadge {...employment} />}
                  </Box>
                  <Button
                    variant="contained"
                    startIcon={<Plus size={17} />}
                    onClick={() => renew(staff)}
                    disabled={busy || periods.isFetching || !!periods.error}
                    sx={{ alignSelf: { xs: 'stretch', sm: 'center' }, whiteSpace: 'nowrap' }}
                  >
                    {employment ? 'Tạo kỳ hợp đồng mới' : 'Thêm hợp đồng'}
                  </Button>
                </Stack>
                <Box
                  sx={{
                    display: 'grid',
                    gridTemplateColumns: {
                      xs: 'minmax(0,1fr)',
                      md: 'minmax(0,1fr) minmax(0,1.15fr)',
                    },
                    gap: { xs: 2, md: 2.5 },
                    alignItems: 'start',
                  }}
                >
                  <Box
                    sx={{
                      minWidth: 0,
                      p: { xs: 1.5, sm: 2 },
                      border: 1,
                      borderColor: 'divider',
                      borderRadius: 2,
                      bgcolor: 'background.default',
                    }}
                  >
                    <Typography variant="h6" sx={{ fontSize: 15, mb: 1 }}>
                      Thông tin hợp đồng
                    </Typography>
                    {employment ? (
                      <>
                        <Field label="Mã hợp đồng">
                          {employment.contractNumber || 'Chưa cập nhật'}
                        </Field>
                        <Field label="Ngày bắt đầu">{staffDate(employment.startDate)}</Field>
                        <Field label="Ngày kết thúc">{staffDate(employment.endDate)}</Field>
                        <ExpiryHint staff={staff} />
                        {employment.startDate > todayVietnam() && (
                          <Alert severity="warning" sx={{ mt: 1 }}>
                            Hợp đồng chưa đến ngày bắt đầu.
                          </Alert>
                        )}
                        <Divider sx={{ my: 1.5 }} />
                        <Typography variant="body2" color="text.secondary">
                          Mức lương thỏa thuận
                        </Typography>
                        <Typography
                          sx={{
                            mt: 0.25,
                            fontSize: { xs: 24, sm: 28 },
                            lineHeight: 1.2,
                            fontWeight: 750,
                            color: 'text.primary',
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          {employment.baseRate != null
                            ? `${employment.baseRate.toLocaleString('vi-VN', { maximumFractionDigits: 0 })} đ`
                            : 'Chưa thiết lập'}
                        </Typography>
                        <Field label="Hình thức lương">
                          {salaryTypeLabel(employment.salaryType)}
                        </Field>
                        <Button
                          size="small"
                          startIcon={<Pencil size={15} />}
                          onClick={() => edit(staff)}
                          sx={{ mt: 0.5, px: 0 }}
                        >
                          Chỉnh sửa thông tin
                        </Button>
                      </>
                    ) : (
                      <Typography variant="body2" color="text.secondary">
                        Chưa có hợp đồng
                      </Typography>
                    )}
                    {currentPeriod && <EmploymentChangeHistory period={currentPeriod} />}
                  </Box>
                  <Stack spacing={2} sx={{ minWidth: 0 }}>
                    <OwnerFeedback busy={periods.isFetching} error={periods.error} />
                    {!!periods.error && (
                      <Button size="small" onClick={() => void periods.refetch()}>
                        Tải lại kỳ hợp đồng
                      </Button>
                    )}
                    <Box sx={{ minWidth: 0 }}>
                      {currentPeriod ? (
                        <EmploymentDocuments
                          key={currentPeriod.id}
                          staffId={staff.userId}
                          fullName={staffName(staff)}
                          period={currentPeriod}
                        />
                      ) : (
                        <>
                          <Typography variant="h6" sx={{ fontSize: 15, mb: 1 }}>
                            Tài liệu hợp đồng
                          </Typography>
                          {!periods.isFetching && !periods.error && (
                            <Typography variant="body2" color="text.secondary">
                              {employment
                                ? 'Chưa tải được tài liệu của kỳ hợp đồng hiện tại.'
                                : 'Chưa có kỳ hợp đồng hiện tại.'}
                            </Typography>
                          )}
                        </>
                      )}
                    </Box>
                    <EmploymentHistory
                      data={employmentPeriods}
                      busy={periods.isFetching}
                      error={periods.error}
                      staff={staff}
                      currentId={employment?.id}
                    />
                  </Stack>
                </Box>
              </Stack>
            )}
            {tab === 'operations' && (
              <Box>
                <Stack
                  direction={{ xs: 'column', sm: 'row' }}
                  sx={{
                    alignItems: { xs: 'stretch', sm: 'center' },
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 1,
                  }}
                >
                  <Typography variant="h6" sx={{ fontSize: 16 }}>
                    Trách nhiệm vận hành
                  </Typography>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                    <Button
                      href={`/staff-assignments?staffUserId=${encodeURIComponent(staff.userId)}`}
                    >
                      Xem phân công cơ sở
                    </Button>
                    <Button
                      href={`/operational-tasks?staffUserId=${encodeURIComponent(staff.userId)}`}
                    >
                      Xem công việc vận hành
                    </Button>
                  </Stack>
                </Stack>
                <StaffResponsibilitiesPanel
                  staffId={staff.userId}
                  data={responsibilities.data}
                  busy={responsibilities.isFetching}
                  error={responsibilities.error}
                  retry={() => void responsibilities.refetch()}
                />
              </Box>
            )}
          </Stack>
        )}
      </Box>
      <Stack
        direction="row"
        sx={{
          justifyContent: 'flex-end',
          px: { xs: 1.5, sm: 2 },
          py: 1.25,
          borderTop: 1,
          borderColor: 'divider',
          flexShrink: 0,
          '& .MuiButton-root': { minHeight: 40, minWidth: 88, borderRadius: 2, fontSize: 14 },
        }}
      >
        <Button variant="outlined" onClick={handleClose}>
          Đóng
        </Button>
      </Stack>
    </Dialog>
  );
}

const responsibilityLabels: Record<string, string> = {
  GENERAL: 'Vận hành',
  METER_READ: 'Điện nước',
  WORK_ORDER: 'Bảo trì',
};
const responsibilityLink = (task: StaffResponsibilities['tasks'][number]) => {
  const location = encodeURIComponent(task.locationId);
  const id = encodeURIComponent(task.id);
  if (task.taskType === 'GENERAL') return `/operational-tasks?locationId=${location}&taskId=${id}`;
  if (task.taskType === 'METER_READ') return `/meters?locationId=${location}&taskId=${id}`;
  if (task.taskType === 'WORK_ORDER')
    return `/maintenance?locationId=${location}&workOrderId=${id}`;
  return undefined;
};
export function StaffResponsibilitiesPanel({
  staffId,
  data,
  busy,
  error,
  retry,
}: {
  staffId: string;
  data?: StaffResponsibilities;
  busy: boolean;
  error: unknown;
  retry: () => void;
}) {
  const ready =
    data &&
    Array.isArray(data.assignments) &&
    Array.isArray(data.tasks) &&
    Array.isArray(data.moveOuts);
  return (
    <Stack spacing={1.25} sx={{ mt: 1 }}>
      <OwnerFeedback busy={busy} error={error} />
      {!!error && <Button onClick={retry}>Tải lại trách nhiệm</Button>}
      {ready && (
        <>
          <Typography
            variant="body2"
            color={data.canDeactivate ? 'text.secondary' : 'warning.dark'}
          >
            {data.canDeactivate
              ? 'Không còn trách nhiệm chưa xử lý.'
              : 'Cần giải quyết các trách nhiệm sau trước khi ngừng tài khoản.'}
          </Typography>
          <Stack direction="row" useFlexGap sx={{ flexWrap: 'wrap', gap: 1 }}>
            <Chip label={`${data.assignments.length} phân công`} size="small" />
            <Chip label={`${data.tasks.length} công việc mở`} size="small" />
            <Chip label={`${data.moveOuts.length} kiểm tra trả phòng`} size="small" />
          </Stack>
          {!!data.assignments.length && (
            <Accordion disableGutters elevation={0} variant="outlined">
              <AccordionSummary expandIcon={<ChevronDown size={18} />}>
                Cơ sở đang/sắp phụ trách ({data.assignments.length})
              </AccordionSummary>
              <AccordionDetails>
                <Stack spacing={1} divider={<Divider />}>
                  {data.assignments.map((item) => (
                    <Stack key={item.id} direction="row" sx={{ alignItems: 'center', gap: 1 }}>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          {item.locationName}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {staffDate(item.startDate)} –{' '}
                          {item.endDate === '9999-12-31'
                            ? 'Không xác định thời hạn'
                            : staffDate(item.endDate)}
                        </Typography>
                      </Box>
                      <Button
                        href={`/staff-assignments?staffUserId=${encodeURIComponent(staffId)}&locationId=${encodeURIComponent(item.locationId)}`}
                      >
                        Xử lý
                      </Button>
                    </Stack>
                  ))}
                </Stack>
              </AccordionDetails>
            </Accordion>
          )}
          {!!(data.tasks.length + data.moveOuts.length) && (
            <Accordion disableGutters elevation={0} variant="outlined">
              <AccordionSummary expandIcon={<ChevronDown size={18} />}>
                Công việc chưa kết thúc ({data.tasks.length + data.moveOuts.length})
              </AccordionSummary>
              <AccordionDetails>
                <Stack spacing={1} divider={<Divider />}>
                  {data.tasks.map((item) => (
                    <Stack key={item.id} direction="row" sx={{ alignItems: 'center', gap: 1 }}>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          {item.title}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {item.locationName} ·{' '}
                          {responsibilityLabels[item.taskType] ?? item.taskType}
                        </Typography>
                      </Box>
                      {responsibilityLink(item) && (
                        <Button href={responsibilityLink(item)}>Xem</Button>
                      )}
                    </Stack>
                  ))}
                  {data.moveOuts.map((item) => (
                    <Stack
                      key={item.contractId}
                      direction="row"
                      sx={{ alignItems: 'center', gap: 1 }}
                    >
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          Kiểm tra trả phòng {item.roomNumber}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {item.locationName}
                        </Typography>
                      </Box>
                      <Button href={`/contracts?contractId=${encodeURIComponent(item.contractId)}`}>
                        Xem
                      </Button>
                    </Stack>
                  ))}
                </Stack>
              </AccordionDetails>
            </Accordion>
          )}
        </>
      )}
      {!ready && !busy && !error && (
        <Alert severity="info">
          Chưa tải được dữ liệu trách nhiệm. Kiểm tra lại trước khi ngừng tài khoản.
          <Button onClick={retry}>Tải lại</Button>
        </Alert>
      )}
    </Stack>
  );
}
function EmploymentHistory({
  data,
  busy,
  error,
  staff,
  currentId,
}: {
  data?: EmploymentPeriod[];
  busy: boolean;
  error: unknown;
  staff: Staff;
  currentId?: string;
}) {
  const previousPeriods = Array.isArray(data)
    ? data.filter((period) => period.id !== currentId)
    : [];
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography variant="h6" sx={{ fontSize: 15, mb: 1 }}>
        Các kỳ hợp đồng khác
      </Typography>
      {Array.isArray(data) ? (
        previousPeriods.length ? (
          <Stack spacing={1}>
            {previousPeriods.map((period) => (
              <Accordion
                key={period.id}
                disableGutters
                elevation={0}
                variant="outlined"
                sx={{ '&:before': { display: 'none' } }}
              >
                <AccordionSummary expandIcon={<ChevronDown size={18} />}>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {period.contractNumber || 'Kỳ hợp đồng'}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {staffDate(period.startDate)} – {staffDate(period.endDate)}
                    </Typography>
                  </Box>
                </AccordionSummary>
                <AccordionDetails>
                  <Stack spacing={1}>
                    <EmploymentBadge {...period} />
                    <Typography variant="body2">
                      {salaryTypeLabel(period.salaryType)}
                      {period.baseRate != null
                        ? ` · ${period.baseRate.toLocaleString('vi-VN')} ${salaryRateUnit(period.salaryType)}`
                        : ''}
                    </Typography>
                    <EmploymentDocuments
                      staffId={staff.userId}
                      fullName={staffName(staff)}
                      period={period}
                    />
                    <EmploymentHistoryEntries entries={period.history} />
                  </Stack>
                </AccordionDetails>
              </Accordion>
            ))}
          </Stack>
        ) : (
          <Typography variant="body2" color="text.secondary">
            Chưa có kỳ hợp đồng khác.
          </Typography>
        )
      ) : (
        !busy &&
        !error && (
          <Typography variant="body2" color="text.secondary">
            Chưa có dữ liệu kỳ hợp đồng.
          </Typography>
        )
      )}
    </Box>
  );
}

function EmploymentChangeHistory({ period }: { period: EmploymentPeriod }) {
  return (
    <Accordion
      disableGutters
      elevation={0}
      variant="outlined"
      sx={{ mt: 1.5, bgcolor: 'background.paper', '&:before': { display: 'none' } }}
    >
      <AccordionSummary expandIcon={<ChevronDown size={18} />}>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          Lịch sử thay đổi ({period.history.length})
        </Typography>
      </AccordionSummary>
      <AccordionDetails>
        <EmploymentHistoryEntries entries={period.history} />
      </AccordionDetails>
    </Accordion>
  );
}

function EmploymentHistoryEntries({ entries }: { entries: EmploymentHistoryEntry[] }) {
  if (!entries.length)
    return (
      <Typography variant="body2" color="text.secondary">
        Chưa có lịch sử thay đổi.
      </Typography>
    );
  return (
    <Stack spacing={1} divider={<Divider flexItem />}>
      {entries.map((entry, index) => (
        <Box key={`${entry.occurredAt}-${index}`}>
          <Typography variant="caption" color="text.secondary">
            {formatInstant(entry.occurredAt)} ·{' '}
            {entry.action === 'Created'
              ? 'Tạo hợp đồng'
              : entry.action === 'Updated'
                ? 'Cập nhật'
                : entry.action}
          </Typography>
          {entry.reason && <Typography variant="body2">{entry.reason}</Typography>}
          {entry.before && entry.after && (
            <Typography variant="caption" sx={{ display: 'block', overflowWrap: 'anywhere' }}>
              {staffDate(entry.before.startDate)} – {staffDate(entry.before.endDate)} →{' '}
              {staffDate(entry.after.startDate)} – {staffDate(entry.after.endDate)}
            </Typography>
          )}
        </Box>
      ))}
    </Stack>
  );
}
