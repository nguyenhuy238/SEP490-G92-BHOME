import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Chip,
  Drawer,
  IconButton,
  MenuItem,
  Paper,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import {
  ArrowRight,
  Building2,
  CheckCheck,
  CircleAlert,
  Clock3,
  FileCheck2,
  Files,
  RefreshCw,
  Search,
  UserRound,
  X,
} from 'lucide-react';
import { useAuth } from '../../../../../../packages/client-core/src/auth';
import {
  residenceClient,
  residenceError,
  residenceKey,
  type OwnerResidenceFilter,
  type OwnerResidencePage,
  type OwnerResidenceQuery,
  type ResidenceClient,
  type ResidenceTask,
} from '../../../../../../packages/client-core/src/residence';
import { displayContractDate } from '../../../../../../packages/client-core/src/contracts';
import { isMockMode } from '../../../services/config';
import { PageHeader } from '../../../components/common/PortalUI';
import { useContractsApi } from '../../contracts/hooks/useContractsApi';
import { OwnerLocationPicker, OwnerRoomPicker } from '../../../components/common/OwnerSelectors';
import { OwnerResidenceRecord } from './OwnerResidenceRecord';

const labels: Record<OwnerResidenceFilter, string> = {
  All: 'Tất cả hồ sơ',
  Required: 'Thuộc diện đăng ký',
  Pending: 'Chưa thực hiện',
  InProgress: 'Đang thực hiện',
  AwaitingConfirmation: 'Chờ xác nhận',
  Confirmed: 'Đã xác nhận',
  Overdue: 'Quá hạn',
  NotRequired: 'Không thuộc diện đăng ký',
};
function residenceBadge(task: ResidenceTask) {
  if (task.registrationRequired === false)
    return { label: labels.NotRequired, color: 'default' as const };
  if (task.status === 'Completed')
    return task.ownerConfirmed
      ? { label: labels.Confirmed, color: 'success' as const }
      : { label: labels.AwaitingConfirmation, color: 'warning' as const };
  return task.status === 'InProgress'
    ? { label: labels.InProgress, color: 'info' as const }
    : { label: labels.Pending, color: 'default' as const };
}
function residenceWarnings(task: ResidenceTask, today: string) {
  if (task.registrationRequired === false) return [];
  const warnings: string[] = [];
  if (
    task.registrationDeadline &&
    task.registrationDeadline < today &&
    !(task.status === 'Completed' && task.ownerConfirmed)
  )
    warnings.push('Quá hạn đăng ký');
  if (task.registrationExpiresOn) {
    const days = (Date.parse(task.registrationExpiresOn) - Date.parse(today)) / 86_400_000;
    if (days < 0) warnings.push('Tạm trú đã hết hạn');
    else if (days <= 15) warnings.push('Tạm trú sắp hết hạn');
  }
  return warnings;
}
export default function OwnerResidenceDashboard() {
  const [params] = useSearchParams();
  const { session } = useAuth();
  const contracts = useContractsApi();
  const api = useMemo(() => residenceClient(contracts.transport), [contracts.transport]);
  if (!session?.roles.includes('Owner'))
    return (
      <Stack spacing={2}>
        <PageHeader title="Theo dõi tạm trú" />
        <Alert severity="error">Chỉ Chủ cơ sở được xem và xác nhận hồ sơ này.</Alert>
      </Stack>
    );
  if (isMockMode)
    return (
      <Stack spacing={2}>
        <PageHeader title="Theo dõi tạm trú" />
        <Alert severity="info">Chuyển sang chế độ API để theo dõi và xác nhận hồ sơ thực tế.</Alert>
      </Stack>
    );
  return (
    <Dashboard
      key={`${session.userId}:${params.get('contractId')}:${params.get('residentId')}`}
      api={api}
    />
  );
}
const initial: OwnerResidenceQuery = {
  page: 1,
  pageSize: 20,
  locationId: '',
  roomId: '',
  search: '',
  filter: 'All',
  sort: 'Priority',
};
function Dashboard({ api }: { api: ResidenceClient }) {
  const [params, setParams] = useSearchParams();
  const contractId = params.get('contractId') ?? '';
  const residentId = params.get('residentId') ?? '';
  const [targetError, setTargetError] = useState('');
  const [targetLoading, setTargetLoading] = useState(!!(contractId || residentId));
  const [query, setQuery] = useState(initial),
    [search, setSearch] = useState(''),
    [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<ResidenceTask | null>(null),
    [drawerBusy, setDrawerBusy] = useState(false);
  useEffect(() => {
    if (!contractId && !residentId) return;
    const controller = new AbortController();
    void Promise.resolve()
      .then(() => api.get(contractId, residentId, controller.signal))
      .then(
        (task) => {
          if (!controller.signal.aborted) setSelected(task);
        },
        (error) => {
          if (!controller.signal.aborted) setTargetError(residenceError(error));
        },
      )
      .finally(() => {
        if (!controller.signal.aborted) setTargetLoading(false);
      });
    return () => controller.abort();
  }, [api, contractId, residentId]);
  const [state, setState] = useState<{
    key: string;
    data?: OwnerResidencePage;
    error?: string;
    revision: number;
  }>({ key: '', revision: -1 });
  const key = JSON.stringify(query);
  const reload = useCallback(() => setRevision((v) => v + 1), []);
  const change = (next: Partial<OwnerResidenceQuery>) =>
    setQuery((current) => ({ ...current, ...next, page: 1 }));
  useEffect(() => {
    const timer = setTimeout(
      () =>
        setQuery((current) =>
          current.search === search.trim()
            ? current
            : { ...current, search: search.trim(), page: 1 },
        ),
      300,
    );
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    const controller = new AbortController();
    void api.ownerPage(query, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) {
          const lastPage = Math.max(1, Math.ceil(data.totalCount / query.pageSize));
          if (query.page > lastPage) setQuery((current) => ({ ...current, page: lastPage }));
          else setState({ key, data, revision });
        }
      },
      (error) => {
        if (!controller.signal.aborted)
          setState((current) => ({
            ...current,
            key,
            revision,
            error: residenceError(error),
          }));
      },
    );
    return () => controller.abort();
  }, [api, key, query, revision]);
  const data = state.key === key ? state.data : undefined,
    loading = state.key !== key || state.revision !== revision;
  const error = state.key === key && state.revision === revision ? state.error : undefined;
  const stats = data?.stats;
  const cards = [
    { filter: 'Required', value: stats?.required, icon: Files, color: 'primary.main' },
    { filter: 'Pending', value: stats?.pending, icon: UserRound, color: 'text.secondary' },
    { filter: 'InProgress', value: stats?.inProgress, icon: Clock3, color: 'info.main' },
    {
      filter: 'AwaitingConfirmation',
      value: stats?.awaitingConfirmation,
      icon: FileCheck2,
      color: 'warning.dark',
    },
    { filter: 'Confirmed', value: stats?.confirmed, icon: CheckCheck, color: 'success.main' },
    { filter: 'Overdue', value: stats?.overdue, icon: CircleAlert, color: 'error.main' },
  ] as const;
  const close = () => {
    if (!drawerBusy) {
      setSelected(null);
      if (contractId || residentId) {
        const next = new URLSearchParams(params);
        next.delete('contractId');
        next.delete('residentId');
        setParams(next, { replace: true });
      }
    }
  };
  const filtered = !!(query.locationId || query.roomId || query.filter !== 'All' || search);
  return (
    <Stack spacing={2.5}>
      {targetLoading && <Typography role="status">Đang mở hồ sơ tạm trú…</Typography>}
      {targetError && <Alert severity="error">{targetError}</Alert>}
      <PageHeader
        title="Theo dõi tạm trú"
        subtitle="Theo dõi tiến độ, đối chiếu minh chứng và xác nhận kết quả của từng người ở."
        actions={
          <Button startIcon={<RefreshCw size={16} />} disabled={loading} onClick={reload}>
            Làm mới
          </Button>
        }
      />
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: {
            xs: 'repeat(2,minmax(0,1fr))',
            md: 'repeat(3,minmax(0,1fr))',
            xl: 'repeat(6,minmax(0,1fr))',
          },
          gap: 1.5,
        }}
      >
        {cards.map((card) => (
          <Paper
            key={card.filter}
            variant="outlined"
            sx={{
              borderRadius: '12px',
              overflow: 'hidden',
              borderColor: query.filter === card.filter ? 'primary.main' : 'divider',
            }}
          >
            <ButtonBase
              aria-label={`${labels[card.filter]}: ${card.value ?? 'đang tải'}`}
              aria-pressed={query.filter === card.filter}
              onClick={() => change({ filter: query.filter === card.filter ? 'All' : card.filter })}
              sx={{
                width: '100%',
                textAlign: 'left',
                display: 'flex',
                justifyContent: 'space-between',
                p: 2,
                minHeight: 104,
                gap: 1,
                alignItems: 'flex-start',
              }}
            >
              <Box>
                <Typography variant="body2" color="text.secondary">
                  {labels[card.filter]}
                </Typography>
                {card.value === undefined ? (
                  <Skeleton width={45} height={40} />
                ) : (
                  <Typography
                    variant="h4"
                    sx={{ mt: 0.5, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}
                  >
                    {card.value.toLocaleString('vi-VN')}
                  </Typography>
                )}
              </Box>
              <Box sx={{ color: card.color }}>
                <card.icon size={22} strokeWidth={1.7} />
              </Box>
            </ButtonBase>
          </Paper>
        ))}
      </Box>
      <Paper variant="outlined" sx={{ borderRadius: '12px', overflow: 'hidden' }}>
        <Stack spacing={1.5} sx={{ p: 2 }}>
          <Stack direction={{ xs: 'column', lg: 'row' }} sx={{ gap: 1.5 }}>
            <TextField
              size="small"
              label="Tìm khách thuê hoặc số phòng"
              placeholder="Nhập họ tên, số phòng…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              slotProps={{
                input: { startAdornment: <Search size={18} style={{ marginRight: 8 }} /> },
              }}
              sx={{ flex: 1.5, minWidth: 200 }}
            />
            <OwnerLocationPicker
              value={query.locationId}
              change={(locationId) => change({ locationId, roomId: '' })}
            />
            <OwnerRoomPicker
              location={query.locationId}
              value={query.roomId}
              change={(roomId) => change({ roomId })}
            />
            <TextField
              select
              size="small"
              label="Trạng thái"
              value={query.filter}
              onChange={(e) => change({ filter: e.target.value as OwnerResidenceFilter })}
              sx={{ minWidth: 200 }}
            >
              {Object.entries(labels).map(([value, label]) => (
                <MenuItem key={value} value={value}>
                  {label}
                </MenuItem>
              ))}
            </TextField>
          </Stack>
          <Stack
            direction="row"
            sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap' }}
          >
            <Typography variant="body2" color="text.secondary">
              {data ? `${data.totalCount.toLocaleString('vi-VN')} hồ sơ` : 'Đang tải hồ sơ'} ·{' '}
              {query.locationId ? 'Cơ sở đã chọn' : 'Tất cả cơ sở'}
            </Typography>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              {filtered && (
                <Button
                  size="small"
                  startIcon={<X size={15} />}
                  onClick={() => {
                    setSearch('');
                    setQuery(initial);
                  }}
                >
                  Xóa bộ lọc
                </Button>
              )}
              <TextField
                select
                size="small"
                label="Sắp xếp"
                value={query.sort}
                onChange={(e) => change({ sort: e.target.value as OwnerResidenceQuery['sort'] })}
                sx={{ minWidth: 195 }}
              >
                <MenuItem value="Priority">Cần xử lý trước</MenuItem>
                <MenuItem value="Resident">Tên khách thuê</MenuItem>
                <MenuItem value="Room">Cơ sở / phòng</MenuItem>
                <MenuItem value="Deadline">Hạn đăng ký gần nhất</MenuItem>
                <MenuItem value="Recent">Cư trú mới nhất</MenuItem>
              </TextField>
            </Stack>
          </Stack>
        </Stack>
        {error && (
          <Alert
            severity="error"
            action={<Button onClick={reload}>Thử lại</Button>}
            sx={{ mx: 2, mb: 2 }}
          >
            {error}
          </Alert>
        )}
        <TableContainer>
          <Table
            size="small"
            aria-label="Danh sách hồ sơ đăng ký tạm trú"
            sx={{
              '& th': { bgcolor: 'action.hover', whiteSpace: 'nowrap', py: 1.5 },
              '& td': { py: 1.5 },
            }}
          >
            <TableHead>
              <TableRow>
                <TableCell>Khách thuê</TableCell>
                <TableCell>Cơ sở / phòng</TableCell>
                <TableCell sx={{ display: { xs: 'none', lg: 'table-cell' } }}>Vai trò</TableCell>
                <TableCell sx={{ display: { xs: 'none', xl: 'table-cell' } }}>
                  Cư trú thực tế
                </TableCell>
                <TableCell>Trạng thái</TableCell>
                <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                  Hạn đăng ký
                </TableCell>
                <TableCell sx={{ display: { xs: 'none', xl: 'table-cell' } }}>
                  Hết hạn tạm trú
                </TableCell>
                <TableCell align="right">Thao tác</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {loading && !data
                ? Array.from({ length: 5 }, (_, i) => (
                    <TableRow key={i}>
                      {Array.from({ length: 8 }, (_, j) => (
                        <TableCell key={j}>
                          <Skeleton />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                : data?.items.map((task) => {
                    const badge = residenceBadge(task);
                    const warnings = residenceWarnings(task, data.businessDate);
                    return (
                      <TableRow
                        key={residenceKey(task)}
                        hover
                        onClick={() => setSelected(task)}
                        sx={{ cursor: 'pointer' }}
                      >
                        <TableCell>
                          <Typography variant="body2" sx={{ fontWeight: 600 }}>
                            {task.residentLabel}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Typography variant="body2">{task.locationName ?? 'Cơ sở'}</Typography>
                          <Typography variant="caption" color="text.secondary">
                            Phòng {task.roomNumber}
                          </Typography>
                        </TableCell>
                        <TableCell sx={{ display: { xs: 'none', lg: 'table-cell' } }}>
                          {task.residentRole === 'Representative'
                            ? 'Người đại diện'
                            : 'Thành viên cùng ở'}
                        </TableCell>
                        <TableCell sx={{ display: { xs: 'none', xl: 'table-cell' } }}>
                          {task.actualResidenceFrom
                            ? displayContractDate(task.actualResidenceFrom)
                            : 'Chưa ghi nhận'}
                        </TableCell>
                        <TableCell>
                          <Stack spacing={0.5} sx={{ alignItems: 'flex-start' }}>
                            <Chip
                              size="small"
                              color={badge.color}
                              label={badge.label}
                              variant="outlined"
                            />
                            {warnings.map((warning) => (
                              <Typography
                                key={warning}
                                variant="caption"
                                sx={{
                                  color: warning.includes('sắp') ? 'warning.dark' : 'error.main',
                                }}
                              >
                                {warning}
                              </Typography>
                            ))}
                          </Stack>
                        </TableCell>
                        <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                          {task.registrationDeadline
                            ? displayContractDate(task.registrationDeadline)
                            : '—'}
                        </TableCell>
                        <TableCell sx={{ display: { xs: 'none', xl: 'table-cell' } }}>
                          {task.registrationExpiresOn
                            ? displayContractDate(task.registrationExpiresOn)
                            : '—'}
                        </TableCell>
                        <TableCell align="right">
                          <Button
                            size="small"
                            aria-label={`Xem hồ sơ ${task.residentLabel}`}
                            endIcon={<ArrowRight size={15} />}
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelected(task);
                            }}
                          >
                            Chi tiết
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
              {!loading && !error && !data?.items.length && (
                <TableRow>
                  <TableCell colSpan={8}>
                    <Stack spacing={1} sx={{ py: 7, alignItems: 'center' }}>
                      <Building2 size={30} />
                      <Typography sx={{ fontWeight: 600 }}>Chưa có hồ sơ phù hợp</Typography>
                      <Typography variant="body2" color="text.secondary">
                        Thử thay đổi từ khóa hoặc xóa bộ lọc để xem thêm hồ sơ.
                      </Typography>
                    </Stack>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePagination
          component="div"
          count={data?.totalCount ?? 0}
          page={query.page - 1}
          rowsPerPage={query.pageSize}
          rowsPerPageOptions={[10, 20, 50]}
          labelRowsPerPage="Hồ sơ mỗi trang"
          labelDisplayedRows={({ from, to, count }) => `${from}–${to} / ${count}`}
          onPageChange={(_, page) => setQuery((current) => ({ ...current, page: page + 1 }))}
          onRowsPerPageChange={(e) => change({ pageSize: Number(e.target.value) })}
        />
      </Paper>
      <Typography variant="caption" color="text.secondary">
        Khách thuê đăng ký trên VNeID bên ngoài BHOME. Xác nhận chỗ ở và xác nhận kết quả trong
        BHOME là hai thao tác riêng.
      </Typography>
      <Drawer
        anchor="right"
        open={!!selected}
        onClose={close}
        slotProps={{ paper: { sx: { width: { xs: '100%', sm: 560 }, maxWidth: '100%' } } }}
      >
        <Stack
          direction="row"
          sx={{
            alignItems: 'center',
            justifyContent: 'space-between',
            px: 3,
            py: 2,
            borderBottom: 1,
            borderColor: 'divider',
            position: 'sticky',
            top: 0,
            bgcolor: 'background.paper',
            zIndex: 1,
          }}
        >
          <Box>
            <Typography variant="h6">Hồ sơ tạm trú</Typography>
            <Typography variant="body2" color="text.secondary">
              {selected?.residentLabel}
            </Typography>
          </Box>
          <IconButton aria-label="Đóng chi tiết hồ sơ" disabled={drawerBusy} onClick={close}>
            <X size={20} />
          </IconButton>
        </Stack>
        {selected && (
          <OwnerResidenceRecord
            key={residenceKey(selected)}
            api={api}
            contractId={selected.contractId}
            residentId={selected.residentId}
            listRecord={selected}
            onSaved={reload}
            onBusyChange={setDrawerBusy}
          />
        )}
      </Drawer>
    </Stack>
  );
}
