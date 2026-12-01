import {
  Alert,
  Box,
  Button,
  Chip,
  MenuItem,
  Pagination,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import SearchOutlined from '@mui/icons-material/SearchOutlined';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { publicInformation } from '../../../services/publicInformation';
import { RoomSummary, Status } from './PublicContentPages';
import { paginationLabel, usePublicMeta } from './publicPresentation';

const textKeys = ['q', 'roomType', 'amenity'] as const;
const numericKeys = ['minPrice', 'maxPrice', 'minArea', 'maxArea', 'capacity'] as const;
const keys = [...textKeys, ...numericKeys, 'vacancy', 'sort', 'page', 'locationId'];
const sortOptions = ['available', 'priceAsc', 'priceDesc', 'areaDesc'];
const vacancyOptions = ['Available', 'OnHold', 'Occupied', 'Unavailable'];
const numericMaximum = (key: (typeof numericKeys)[number]) =>
  key === 'capacity' ? 32767 : key.endsWith('Area') ? 1000000 : 999999999999;
const validNumeric = (key: (typeof numericKeys)[number], value: string) =>
  value.trim() !== '' &&
  Number.isFinite(Number(value)) &&
  Number(value) >= (key === 'capacity' ? 1 : 0) &&
  Number(value) <= numericMaximum(key) &&
  (key !== 'capacity' || Number.isInteger(Number(value)));

function normalized(params: URLSearchParams) {
  const request = new URLSearchParams();
  for (const key of textKeys) {
    const value = params.get(key)?.trim().slice(0, { q: 100, roomType: 150, amenity: 200 }[key]);
    if (value) request.set(key, value);
  }
  for (const key of numericKeys) {
    const value = params.get(key);
    if (value && validNumeric(key, value)) {
      request.set(
        key,
        key === 'capacity' ? String(Math.floor(Number(value))) : String(Number(value)),
      );
    }
  }
  const vacancy = params.get('vacancy') ?? '';
  if (vacancyOptions.includes(vacancy)) request.set('vacancy', vacancy);
  const sort = params.get('sort') ?? '';
  request.set('sort', sortOptions.includes(sort) ? sort : 'available');
  const locationId = params.get('locationId');
  if (locationId && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(locationId))
    request.set('locationId', locationId);
  const page = Number(params.get('page'));
  request.set(
    'page',
    String(Number.isSafeInteger(page) && page > 0 && page <= 178956970 ? page : 1),
  );
  request.set('pageSize', '12');
  return request;
}

export default function RoomSearchPage() {
  const [params, setParams] = useSearchParams();
  const [advanced, setAdvanced] = useState(() =>
    ['roomType', 'amenity', 'minArea', 'maxArea'].some((key) => params.has(key)),
  );
  const filterKey = normalized(params).toString();
  const [queryKey, setQueryKey] = useState(filterKey);
  useEffect(() => {
    const timer = setTimeout(() => setQueryKey(filterKey), 300);
    return () => clearTimeout(timer);
  }, [filterKey]);
  const invalidRange = (low: string, high: string) =>
    params.has(low) && params.has(high) && Number(params.get(low)) > Number(params.get(high));
  const invalidNumber = numericKeys.some((key) => {
    const value = params.get(key);
    return !!value && !validNumeric(key, value);
  });
  const reversedRange = invalidRange('minPrice', 'maxPrice') || invalidRange('minArea', 'maxArea');
  const invalid = invalidNumber || reversedRange;
  const rooms = useQuery({
    queryKey: ['public', 'room-search', queryKey],
    queryFn: ({ signal }) => publicInformation.searchRooms(new URLSearchParams(queryKey), signal),
    enabled: !invalid && queryKey === filterKey,
  });
  const locations = useQuery({
    queryKey: ['public', 'locations'],
    queryFn: ({ signal }) => publicInformation.locations(signal),
  });
  usePublicMeta(
    'Tìm phòng cho thuê',
    'Tìm phòng cho thuê được công bố trên BHome theo khu vực, giá, diện tích, sức chứa và tiện nghi.',
  );
  function change(key: string, value: string, replace = false) {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (value) next.set(key, value);
        else next.delete(key);
        if (key !== 'page') next.delete('page');
        return next;
      },
      { replace },
    );
  }
  function clear() {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      keys.forEach((key) => next.delete(key));
      return next;
    });
  }
  const data = rooms.data;
  const locationId = params.get('locationId') ?? '';
  const loading = queryKey !== filterKey || rooms.isPending;
  const numeric = (key: (typeof numericKeys)[number], label: string) => (
    <TextField
      key={key}
      type="number"
      label={label}
      value={params.get(key) ?? ''}
      onChange={(event) => change(key, event.target.value, true)}
      error={!!params.get(key) && !validNumeric(key, params.get(key)!)}
      slotProps={{
        htmlInput: {
          min: key === 'capacity' ? 1 : 0,
          max: numericMaximum(key),
          step: key === 'capacity' ? 1 : 'any',
        },
      }}
      size="small"
    />
  );
  return (
    <Stack spacing={3}>
      <Box>
        <Typography component="h1" variant="h3" sx={{ fontSize: { xs: '2rem', md: '3rem' } }}>
          Tìm không gian sống phù hợp
        </Typography>
        <Typography color="text.secondary" sx={{ mt: 1 }}>
          Khám phá các phòng cho thuê được công bố tại BHome.
        </Typography>
      </Box>
      <Box
        sx={{
          p: { xs: 2, md: 3 },
          bgcolor: 'background.paper',
          border: '1px solid',
          borderColor: 'divider',
          borderRadius: 3,
        }}
      >
        <TextField
          fullWidth
          type="search"
          label="Tên cơ sở, địa chỉ hoặc mã phòng"
          value={params.get('q') ?? ''}
          onChange={(event) => change('q', event.target.value, true)}
          slotProps={{
            input: { startAdornment: <SearchOutlined color="action" sx={{ mr: 1 }} /> },
            htmlInput: { maxLength: 100 },
          }}
        />
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: 'repeat(2,minmax(0,1fr))', md: 'repeat(4,minmax(0,1fr))' },
            gap: 1.5,
            mt: 2,
          }}
        >
          {numeric('minPrice', 'Giá từ (đ/tháng)')}
          {numeric('maxPrice', 'Giá đến (đ/tháng)')}
          {numeric('capacity', 'Số người tối thiểu')}
          <TextField
            size="small"
            select
            label="Tình trạng"
            value={
              vacancyOptions.includes(params.get('vacancy') ?? '') ? params.get('vacancy') : ''
            }
            onChange={(event) => change('vacancy', event.target.value)}
          >
            <MenuItem value="">Tất cả</MenuItem>
            <MenuItem value="Available">Còn trống</MenuItem>
            <MenuItem value="OnHold">Đang giữ chỗ</MenuItem>
            <MenuItem value="Occupied">Đã có người ở</MenuItem>
            <MenuItem value="Unavailable">Tạm ngừng cho thuê</MenuItem>
          </TextField>
          {advanced && (
            <>
              <TextField
                size="small"
                label="Loại phòng"
                value={params.get('roomType') ?? ''}
                onChange={(event) => change('roomType', event.target.value, true)}
              />
              <TextField
                size="small"
                label="Tiện nghi"
                value={params.get('amenity') ?? ''}
                onChange={(event) => change('amenity', event.target.value, true)}
              />
              {numeric('minArea', 'Diện tích từ (m²)')}
              {numeric('maxArea', 'Diện tích đến (m²)')}
            </>
          )}
        </Box>
        {locations.data && locations.data.length > 0 && (
          <TextField
            select
            fullWidth
            size="small"
            label="Cơ sở"
            value={locationId}
            onChange={(event) => change('locationId', event.target.value)}
            sx={{ mt: 2 }}
          >
            <MenuItem value="">Tất cả cơ sở</MenuItem>
            {locationId &&
              !locations.data.some((location) => location.locationId === locationId) && (
                <MenuItem value={locationId}>Cơ sở không còn công khai</MenuItem>
              )}
            {locations.data.map((location) => (
              <MenuItem key={location.locationId} value={location.locationId}>
                {location.name}
              </MenuItem>
            ))}
          </TextField>
        )}
        <Stack direction="row" sx={{ justifyContent: 'space-between', mt: 1.5 }}>
          <Button onClick={() => setAdvanced((value) => !value)} aria-expanded={advanced}>
            {advanced ? 'Thu gọn bộ lọc' : 'Bộ lọc thêm'}
          </Button>
          <Button onClick={clear}>Xóa bộ lọc</Button>
        </Stack>
        <Stack direction="row" useFlexGap sx={{ flexWrap: 'wrap', gap: 1 }}>
          {(['roomType', 'amenity', 'minArea', 'maxArea'] as const).map((key) =>
            params.get(key) ? (
              <Chip
                key={key}
                label={`${{ roomType: 'Loại phòng', amenity: 'Tiện nghi', minArea: 'Diện tích từ', maxArea: 'Diện tích đến' }[key]}: ${params.get(key)}${key.endsWith('Area') ? ' m²' : ''}`}
                onDelete={() => change(key, '')}
                sx={{
                  maxWidth: '100%',
                  height: 'auto',
                  '& .MuiChip-label': { whiteSpace: 'normal', py: 0.5 },
                }}
              />
            ) : null,
          )}
        </Stack>
      </Box>
      {invalid ? (
        <Alert severity="warning">
          {invalidNumber
            ? 'Nhập giá, diện tích và sức chứa hợp lệ. Sức chứa phải là số nguyên dương.'
            : 'Giá hoặc diện tích tối thiểu không được lớn hơn tối đa.'}
        </Alert>
      ) : (
        <>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            sx={{
              alignItems: { xs: 'stretch', sm: 'center' },
              justifyContent: 'space-between',
              gap: 1,
            }}
          >
            <Typography color="text.secondary" aria-live="polite">
              {loading
                ? 'Đang tìm phòng…'
                : data
                  ? `Tìm thấy ${data.total} phòng`
                  : 'Kết quả tìm kiếm'}
            </Typography>
            <TextField
              select
              size="small"
              label="Sắp xếp"
              value={
                sortOptions.includes(params.get('sort') ?? '') ? params.get('sort') : 'available'
              }
              onChange={(event) => change('sort', event.target.value)}
              sx={{ minWidth: { sm: 210 } }}
            >
              <MenuItem value="available">Ưu tiên còn trống</MenuItem>
              <MenuItem value="priceAsc">Giá tăng dần</MenuItem>
              <MenuItem value="priceDesc">Giá giảm dần</MenuItem>
              <MenuItem value="areaDesc">Diện tích lớn trước</MenuItem>
            </TextField>
          </Stack>
          <Status
            loading={loading}
            fetching={rooms.isFetching}
            error={rooms.error}
            retry={() => rooms.refetch()}
          />
          {!loading && !rooms.error && data && (
            <>
              {data.total === 0 && (
                <Alert severity="info" action={<Button onClick={clear}>Xóa bộ lọc</Button>}>
                  Không có phòng phù hợp. Thử mở rộng phạm vi tìm kiếm.
                </Alert>
              )}
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: {
                    xs: '1fr',
                    sm: 'repeat(2,minmax(0,1fr))',
                    lg: 'repeat(3,minmax(0,1fr))',
                  },
                  gap: 2.5,
                }}
              >
                {data.items.map((room) => (
                  <RoomSummary key={room.roomId} room={room} />
                ))}
              </Box>
              {data.total > data.pageSize && (
                <Pagination
                  aria-label="Trang phòng"
                  getItemAriaLabel={paginationLabel}
                  page={Math.min(data.page, Math.ceil(data.total / data.pageSize))}
                  count={Math.ceil(data.total / data.pageSize)}
                  onChange={(_, page) => change('page', String(page))}
                />
              )}
              {data.total > 0 && data.items.length === 0 && (
                <Button onClick={() => change('page', '1')}>Về trang đầu</Button>
              )}
            </>
          )}
        </>
      )}
    </Stack>
  );
}
