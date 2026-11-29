import { TextField, ValidatedForm } from '../../components/common/ValidatedForm';
import { useState } from 'react';
import { IdentityRetentionPanel } from './IdentityRetentionPanel';
import { TenantAccountStatus, type ResidentAccount } from './TenantAccountStatus';
import {
  Button,
  Box,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Paper,
  Stack,
  Typography,
  Alert,
  Divider,
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Drawer,
  IconButton,
  useMediaQuery,
} from '@mui/material';
import { ChevronDown, Plus, RefreshCw, X } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import {
  PageHeader,
  StatusChip,
  ConfirmDialog,
  FilterToolbar,
} from '../../components/common/PortalUI';
import { OwnerFeedback, OwnerPagination, OwnerTable } from '../../components/common/OwnerWorkspace';
import { OwnerLocationPicker, OwnerRoomPicker } from '../../components/common/OwnerSelectors';
import {
  ownerQuery,
  useOwnerAction,
  useOwnerQuery,
  type OwnerPage,
  type OwnerLocation,
} from '../../hooks/useOwnerWorkspace';
import { formatInstant } from '../../../../../packages/client-core/src/localization';
import { displayContractDate } from '../../../../../packages/client-core/src/contracts';
interface Tenancy {
  contractId: string;
  status: string;
  role: string;
  residenceFrom: string;
  residenceTo: string | null;
  contractKind?: string | null;
  actualResidenceFrom?: string | null;
  actualMoveOutDate?: string | null;
  roomId?: string | null;
  roomNumber?: string | null;
  locationId?: string | null;
  locationName?: string | null;
}
interface Resident {
  id: string;
  locationId: string | null;
  roomId: string | null;
  roomNumber: string;
  displayLabel: string;
  accountName?: string | null;
  accountIsActive?: boolean | null;
  locationName?: string | null;
  relevantTenancy?: Tenancy | null;
  residenceStatus?: string | null;
  residentType: string;
  verificationStatus: string;
  confirmedAt: string | null;
  tenantUserId: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  account?: ResidentAccount | null;
  version: string;
  tenancies: Tenancy[];
}
const residentRole = (value: string) =>
  value === 'Representative' ? 'Đại diện' : value === 'CoOccupant' ? 'Người ở cùng' : value;
const verificationLabel = (value: string) =>
  ({ Verified: 'Đã xác minh', Rejected: 'Đã từ chối', Pending: 'Chờ xác minh' })[value] ??
  'Chưa xác định';
const accountLabel = (resident: Resident) => {
  if (!resident.tenantUserId) return 'Chưa liên kết';
  const active = resident.accountIsActive ?? resident.account?.isActive;
  return active === true ? 'Đang hoạt động' : active === false ? 'Ngừng hoạt động' : 'Đã liên kết';
};
const tenancyRoomLabel = (tenancy: Tenancy) =>
  [tenancy.roomNumber, tenancy.locationName].filter(Boolean).join(' · ');
