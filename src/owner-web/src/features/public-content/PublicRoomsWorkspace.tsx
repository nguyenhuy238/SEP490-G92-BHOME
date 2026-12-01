import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useOwnerQuery } from '../../hooks/useOwnerWorkspace';
import { OwnerFeedback } from '../../components/common/OwnerWorkspace';
import type { LocalRoomDefaultsData } from '../../../../../packages/client-core/src/locationSetup';
import type { SetupDocument } from '../../../../../packages/client-core/src/propertySetup';
import {
  usePublicContentSession,
  usePublicSessionValue,
  type PublicContentSession,
} from './publicContentSession';
import { usePublicContentAction } from './usePublicContentAction';

interface PublicRoom {
  roomId: string;
  roomNumber: string;
  description: string;
  amenities: string[];
  indicativePrice: number | string | null;
  photos: { index: number }[];
  version: number;
  published: boolean;
  publicationStatus: string;
}
interface PreviewRow {
  roomId: string;
  roomNumber: string;
  currentVersion: number;
  status: 'Ready' | 'Conflict' | 'Skipped' | 'Applied';
  changes: { field: string; oldValue: string; newValue: string; conflict: boolean }[];
  issue: string | null;
}
interface Preview {
  previewHash: string;
  rooms: PreviewRow[];
}
interface PublicTypeTemplate {
  locationId: string;
  roomTypeId: string;
  version: number;
  publicOverride: {
    description: string;
    amenities: string[];
    indicativePrice: number | null;
  } | null;
}
function TypeTemplateEditor({
  location,
  typeId,
  onDirty,
  bulkBusy,
  session,
}: {
  location: string;
  typeId: string;
  onDirty: (dirty: boolean) => void;
  bulkBusy: boolean;
  session: PublicContentSession;
}) {
  const path = `/api/v1/public-content/locations/${location}/room-types/${typeId}`;
  const query = useOwnerQuery<PublicTypeTemplate>(
    ['public-content', 'room-types', location, typeId],
    path,
  );
  return (
    <>
      <OwnerFeedback busy={query.isFetching} error={query.error} />
      {!!query.error && (
        <Button disabled={bulkBusy} onClick={() => void query.refetch()}>
          Tải lại mẫu công khai
        </Button>
      )}
      {query.data && typeof query.data.version === 'number' && (
        <TypeTemplateForm
          key={typeId}
          path={path}
          template={query.data}
          session={session}
          onDirty={onDirty}
          bulkBusy={bulkBusy}
          reload={() => void query.refetch()}
          reloadFailed={!!query.error}
        />
      )}
    </>
  );
}
function templateForm(template: PublicTypeTemplate) {
  return {
    baseline: template,
    description: template.publicOverride?.description ?? '',
    amenities: (template.publicOverride?.amenities ?? []).join('\n'),
    price:
      template.publicOverride?.indicativePrice == null
        ? ''
        : String(template.publicOverride.indicativePrice),
  };
}
function templateFormDirty(form: ReturnType<typeof templateForm>) {
  const initial = templateForm(form.baseline);
  return (
    form.description !== initial.description ||
    form.amenities !== initial.amenities ||
    form.price !== initial.price
  );
}
function TypeTemplateForm({
  path,
  template,
  session,
  onDirty,
  reload,
  reloadFailed,
  bulkBusy,
}: {
  path: string;
  template: PublicTypeTemplate;
  session: PublicContentSession;
  onDirty: (dirty: boolean) => void;
  reload: () => void;
  reloadFailed: boolean;
  bulkBusy: boolean;
}) {
  const [form, setForm] = usePublicSessionValue(
    session,
    `template:${path}`,
    templateForm(template),
    templateFormDirty,
  );
  const { baseline, description, amenities, price } = form;
  const action = usePublicContentAction(session, path);
  const values = amenities
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean);
  const valid =
    description.length <= 2000 &&
    values.length <= 50 &&
    values.every((item) => item.length <= 100) &&
    (!price || (/^\d+$/.test(price) && Number.isSafeInteger(Number(price))));
  const dirty = templateFormDirty(form);
  const conflict = dirty && template.version > baseline.version;
  function accept(saved: PublicTypeTemplate) {
    setForm(templateForm(saved));
  }
  useEffect(() => {
    if (!dirty && template.version >= baseline.version && template !== baseline)
      setForm(templateForm(template));
  }, [dirty, template, baseline, setForm]);
  useEffect(() => {
    onDirty(dirty || action.busy);
    return () => onDirty(false);
  }, [dirty, action.busy, onDirty]);
  useEffect(() => {
    if (!dirty && !action.busy) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty, action.busy]);
  return (
    <Stack spacing={1} sx={{ mt: 2 }}>
      <Typography variant="subtitle2">Mẫu nội dung công khai tùy chỉnh</Typography>
      <OwnerFeedback busy={action.busy} error={action.error} notice={action.notice} />
      {(!!action.error || reloadFailed) && (
        <Button disabled={action.busy || bulkBusy} onClick={reload}>
          Tải lại mẫu để đối chiếu
        </Button>
      )}
      {conflict && (
        <Alert severity="warning">
          Mẫu đã thay đổi trên máy chủ. Bản chỉnh sửa của bạn vẫn được giữ.
          <Typography variant="body2">
            {template.publicOverride?.description || 'Chưa có mô tả tùy chỉnh'}
          </Typography>
          <Button
            disabled={action.busy || bulkBusy}
            onClick={() => setForm((current) => ({ ...current, baseline: template }))}
          >
            Giữ chỉnh sửa của tôi và xem xét lưu lại
          </Button>
          <Button disabled={action.busy || bulkBusy} onClick={() => accept(template)}>
            Dùng mẫu trên máy chủ
          </Button>
        </Alert>
      )}
      <TextField
        label="Mô tả mẫu công khai"
        multiline
        minRows={2}
        value={description}
        disabled={action.busy || bulkBusy}
        onChange={(event) =>
          setForm((current) => ({ ...current, description: event.target.value }))
        }
      />
      <TextField
        label="Tiện nghi mẫu công khai"
        multiline
        minRows={2}
        value={amenities}
        disabled={action.busy || bulkBusy}
        onChange={(event) => setForm((current) => ({ ...current, amenities: event.target.value }))}
      />
      <TextField
        label="Giá mẫu công khai (VND)"
        value={price}
        disabled={action.busy || bulkBusy}
        onChange={(event) => setForm((current) => ({ ...current, price: event.target.value }))}
        helperText="Để trống để lấy chính sách giá có hiệu lực của từng phòng khi áp dụng mẫu."
      />
      <Button
        variant="outlined"
        disabled={!valid || action.busy || bulkBusy || conflict || !dirty || reloadFailed}
        onClick={() =>
          void action.run(async () => {
            const saved = await action.command<PublicTypeTemplate>(path, 'PUT', {
              description,
              amenities: values,
              indicativePrice: price ? Number(price) : null,
              expectedVersion: baseline.version,
            });
            accept(saved);
          }, 'Đã lưu mẫu công khai. Chưa áp dụng vào phòng hoặc xuất bản.')
        }
      >
        Lưu mẫu công khai
      </Button>
      {dirty && (
        <Button disabled={action.busy || bulkBusy} onClick={() => accept(template)}>
          Hủy thay đổi mẫu
        </Button>
      )}
    </Stack>
  );
}
type Field = 'description' | 'amenities' | 'indicativePrice';
type Mode = 'Room' | 'RoomDefaults' | 'Manual' | 'Publish' | 'Unpublish';
const fields: { id: Field; label: string }[] = [
  { id: 'description', label: 'Mô tả phòng' },
  { id: 'amenities', label: 'Tiện nghi' },
  { id: 'indicativePrice', label: 'Giá tham khảo' },
];
const labels: Record<string, string> = {
  description: 'Mô tả phòng',
  amenities: 'Tiện nghi',
  indicativePrice: 'Giá tham khảo',
  published: 'Đăng lên website',
};
const MAX_BULK_ROOMS = 100;
const issues: Record<string, string> = {
  stale_version: 'Phòng vừa được sửa; tải lại dữ liệu',
  stale_source_version: 'Phòng hoặc loại phòng nguồn đã thay đổi',
  source_not_in_location: 'Nguồn không còn thuộc cơ sở',
  source_not_active: 'Loại phòng đã ngừng sử dụng',
  room_defaults_not_assigned: 'Phòng không thuộc loại phòng đã chọn',
  room_not_in_location: 'Phòng không thuộc cơ sở này',
  public_location_not_published: 'Đăng thông tin cơ sở lên website trước',
  public_room_incomplete: 'Phòng cần mô tả trước khi đăng',
};