const tenancyStatus: Record<string, string> = {
  Draft: 'Bản nháp',
  PendingSigning: 'Chờ ký',
  PendingActivation: 'Chờ kích hoạt',
  Active: 'Đang hiệu lực',
  Expired: 'Đã hết hạn',
  Terminated: 'Đã kết thúc',
  Superseded: 'Đã thay thế',
  Cancelled: 'Đã hủy',
  Converted: 'Đã chuyển sang hợp đồng thuê',
  Applied: 'Đã áp dụng',
};
const residenceLabels: Record<string, string> = {
  NoContract: 'Chưa có hợp đồng',
  NotApplicable: 'Không áp dụng',
  MovedOut: 'Đã rời phòng',
  Residing: 'Đang lưu trú',
  NotConfirmed: 'Chưa xác nhận vào ở',
};
const kindLabels: Record<string, string> = {
  MAIN: 'Thuê chính thức',
  RENEWAL: 'Gia hạn',
  HOLDING: 'Giữ chỗ',
  ADDENDUM: 'Phụ lục',
};
function ResidentName({ resident }: { resident: Resident }) {
  const name = resident.accountName?.trim();
  return (
    <Stack spacing={0.25}>
      <Typography variant="body2" sx={{ fontWeight: 650 }}>
        {name || resident.displayLabel || 'Chưa có tên hồ sơ'}
      </Typography>
      {name && resident.displayLabel && name !== resident.displayLabel && (
        <Typography variant="caption" color="text.secondary">
          {resident.displayLabel}
        </Typography>
      )}
    </Stack>
  );
}
function ResidenceSummary({ resident }: { resident: Resident }) {
  const tenancy = resident.relevantTenancy;
  return (
    <Stack spacing={0.5} sx={{ alignItems: 'flex-start' }}>
      <StatusChip label={residenceLabels[resident.residenceStatus ?? ''] ?? 'Chưa xác định'} />
      {tenancy && (
        <Typography variant="caption" color="text.secondary">
          {kindLabels[tenancy.contractKind ?? ''] ?? 'Hợp đồng'} ·{' '}
          {tenancyStatus[tenancy.status] ?? 'Chưa xác định'}
        </Typography>
      )}
      {tenancy?.roomId && tenancy.roomId !== resident.roomId && tenancyRoomLabel(tenancy) && (
        <Typography variant="caption" color="text.secondary">
          Phòng hợp đồng: {tenancyRoomLabel(tenancy)}
        </Typography>
      )}
    </Stack>
  );
}

function ResidentRoom({ resident }: { resident: Resident }) {
  const location = useOwnerQuery<OwnerLocation>(
    ['resident-location', resident.locationId],
    `/api/v1/locations/${resident.locationId}`,
    !!resident.locationId && resident.locationName === undefined,
  );
  return (
    <Stack spacing={0.25}>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>
        {resident.roomId ? resident.roomNumber || 'Chưa có số phòng' : 'Không có phòng hiện tại'}
      </Typography>
      {resident.locationId && (
        <Typography variant="caption" color="text.secondary">
          {resident.locationName ||
            location.data?.name ||
            (location.isFetching ? 'Đang tải cơ sở…' : 'Chưa tải được tên cơ sở')}
        </Typography>
      )}
    </Stack>
  );
}
export function TenantsApiPage() {
  const compact = useMediaQuery('(max-width:599px)');
  const [params] = useSearchParams();
  const [location, setLocation] = useState(''),
    [room, setRoom] = useState(''),
    [search, setSearch] = useState(''),
    [status, setStatus] = useState(''),
    [page, setPage] = useState(1),
    [id, setId] = useState(params.get('residentId') ?? ''),
    [create, setCreate] = useState(false);
  const list = useOwnerQuery<OwnerPage<Resident>>(
    ['residents', location, room, search, status, page],
    '/api/v1/residents?' +
      ownerQuery({
        locationId: location,
        roomId: room,
        search,
        verificationStatus: status,
        page,
        pageSize: 20,
      }),
  );
  return (
    <Stack spacing={2}>
      <PageHeader
        title="Khách thuê và người ở"
        actions={
          <Button
            onClick={() => setCreate(true)}
            variant="contained"
            startIcon={<Plus size={18} />}
          >
            Thêm người ở
          </Button>
        }
      />
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Stack spacing={1.5}>
          <FilterToolbar>
            <OwnerLocationPicker
              value={location}
              change={(v) => {
                setLocation(v);
                setRoom('');
                setPage(1);
              }}
            />
            <OwnerRoomPicker
              key={location}
              location={location}
              value={room}
              change={(v) => {
                setRoom(v);
                setPage(1);
              }}
            />
            <TextField
              size="small"
              label="Tìm tên hoặc phòng"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
            <TextField
              size="small"
              select
              label="Xác minh định danh"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
            >
              <MenuItem value="">Tất cả</MenuItem>
              <MenuItem value="0">Chờ xác minh</MenuItem>
              <MenuItem value="1">Đã xác minh</MenuItem>
              <MenuItem value="2">Đã từ chối</MenuItem>
            </TextField>
            <Button
              disabled={list.isFetching}
              onClick={() => void list.refetch()}
              startIcon={<RefreshCw size={16} />}
            >
              Tải lại
            </Button>
            {(location || room || search || status) && (
              <Button
                onClick={() => {
                  setLocation('');
                  setRoom('');
                  setSearch('');
                  setStatus('');
                  setPage(1);
                }}
              >
                Xóa bộ lọc
              </Button>
            )}
          </FilterToolbar>
        </Stack>
      </Paper>
      <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
        <Stack
          direction="row"
          sx={{
            p: 2,
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 1,
            flexWrap: 'wrap',
          }}
        >
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
            Danh sách người ở
          </Typography>
          {list.data && !list.error && (
            <Typography variant="body2" color="text.secondary">
              {list.data.totalCount.toLocaleString('vi-VN')} hồ sơ
            </Typography>
          )}
        </Stack>
        <Divider />
        <OwnerTable
          loading={list.isFetching}
          error={list.error}
          retry={() => void list.refetch()}
          label="Khách thuê và người ở"
          rows={list.data?.items ?? []}
          id={(x) => x.id}
          select={(x) => setId(x.id)}
          compactAction
          columns={
            compact
              ? [
                  {
                    label: 'Người ở',
                    render: (x) => (
                      <Stack spacing={0.75} sx={{ minWidth: 0 }}>
                        <ResidentName resident={x} />
                        <ResidentRoom resident={x} />
                        <ResidenceSummary resident={x} />
                        <Stack direction="row" useFlexGap sx={{ flexWrap: 'wrap', gap: 0.5 }}>
                          <StatusChip label={residentRole(x.residentType)} />
                          <StatusChip label={verificationLabel(x.verificationStatus)} />
                          <StatusChip label={accountLabel(x)} />
                        </Stack>
                      </Stack>
                    ),
                  },
                ]
              : [
                  {
                    label: 'Người ở',
                    render: (x) => <ResidentName resident={x} />,
                  },
                  { label: 'Phòng / cơ sở', render: (x) => <ResidentRoom resident={x} /> },
                  {
                    label: 'Vai trò',
                    render: (x) => residentRole(x.residentType),
                  },
                  {
                    label: 'Lưu trú / hợp đồng',
                    render: (x) => <ResidenceSummary resident={x} />,
                  },
                  {
                    label: 'Xác minh',
                    render: (x) => <StatusChip label={verificationLabel(x.verificationStatus)} />,
                  },
                  {
                    label: 'Tài khoản',
                    render: (x) => <StatusChip label={accountLabel(x)} />,
                  },
                ]
          }
        />
        <Divider />
        <Box sx={{ p: 1 }}>
          <OwnerPagination
            page={page}
            total={list.data?.totalCount ?? 0}
            change={setPage}
            busy={list.isFetching}
          />
        </Box>
      </Paper>
      {id && <ResidentDetail key={id} id={id} close={() => setId('')} />}
      {create && (
        <CreateResident
          initialLocation={location}
          initialRoom={room}
          close={() => setCreate(false)}
        />
      )}
    </Stack>
  );
}
function ResidentDetail({ id, close }: { id: string; close: () => void }) {
  const q = useOwnerQuery<Resident>(['resident', id], `/api/v1/residents/${id}`);
  const accounts = useOwnerQuery<{ id: string; label: string }[]>(
    ['tenant-account-options'],
    '/api/v1/contracts/preparation/accounts',
  );
  const [label, setLabel] = useState<string | null>(null),
    [reason, setReason] = useState(''),
    [email, setEmail] = useState(''),
    [account, setAccount] = useState(''),
    [op, setOp] = useState('');
  const action = useOwnerAction();
  const r = q.data;
  const house = useOwnerQuery<OwnerPage<Resident>>(
    ['cooccupants', r?.roomId],
    '/api/v1/residents?' + ownerQuery({ roomId: r?.roomId ?? undefined, pageSize: 20 }),
    !!r?.roomId,
  );
  async function act() {
    if (!r) return;
    if (op === 'label' && (!reason.trim() || !(label ?? r.displayLabel).trim())) return;
    const path =
      op === 'label'
        ? `/api/v1/residents/${id}/workspace-label`
        : op === 'invite'
          ? `/api/v1/residents/${id}/invitation`
          : `/api/v1/contracts/preparation/residents/${id}/account`;
    const body =
      op === 'label'
        ? { displayLabel: label ?? r.displayLabel, version: r.version, reason }
        : op === 'invite'
          ? { email }
          : { tenantUserId: account };
    if (
      await action.run(
        () => action.command(path, op === 'label' ? 'PUT' : 'POST', body),
        op === 'invite'
          ? 'Đã tiếp nhận yêu cầu lời mời. Theo dõi kết quả gửi email trong trạng thái tài khoản.'
          : undefined,
      )
    ) {
      setOp('');
      setLabel(null);
      setReason('');
    }
  }
  return (
    <Drawer
      anchor="right"
      open
      onClose={action.busy ? undefined : close}
      slotProps={{
        paper: {
          role: 'dialog',
          'aria-labelledby': 'resident-detail-title',
          sx: { width: { xs: '100%', sm: 540 }, maxWidth: '100%', overflowX: 'hidden' },
        },
      }}
    >
      <Stack
        direction="row"
        sx={{
          p: 2,
          alignItems: 'center',
          justifyContent: 'space-between',
          borderBottom: 1,
          borderColor: 'divider',
        }}
      >
        <Typography component="h2" variant="h6" id="resident-detail-title">
          Hồ sơ khách thuê
        </Typography>
        <IconButton aria-label="Đóng chi tiết" disabled={action.busy} onClick={close}>
          <X size={22} />
        </IconButton>
      </Stack>
      <Stack spacing={2} sx={{ p: 2, minWidth: 0, overflowWrap: 'anywhere' }}>
        <OwnerFeedback
          busy={q.isFetching || action.busy}
          error={action.error || q.error || accounts.error || house.error}
          notice={action.notice}
        />
        {r && (
          <>
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Stack spacing={1}>
                <ResidentName resident={r} />
                <ResidentRoom resident={r} />
                <ResidenceSummary resident={r} />
                <Stack direction="row" useFlexGap sx={{ gap: 0.75, flexWrap: 'wrap' }}>
                  <StatusChip label={residentRole(r.residentType)} />
                  <StatusChip label={verificationLabel(r.verificationStatus)} />
                  <StatusChip label={accountLabel(r)} />
                </Stack>
                <Typography variant="caption" color="text.secondary">
                  Xác minh{' '}
                  {r.confirmedAt ? formatInstant(r.confirmedAt) : 'chưa có thời điểm xác nhận'}
                </Typography>
              </Stack>
            </Paper>
            <Paper variant="outlined" sx={{ p: 1.5 }}>
              <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1 }}>
                Hợp đồng & thời gian lưu trú
              </Typography>
              {r.tenancies.length === 0 && (
                <Typography variant="body2" color="text.secondary">
                  Chưa có hợp đồng liên kết.
                </Typography>
              )}
              <Stack spacing={1}>
                {r.tenancies.map((x) => (
                  <Box
                    key={x.contractId}
                    sx={{ p: 1.25, borderRadius: 1, bgcolor: 'action.hover' }}
                  >
                    <Stack
                      direction="row"
                      useFlexGap
                      sx={{
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 1,
                      }}
                    >
                      <Typography variant="body2" sx={{ fontWeight: 650 }}>
                        {kindLabels[x.contractKind ?? ''] ?? 'Hợp đồng'} · {residentRole(x.role)}
                      </Typography>
                      <StatusChip label={tenancyStatus[x.status] ?? 'Chưa xác định'} />
                    </Stack>
                    {tenancyRoomLabel(x) && (
                      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                        {tenancyRoomLabel(x)}
                      </Typography>
                    )}
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ display: 'block', my: 0.75 }}
                    >
                      Dự kiến: {displayContractDate(x.residenceFrom)} –{' '}
                      {x.residenceTo ? displayContractDate(x.residenceTo) : 'Chưa kết thúc'}
                    </Typography>
                    {(x.actualResidenceFrom || x.actualMoveOutDate) && (
                      <Typography variant="caption" sx={{ display: 'block' }}>
                        Vào ở:{' '}
                        {x.actualResidenceFrom
                          ? displayContractDate(x.actualResidenceFrom)
                          : 'Chưa xác định'}
                        {x.actualMoveOutDate &&
                          ` · Rời phòng: ${displayContractDate(x.actualMoveOutDate)}`}
                      </Typography>
                    )}
                    <Button
                      size="small"
                      component={Link}
                      to={`/contracts?contractId=${x.contractId}`}
                    >
                      Xem hợp đồng
                    </Button>
                  </Box>
                ))}
              </Stack>
            </Paper>
            <Accordion variant="outlined" disableGutters>
              <AccordionSummary expandIcon={<ChevronDown size={18} />}>
                <Typography variant="subtitle2">Chỉnh sửa tên hồ sơ</Typography>
              </AccordionSummary>
              <AccordionDetails>
                <Stack spacing={1.5}>
                  <TextField
                    label="Tên hiển thị hồ sơ"
                    value={label ?? r.displayLabel}
                    onChange={(e) => setLabel(e.target.value)}
                    slotProps={{ htmlInput: { maxLength: 150 } }}
                  />
                  <TextField
                    label="Lý do chỉnh sửa"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    slotProps={{ htmlInput: { maxLength: 500 } }}
                  />
                  <Button
                    disabled={
                      action.busy ||
                      q.isFetching ||
                      !reason.trim() ||
                      !(label ?? r.displayLabel).trim()
                    }
                    onClick={() => setOp('label')}
                  >
                    Lưu tên hiển thị
                  </Button>
                </Stack>
              </AccordionDetails>
            </Accordion>
            <Accordion variant="outlined" disableGutters>
              <AccordionSummary expandIcon={<ChevronDown size={18} />}>
                <Typography variant="subtitle2">Quản lý tài khoản & liên hệ</Typography>
              </AccordionSummary>
              <AccordionDetails>
                <Stack spacing={1.5}>
                  {r.contactEmail && (
                    <Typography variant="body2">Email liên hệ: {r.contactEmail}</Typography>
                  )}
                  {r.contactPhone && (
                    <Typography variant="body2">Điện thoại: {r.contactPhone}</Typography>
                  )}
                  <TenantAccountStatus account={r.account} />
                  <Button disabled={q.isFetching} onClick={() => void q.refetch()}>
                    Tải lại trạng thái tài khoản
                  </Button>
                  <TextField
                    select
                    label="Tài khoản Tenant hiện hữu"
                    value={account}
                    onChange={(e) => setAccount(e.target.value)}
                  >
                    <MenuItem value="">Chọn tài khoản</MenuItem>
                    {accounts.data?.map((x) => (
                      <MenuItem key={x.id} value={x.id}>
                        {x.label}
                      </MenuItem>
                    ))}
                  </TextField>
                  <Button
                    disabled={action.busy || !account || r.verificationStatus !== 'Verified'}
                    onClick={() => setOp('link')}
                  >
                    Liên kết tài khoản đã chọn
                  </Button>
                  <TextField
                    type="email"
                    label="Email nhận lời mời"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                  <Button
                    disabled={
                      action.busy ||
                      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
                      !r.tenancies.some((x) => x.status === 'Active')
                    }
                    onClick={() => setOp('invite')}
                  >
                    Gửi lời mời Tenant
                  </Button>
                  <Typography variant="caption">
                    Cần hợp đồng hiệu lực và email đã cấu hình.
                  </Typography>
                </Stack>
              </AccordionDetails>
            </Accordion>
            <Accordion variant="outlined" disableGutters>
              <AccordionSummary expandIcon={<ChevronDown size={18} />}>
                <Typography variant="subtitle2">Hồ sơ cùng phòng</Typography>
              </AccordionSummary>
              <AccordionDetails>
                {!r.roomId && (
                  <Typography variant="body2" color="text.secondary">
                    Chưa liên kết phòng hiện tại.
                  </Typography>
                )}
                {house.data?.items
                  .filter((p) => p.id !== r.id)
                  .map((p) => (
                    <Stack
                      direction="row"
                      key={p.id}
                      sx={{
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 1,
                        py: 0.75,
                      }}
                    >
                      <Box sx={{ minWidth: 0 }}>
                        <ResidentName resident={p} />
                        <Typography variant="caption" color="text.secondary">
                          {residentRole(p.residentType)}
                        </Typography>
                      </Box>
                      <ResidenceSummary resident={p} />
                    </Stack>
                  ))}
                {house.data && house.data.totalCount <= 1 && (
                  <Typography variant="body2" color="text.secondary">
                    Chưa có hồ sơ khác cùng phòng.
                  </Typography>
                )}
                {house.data && house.data.totalCount > house.data.items.length && (
                  <Alert severity="info">Xem thêm qua bộ lọc phòng.</Alert>
                )}
              </AccordionDetails>
            </Accordion>
            <Typography variant="caption" color="text.secondary">
              Xác minh qua Mobile · Không hiển thị CCCD.
            </Typography>
            <IdentityRetentionPanel residentId={r.id} />
          </>
        )}
        <ConfirmDialog
          open={!!op}
          title="Xác nhận cập nhật hồ sơ người ở"
          error={action.error}
          busy={action.busy}
          onClose={() => setOp('')}
          onConfirm={() => void act()}
        >
          Máy chủ sẽ kiểm tra quyền, liên kết và phiên bản hiện tại.
        </ConfirmDialog>
      </Stack>
    </Drawer>
  );
}
function CreateResident({
  initialLocation,
  initialRoom,
  close,
}: {
  initialLocation: string;
  initialRoom: string;
  close: () => void;
}) {
  const [location, setLocation] = useState(initialLocation),
    [room, setRoom] = useState(initialRoom),
    [label, setLabel] = useState(''),
    [type, setType] = useState('1');
  const action = useOwnerAction();
  return (
    <Dialog
      open
      fullWidth
      onClose={() => {
        if (!action.busy) close();
      }}
    >
      <DialogTitle>Thêm người ở</DialogTitle>
      <DialogContent>
        <ValidatedForm
          id="resident-editor"
          onSubmit={(e) => {
            e.preventDefault();
            void action
              .run(() =>
                action.command('/api/v1/capture/residents', 'POST', {
                  roomId: room,
                  displayLabel: label,
                  residentType: Number(type),
                }),
              )
              .then((ok) => {
                if (ok) close();
              });
          }}
        >
          <Stack spacing={2} sx={{ pt: 1 }}>
            <OwnerFeedback {...action} />
            <OwnerLocationPicker
              required
              value={location}
              change={(v) => {
                setLocation(v);
                setRoom('');
              }}
            />
            <OwnerRoomPicker
              key={location}
              required
              location={location}
              value={room}
              change={setRoom}
            />
            <TextField
              required
              label="Tên hiển thị"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              slotProps={{ htmlInput: { maxLength: 150 } }}
            />
            <TextField
              select
              label="Vai trò dự kiến"
              value={type}
              onChange={(e) => setType(e.target.value)}
            >
              <MenuItem value="0">Đại diện</MenuItem>
              <MenuItem value="1">Người ở cùng</MenuItem>
            </TextField>
            <Alert severity="info">
              Vai trò và người ở chính thức theo hợp đồng; thêm hồ sơ không kích hoạt hợp đồng hoặc
              thay đổi trạng thái phòng.
            </Alert>
          </Stack>
        </ValidatedForm>
      </DialogContent>
      <DialogActions>
        <Button disabled={action.busy} onClick={close}>
          Hủy
        </Button>
        <Button disabled={action.busy || !room} type="submit" form="resident-editor">
          Thêm hồ sơ
        </Button>
      </DialogActions>
    </Dialog>
  );
}