export function PublicRoomsWorkspace({
  location,
  onEdit,
  onTemplateBlocked,
  onBulkBusy,
}: {
  location: string;
  onEdit: (roomId: string) => void;
  onTemplateBlocked?: (blocked: boolean) => void;
  onBulkBusy?: (busy: boolean) => void;
}) {
  const query = useOwnerQuery<PublicRoom[]>(
    ['public-content', 'rooms', location],
    `/api/v1/public-content/locations/${location}/rooms`,
  );
  const defaults = useOwnerQuery<SetupDocument<LocalRoomDefaultsData>[]>(
    ['public-room-defaults', location],
    `/api/v1/locations/${location}/room-defaults`,
  );
  const suggestions = useOwnerQuery<{
    rooms: { roomId: string; roomTypeId: string | null; effectiveRent?: number | null }[];
  }>(
    ['public-content', 'suggestions', location],
    `/api/v1/public-content/locations/${location}/suggestions`,
  );
  const session = usePublicContentSession();
  const key = `bulk:${location}`;
  const [typeFilter, setTypeFilter] = usePublicSessionValue(session, `${key}:type`, '');
  const [templateDirty, setTemplateDirty] = useState(false);
  useEffect(() => {
    onTemplateBlocked?.(templateDirty);
    return () => onTemplateBlocked?.(false);
  }, [templateDirty, onTemplateBlocked]);
  const [selected, setSelected] = usePublicSessionValue<string[]>(session, `${key}:selected`, []);
  const [search, setSearch] = usePublicSessionValue(session, `${key}:search`, '');
  const [status, setStatus] = usePublicSessionValue(session, `${key}:status`, 'all');
  const [mode, setMode] = usePublicSessionValue<Mode>(session, `${key}:mode`, 'RoomDefaults');
  const [sourceId, setSourceId] = usePublicSessionValue(session, `${key}:source`, '');
  const [chosenFields, setChosenFields] = usePublicSessionValue<Field[]>(session, `${key}:fields`, [
    'description',
    'amenities',
    'indicativePrice',
  ]);
  const [fillEmpty, setFillEmpty] = usePublicSessionValue(session, `${key}:fill-empty`, true);
  const [description, setDescription] = usePublicSessionValue(session, `${key}:description`, '');
  const [amenities, setAmenities] = usePublicSessionValue(session, `${key}:amenities`, '');
  const [price, setPrice] = usePublicSessionValue(session, `${key}:price`, '');
  // Approval of a preview is tied to the mounted review. Never restore it
  // from a session draft after navigation or an uncertain operation.
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewRequest, setPreviewRequest] = useState<Record<string, unknown> | null>(null);
  const [results, setResults] = usePublicSessionValue<PreviewRow[] | null>(
    session,
    `${key}:results`,
    null,
  );
  const action = usePublicContentAction(session, key);
  useEffect(() => {
    onBulkBusy?.(action.busy);
    return () => onBulkBusy?.(false);
  }, [action.busy, onBulkBusy]);
  useEffect(() => {
    if (!action.busy) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [action.busy]);
  const bulkPanel = useRef<HTMLDivElement>(null);
  const rooms = query.data ?? [];
  const roomsUnavailable = !query.data || query.isError || query.isFetching;
  const typeUnavailable =
    !!typeFilter && (!suggestions.data || suggestions.isError || suggestions.isFetching);
  const defaultsUnavailable = !defaults.data || defaults.isError || defaults.isFetching;
  const bulkUnavailable =
    roomsUnavailable || typeUnavailable || (mode === 'RoomDefaults' && defaultsUnavailable);
  const visibleRooms = rooms.filter((item) => {
    const state = item.published
      ? 'published'
      : item.publicationStatus === 'Hidden'
        ? 'hidden'
        : 'draft';
    return (
      (!typeFilter ||
        suggestions.data?.rooms?.some(
          (entry) => entry.roomId === item.roomId && entry.roomTypeId === typeFilter,
        )) &&
      item.roomNumber.toLocaleLowerCase('vi').includes(search.trim().toLocaleLowerCase('vi')) &&
      (status === 'all' ||
        status === state ||
        (status === 'incomplete' && !item.description?.trim()))
    );
  });
  const visibleSelected = visibleRooms.filter((item) => selected.includes(item.roomId));
  const roomDefaults = (defaults.data ?? []).filter((item) => item.status === 'Recorded');
  const suggestedAmenities = [
    ...new Set(roomDefaults.flatMap((item) => item.data.defaults.amenities ?? [])),
  ].sort((a, b) => a.localeCompare(b, 'vi'));
  const selectedRooms = rooms.filter((item) => selected.includes(item.roomId));
  const source =
    mode === 'Room'
      ? rooms.find((item) => item.roomId === sourceId)
      : roomDefaults.find((item) => item.id === sourceId);

  const toggle = (id: string, checked: boolean) => {
    setSelected((current) =>
      checked
        ? [...new Set([...current, id])].slice(0, MAX_BULK_ROOMS)
        : current.filter((item) => item !== id),
    );
    setPreview(null);
    setResults(null);
  };
  function resetPreview() {
    setPreview(null);
    setPreviewRequest(null);
    setResults(null);
  }
  function requestBody() {
    return {
      mode,
      targets: selectedRooms.map((item) => ({
        roomId: item.roomId,
        expectedVersion: item.version,
      })),
      sourceId: mode === 'Room' || mode === 'RoomDefaults' ? sourceId : null,
      sourceVersion: source && 'version' in source ? source.version : null,
      fields: mode === 'Publish' || mode === 'Unpublish' ? [] : chosenFields,
      fillEmptyOnly: fillEmpty,
      description: mode === 'Manual' ? description : null,
      amenities:
        mode === 'Manual'
          ? amenities
              .split('\n')
              .map((s) => s.trim())
              .filter(Boolean)
          : null,
      indicativePrice: mode === 'Manual' && price ? Number(price) : null,
    };
  }
  const valid =
    !bulkUnavailable &&
    selectedRooms.length > 0 &&
    (mode === 'Publish' ||
      mode === 'Unpublish' ||
      (chosenFields.length > 0 && (mode === 'Manual' || !!source))) &&
    (mode !== 'Manual' ||
      (description.length <= 2000 &&
        amenities.split('\n').filter(Boolean).length <= 50 &&
        amenities.split('\n').every((s) => s.trim().length <= 100) &&
        (!price || (/^\d+$/.test(price) && Number.isSafeInteger(Number(price))))));
  async function createPreview() {
    if (action.busy || templateDirty || !valid) return;
    const body = requestBody();
    await action.run(async () => {
      resetPreview();
      const result = await action.command<Preview>(
        `/api/v1/public-content/locations/${location}/rooms/bulk/preview`,
        'POST',
        body,
      );
      setPreview(result);
      setPreviewRequest(body);
      setResults(null);
    }, 'Đã kiểm tra các thay đổi dự kiến. Chưa lưu hoặc đăng lên website.');
  }
  async function apply() {
    if (action.busy || templateDirty || !valid || !preview || !previewRequest) return;
    if (JSON.stringify(requestBody()) !== JSON.stringify(previewRequest)) {
      resetPreview();
      return;
    }
    await action.run(async () => {
      const result = await action.command<{ rooms: PreviewRow[] }>(
        `/api/v1/public-content/locations/${location}/rooms/bulk/apply`,
        'POST',
        { ...previewRequest, previewHash: preview.previewHash },
      );
      setResults(result.rooms);
      setPreview(null);
      setPreviewRequest(null);
      setSelected([]);
      await query.refetch();
    }, 'Đã xử lý những phòng hợp lệ. Kiểm tra kết quả từng phòng bên dưới.');
  }
  return (
    <Stack spacing={2}>
      <OwnerFeedback
        busy={query.isFetching || action.busy}
        error={query.error || defaults.error}
        notice={action.notice}
      />
      {!!action.error && <Alert severity="error">{action.error}</Alert>}
      {query.isError && (
        <Alert severity="warning">
          {query.data
            ? 'Danh sách đang hiển thị dữ liệu lần tải trước. Tải lại trước khi chỉnh sửa hoặc xử lý hàng loạt.'
            : 'Chưa tải được danh sách phòng. Tải lại để xem dữ liệu.'}
        </Alert>
      )}
      {defaults.isError && (
        <Button
          disabled={defaults.isFetching || action.busy}
          onClick={() => {
            resetPreview();
            void defaults.refetch();
          }}
        >
          Tải lại loại phòng
        </Button>
      )}
      {action.busy && (
        <Alert severity="info">
          Đang xử lý hàng loạt. Chờ kết quả trước khi thay đổi lựa chọn, chỉnh sửa mẫu hoặc chuyển
          cơ sở.
        </Alert>
      )}
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Typography variant="h6">Chuẩn bị nội dung theo loại phòng</Typography>
        <Typography variant="body2" color="text.secondary">
          Dùng mẫu loại phòng đã lưu tại cơ sở. Mặc định chỉ điền trường còn trống, giữ nội dung
          riêng từng phòng và không tự xuất bản.
        </Typography>
        {suggestions.isError && (
          <Alert
            severity="warning"
            action={
              <Button
                disabled={action.busy}
                onClick={() => {
                  resetPreview();
                  void suggestions.refetch();
                }}
              >
                Thử lại
              </Button>
            }
          >
            Chưa tải được danh sách phòng theo loại.
          </Alert>
        )}
        <Stack
          direction={{ xs: 'column', md: 'row' }}
          spacing={1}
          sx={{ mt: 1, alignItems: { md: 'center' } }}
        >
          <TextField
            select
            size="small"
            label="Lọc theo loại phòng"
            value={typeFilter}
            disabled={templateDirty || action.busy}
            sx={{ minWidth: 0, width: { xs: '100%', md: 250 } }}
            onChange={(e) => {
              setTypeFilter(e.target.value);
              setSelected([]);
              resetPreview();
            }}
          >
            <MenuItem value="">Tất cả loại phòng</MenuItem>
            {roomDefaults.map((item) => (
              <MenuItem key={item.id} value={item.id}>
                {item.data.name}
              </MenuItem>
            ))}
          </TextField>
          <Button
            sx={{ flexShrink: 0, alignSelf: { xs: 'stretch', md: 'center' } }}
            disabled={
              roomsUnavailable ||
              typeUnavailable ||
              defaultsUnavailable ||
              !typeFilter ||
              !visibleRooms.length ||
              action.busy ||
              templateDirty
            }
            onClick={() => {
              setMode('RoomDefaults');
              setSourceId(typeFilter);
              setFillEmpty(true);
              setChosenFields(['description', 'amenities', 'indicativePrice']);
              setSelected(visibleRooms.slice(0, MAX_BULK_ROOMS).map((item) => item.roomId));
              resetPreview();
              bulkPanel.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
            }}
          >
            Chuẩn bị áp dụng mẫu cho phòng cùng loại
          </Button>
        </Stack>
        {roomDefaults
          .filter((item) => item.id === typeFilter)
          .map((item) => (
            <Box key={item.id} sx={{ mt: 1 }}>
              <Typography variant="subtitle2">{item.data.name}</Typography>
              <Typography variant="body2">{item.data.description}</Typography>
              <Typography variant="body2">{item.data.defaults.amenities?.join(' · ')}</Typography>
              <Typography variant="body2">
                Giá thuê hiện hành được xác định riêng cho từng phòng từ chính sách giá.
                {item.data.defaults.referenceRent != null
                  ? ' Giá cấu hình loại phòng không được tự động coi là giá thuê hiện hành.'
                  : ''}
              </Typography>
            </Box>
          ))}
      </Paper>
      {typeFilter && (
        <Paper variant="outlined" sx={{ p: 2 }}>
          <TypeTemplateEditor
            key={typeFilter}
            location={location}
            typeId={typeFilter}
            session={session}
            onDirty={setTemplateDirty}
            bulkBusy={action.busy}
          />
        </Paper>
      )}
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: 'repeat(2,minmax(0,1fr))', md: 'repeat(4,minmax(0,1fr))' },
          gap: 1,
        }}
      >
        {[
          ['Tổng số phòng', rooms.length],
          ['Đang đăng', rooms.filter((item) => item.published).length],
          ['Chưa đăng', rooms.filter((item) => !item.published).length],
          ['Thiếu mô tả', rooms.filter((item) => !item.description?.trim()).length],
        ].map(([label, value]) => (
          <Paper key={label} variant="outlined" sx={{ p: { xs: 1, sm: 1.5 }, minWidth: 0 }}>
            <Typography variant="body2" color="text.secondary">
              {label}
            </Typography>
            <Typography variant="h5">{roomsUnavailable ? '—' : value}</Typography>
          </Paper>
        ))}
      </Box>
      <Stack
        direction={{ xs: 'column', md: 'row' }}
        spacing={1}
        sx={{ alignItems: { md: 'center' } }}
      >
        <TextField
          size="small"
          label="Tìm số phòng"
          value={search}
          disabled={action.busy}
          sx={{ flex: 1, minWidth: 0 }}
          onChange={(e) => setSearch(e.target.value)}
        />
        <TextField
          select
          size="small"
          label="Lọc trạng thái"
          value={status}
          disabled={action.busy}
          onChange={(e) => setStatus(e.target.value)}
          sx={{ minWidth: 0, width: { xs: '100%', md: 180 } }}
        >
          <MenuItem value="all">Tất cả</MenuItem>
          <MenuItem value="published">Đang đăng</MenuItem>
          <MenuItem value="draft">Bản nháp</MenuItem>
          <MenuItem value="hidden">Đã ẩn</MenuItem>
          <MenuItem value="incomplete">Thiếu mô tả</MenuItem>
        </TextField>
        <Button
          sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}
          disabled={!selected.length || action.busy}
          onClick={() => {
            setSelected([]);
            resetPreview();
          }}
        >
          Bỏ chọn tất cả
        </Button>
      </Stack>
      <Stack
        direction="row"
        sx={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}
      >
        <Typography variant="h6">
          Danh sách phòng
          {roomsUnavailable || typeUnavailable
            ? ''
            : ` · ${visibleRooms.length}/${rooms.length} phòng`}
        </Typography>
        <Button
          disabled={query.isFetching || action.busy}
          onClick={() => {
            resetPreview();
            void query.refetch();
          }}
        >
          Tải lại danh sách
        </Button>
      </Stack>
      <Paper
        variant="outlined"
        sx={{ p: 1, position: 'sticky', top: 0, zIndex: 2, bgcolor: 'background.paper' }}
      >
        <Stack
          direction="row"
          sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}
        >
          <Box role="status" aria-live="polite">
            <Typography variant="subtitle2">Đã chọn {selectedRooms.length} phòng</Typography>
            {selectedRooms.length > visibleSelected.length && (
              <Typography variant="caption" color="text.secondary">
                {selectedRooms.length - visibleSelected.length} phòng ngoài bộ lọc
              </Typography>
            )}
          </Box>
          <Button
            variant="contained"
            size="small"
            disabled={bulkUnavailable || !selectedRooms.length || action.busy}
            onClick={() =>
              bulkPanel.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
            }
          >
            Thao tác hàng loạt
          </Button>
        </Stack>
      </Paper>
      <TableContainer
        component={Paper}
        variant="outlined"
        sx={{ maxWidth: '100%', maxHeight: { xs: 280, sm: 320, lg: 360 }, overflow: 'auto' }}
      >
        <Table
          stickyHeader
          size="small"
          aria-label="Danh sách nội dung phòng"
          sx={{ minWidth: 570, '& .MuiTableCell-root': { py: 0.5 } }}
        >
          <TableHead>
            <TableRow>
              <TableCell padding="checkbox">
                <Checkbox
                  slotProps={{ input: { 'aria-label': 'Chọn tối đa 100 phòng' } }}
                  disabled={action.busy || roomsUnavailable || typeUnavailable}
                  checked={
                    visibleRooms.length > 0 && visibleSelected.length === visibleRooms.length
                  }
                  indeterminate={
                    visibleSelected.length > 0 && visibleSelected.length < visibleRooms.length
                  }
                  onChange={(e) => {
                    setSelected(
                      e.target.checked
                        ? [
                            ...new Set([...selected, ...visibleRooms.map((item) => item.roomId)]),
                          ].slice(0, MAX_BULK_ROOMS)
                        : selected.filter((id) => !visibleRooms.some((item) => item.roomId === id)),
                    );
                    resetPreview();
                  }}
                />
              </TableCell>
              <TableCell>Phòng</TableCell>
              <TableCell>Trạng thái</TableCell>
              <TableCell>Ảnh</TableCell>
              <TableCell>Giá tham khảo/tháng</TableCell>
              <TableCell>Thao tác</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {visibleRooms.map((item) => (
              <TableRow key={item.roomId}>
                <TableCell padding="checkbox">
                  <Checkbox
                    slotProps={{ input: { 'aria-label': `Chọn phòng ${item.roomNumber}` } }}
                    checked={selected.includes(item.roomId)}
                    disabled={
                      action.busy ||
                      roomsUnavailable ||
                      typeUnavailable ||
                      (selected.length >= MAX_BULK_ROOMS && !selected.includes(item.roomId))
                    }
                    onChange={(e) => toggle(item.roomId, e.target.checked)}
                  />
                </TableCell>
                <TableCell>Phòng {item.roomNumber}</TableCell>
                <TableCell>
                  {item.published
                    ? 'Đang đăng'
                    : item.publicationStatus === 'Hidden'
                      ? 'Đã ẩn'
                      : 'Bản nháp'}
                </TableCell>
                <TableCell>{item.photos.length} ảnh</TableCell>
                <TableCell>
                  {item.indicativePrice == null
                    ? 'Chưa có'
                    : `${new Intl.NumberFormat('vi-VN').format(Number(item.indicativePrice))} ₫`}
                </TableCell>
                <TableCell>
                  <Button
                    size="small"
                    disabled={action.busy || templateDirty || roomsUnavailable}
                    onClick={() => onEdit(item.roomId)}
                  >
                    Chỉnh sửa
                  </Button>
                </TableCell>
              </TableRow>
            ))}
            {!visibleRooms.length && (
              <TableRow>
                <TableCell colSpan={6}>
                  {query.isError
                    ? 'Không thể tải danh sách phòng.'
                    : query.isFetching || !query.data
                      ? 'Đang tải danh sách phòng…'
                      : typeUnavailable
                        ? 'Chưa có dữ liệu phân loại phòng.'
                        : rooms.length
                          ? 'Không có phòng phù hợp bộ lọc.'
                          : 'Chưa có phòng tại cơ sở.'}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>
      <Paper
        ref={bulkPanel}
        variant="outlined"
        sx={{ p: { xs: 1.5, md: 2 }, scrollMarginTop: '80px' }}
      >
        <Stack spacing={2}>
          <Typography variant="h6">Thao tác với {selectedRooms.length} phòng đã chọn</Typography>
          {rooms.length > MAX_BULK_ROOMS && (
            <Typography variant="body2" color="text.secondary">
              Mỗi lượt xử lý tối đa {MAX_BULK_ROOMS} phòng. Bạn có thể bỏ chọn và chọn tiếp các
              phòng còn lại.
            </Typography>
          )}
          <TextField
            select
            size="small"
            label="Cách áp dụng"
            value={mode}
            disabled={action.busy}
            onChange={(e) => {
              setMode(e.target.value as Mode);
              setSourceId('');
              resetPreview();
            }}
          >
            <MenuItem value="RoomDefaults">Áp dụng theo loại phòng</MenuItem>
            <MenuItem value="Room">Sao chép từ phòng khác</MenuItem>
            <MenuItem value="Manual">Chỉnh sửa hàng loạt</MenuItem>
            <MenuItem value="Publish">Đăng lên website</MenuItem>
            <MenuItem value="Unpublish">Ẩn khỏi website</MenuItem>
          </TextField>
          {(mode === 'Room' || mode === 'RoomDefaults') && (
            <TextField
              size="small"
              select
              label={mode === 'Room' ? 'Phòng nguồn' : 'Loại phòng'}
              value={sourceId}
              disabled={action.busy}
              onChange={(e) => {
                setSourceId(e.target.value);
                resetPreview();
              }}
              helperText={
                mode === 'RoomDefaults'
                  ? 'Chỉ đề xuất cho phòng đã gắn loại này.'
                  : 'Sao chép nội dung và tiện nghi; ảnh vẫn thuộc từng phòng.'
              }
            >
              <MenuItem value="">Chọn nguồn</MenuItem>
              {(mode === 'Room'
                ? rooms.filter((item) => !selected.includes(item.roomId))
                : roomDefaults
              ).map((item) => (
                <MenuItem
                  key={
                    mode === 'Room'
                      ? (item as PublicRoom).roomId
                      : (item as SetupDocument<LocalRoomDefaultsData>).id
                  }
                  value={
                    mode === 'Room'
                      ? (item as PublicRoom).roomId
                      : (item as SetupDocument<LocalRoomDefaultsData>).id
                  }
                >
                  {mode === 'Room'
                    ? `Phòng ${(item as PublicRoom).roomNumber}`
                    : (item as SetupDocument<LocalRoomDefaultsData>).data.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          {mode === 'Manual' && (
            <Stack spacing={1}>
              <TextField
                label="Mô tả phòng"
                multiline
                minRows={2}
                value={description}
                disabled={action.busy}
                onChange={(e) => {
                  setDescription(e.target.value);
                  resetPreview();
                }}
              />
              <TextField
                label="Tiện nghi (mỗi dòng một mục)"
                multiline
                minRows={2}
                value={amenities}
                disabled={action.busy}
                onChange={(e) => {
                  setAmenities(e.target.value);
                  resetPreview();
                }}
              />
              {suggestedAmenities.length > 0 && (
                <Box>
                  <Typography variant="body2" color="text.secondary">
                    Chọn nhanh tiện nghi từ loại phòng
                  </Typography>
                  <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                    {suggestedAmenities.map((name) => (
                      <FormControlLabel
                        key={name}
                        control={
                          <Checkbox
                            size="small"
                            disabled={action.busy}
                            checked={amenities
                              .split('\n')
                              .map((value) => value.trim())
                              .includes(name)}
                            onChange={(event) => {
                              const current = amenities
                                .split('\n')
                                .map((value) => value.trim())
                                .filter(Boolean);
                              setAmenities(
                                (event.target.checked
                                  ? [...new Set([...current, name])]
                                  : current.filter((value) => value !== name)
                                ).join('\n'),
                              );
                              resetPreview();
                            }}
                          />
                        }
                        label={name}
                      />
                    ))}
                  </Box>
                </Box>
              )}
              <TextField
                label="Giá tham khảo mỗi phòng/tháng (VND)"
                type="number"
                value={price}
                disabled={action.busy}
                onChange={(e) => {
                  setPrice(e.target.value);
                  resetPreview();
                }}
              />
            </Stack>
          )}
          {mode !== 'Publish' && mode !== 'Unpublish' && (
            <>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                {fields.map((field) => (
                  <FormControlLabel
                    key={field.id}
                    control={
                      <Checkbox
                        checked={chosenFields.includes(field.id)}
                        disabled={action.busy}
                        onChange={(e) => {
                          setChosenFields((current) =>
                            e.target.checked
                              ? [...current, field.id]
                              : current.filter((id) => id !== field.id),
                          );
                          resetPreview();
                        }}
                      />
                    }
                    label={field.label}
                  />
                ))}
              </Box>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={fillEmpty}
                    disabled={action.busy}
                    onChange={(e) => {
                      setFillEmpty(e.target.checked);
                      resetPreview();
                    }}
                  />
                }
                label="Chỉ điền những trường còn trống"
              />
            </>
          )}
          <Button
            variant="outlined"
            disabled={!valid || action.busy || templateDirty}
            onClick={() => void createPreview()}
          >
            Xem trước thay đổi
          </Button>
          {preview && (
            <>
              <Typography variant="subtitle1">Kiểm tra từng phòng trước khi xác nhận</Typography>
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small" aria-label="Xem trước thay đổi hàng loạt">
                  <TableHead>
                    <TableRow>
                      <TableCell>Phòng</TableCell>
                      <TableCell>Trạng thái</TableCell>
                      <TableCell>Trường</TableCell>
                      <TableCell>Giá trị cũ</TableCell>
                      <TableCell>Giá trị mới</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {preview.rooms.flatMap((row) =>
                      row.changes.length
                        ? row.changes.map((change) => (
                            <TableRow key={row.roomId + change.field}>
                              <TableCell>{row.roomNumber}</TableCell>
                              <TableCell>
                                {change.conflict ? 'Ghi đè trường riêng' : 'Sẵn sàng'}
                              </TableCell>
                              <TableCell>{labels[change.field]}</TableCell>
                              <TableCell>{change.oldValue || 'Trống'}</TableCell>
                              <TableCell>{change.newValue}</TableCell>
                            </TableRow>
                          ))
                        : [
                            <TableRow key={row.roomId}>
                              <TableCell>{row.roomNumber}</TableCell>
                              <TableCell>
                                {row.issue ? (issues[row.issue] ?? row.issue) : 'Không có thay đổi'}
                              </TableCell>
                              <TableCell colSpan={3}>—</TableCell>
                            </TableRow>,
                          ],
                    )}
                  </TableBody>
                </Table>
              </Box>
              <Button
                variant="contained"
                disabled={
                  action.busy ||
                  templateDirty ||
                  !valid ||
                  JSON.stringify(requestBody()) !== JSON.stringify(previewRequest) ||
                  !preview.rooms.some((row) => row.status === 'Ready')
                }
                onClick={() => void apply()}
              >
                Xác nhận{' '}
                {mode === 'Publish'
                  ? 'đăng lên website'
                  : mode === 'Unpublish'
                    ? 'ẩn khỏi website'
                    : 'áp dụng thay đổi'}
              </Button>
            </>
          )}
          {results && (
            <>
              <Alert
                severity={results.some((row) => row.status === 'Conflict') ? 'warning' : 'success'}
              >
                Đã áp dụng {results.filter((row) => row.status === 'Applied').length} phòng; bỏ qua{' '}
                {results.filter((row) => row.status === 'Skipped').length} phòng; xung đột{' '}
                {results.filter((row) => row.status === 'Conflict').length} phòng.
              </Alert>
              <TableContainer component={Paper} variant="outlined">
                <Table size="small" aria-label="Kết quả xử lý từng phòng">
                  <TableHead>
                    <TableRow>
                      <TableCell>Phòng</TableCell>
                      <TableCell>Kết quả</TableCell>
                      <TableCell>Chi tiết</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {results.map((row) => (
                      <TableRow key={row.roomId}>
                        <TableCell>{row.roomNumber}</TableCell>
                        <TableCell>
                          {row.status === 'Applied'
                            ? 'Đã áp dụng'
                            : row.status === 'Skipped'
                              ? 'Không thay đổi'
                              : 'Cần xử lý'}
                        </TableCell>
                        <TableCell>
                          {row.issue
                            ? (issues[row.issue] ?? row.issue)
                            : row.status === 'Applied'
                              ? row.changes.map((change) => labels[change.field]).join(', ')
                              : 'Không có thay đổi'}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </>
          )}
        </Stack>
      </Paper>
    </Stack>
  );
}
