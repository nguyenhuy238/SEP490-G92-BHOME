import { paginationLabel, usePublicMeta, vacancyLabel } from './publicPresentation';
import {
  Alert,
  Box,
  Breadcrumbs,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  MenuItem,
  Pagination,
  Skeleton,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import ApartmentOutlined from '@mui/icons-material/ApartmentOutlined';
import ArrowBackIosNew from '@mui/icons-material/ArrowBackIosNew';
import ArrowForwardIos from '@mui/icons-material/ArrowForwardIos';
import CheckCircleOutline from '@mui/icons-material/CheckCircle';
import Close from '@mui/icons-material/Close';
import EmailOutlined from '@mui/icons-material/EmailOutlined';
import LocationOnOutlined from '@mui/icons-material/LocationOnOutlined';
import PeopleOutline from '@mui/icons-material/People';
import PhoneOutlined from '@mui/icons-material/PhoneOutlined';
import PhotoLibraryOutlined from '@mui/icons-material/PhotoLibraryOutlined';
import SquareFootOutlined from '@mui/icons-material/SquareFootOutlined';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { ApiError } from '../../../../../../packages/client-core/src/api';
import { publicInformation, publicPhotoUrl } from '../../../services/publicInformation';
import type { PublicLocation, PublicPhoto, PublicRoom } from '../../../services/publicInformation';

export function Status({
  loading,
  fetching,
  error,
  retry,
}: {
  loading: boolean;
  fetching: boolean;
  error: Error | null;
  retry: () => Promise<unknown>;
}) {
  const [retryError, setRetryError] = useState<Error | null>(null);
  const activeError = error ?? retryError;
  if (loading && !retryError)
    return (
      <Stack role="status" sx={{ py: 3 }}>
        <Typography>Đang tải thông tin…</Typography>
        <Skeleton variant="rounded" height={180} />
        <Skeleton width="60%" />
      </Stack>
    );
  if (activeError)
    return (
      <Alert
        severity={activeError instanceof ApiError && activeError.status === 404 ? 'info' : 'error'}
        action={
          <Button
            color="inherit"
            disabled={fetching}
            onClick={() => {
              setRetryError(activeError);
              void retry().finally(() => setRetryError(null));
            }}
          >
            {fetching ? 'Đang thử lại…' : 'Thử lại'}
          </Button>
        }
      >
        {fetching && <span role="status">Đang tải lại thông tin… </span>}
        {activeError instanceof ApiError && activeError.status === 404
          ? 'Thông tin không tồn tại hoặc chưa được công bố.'
          : 'Chưa thể tải thông tin. Vui lòng thử lại.'}
      </Alert>
    );
  return null;
}
export function Photo({
  photo,
  name,
  variant,
  ratio = '16/10',
  fit = 'cover',
  onOpen,
}: {
  photo: PublicPhoto;
  name: string;
  variant: 'thumbnail' | 'preview';
  ratio?: string;
  fit?: 'contain' | 'cover';
  onOpen?: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const url = publicPhotoUrl(photo, variant);
  if (!url) return null;
  if (failed)
    return (
      <Box
        sx={{
          p: 2,
          bgcolor: 'action.hover',
          borderRadius: 2,
          minHeight: 120,
          display: 'grid',
          alignContent: 'center',
        }}
      >
        <Typography role="status">
          Chưa thể tải ảnh {photo.index + 1} của {name}.
        </Typography>
        <Button onClick={() => setFailed(false)}>Thử tải lại ảnh {photo.index + 1}</Button>
      </Box>
    );
  const img = (
    <Box
      component="img"
      src={url}
      alt={`${name} — ảnh ${photo.index + 1}`}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      sx={{
        width: '100%',
        aspectRatio: ratio,
        objectFit: fit,
        maxHeight: fit === 'contain' ? '70vh' : undefined,
        display: 'block',
        borderRadius: 2,
      }}
    />
  );
  return onOpen ? (
    <Box
      component="button"
      type="button"
      aria-label={`Mở ảnh ${photo.index + 1}`}
      onClick={onOpen}
      sx={{
        border: 0,
        p: 0,
        width: '100%',
        cursor: 'zoom-in',
        display: 'block',
        bgcolor: 'transparent',
        borderRadius: 2,
      }}
    >
      {img}
    </Box>
  ) : (
    img
  );
}
export function Photos({
  photos,
  name,
  variant = 'preview',
}: {
  photos: PublicPhoto[];
  name: string;
  variant?: 'thumbnail' | 'preview';
}) {
  const valid = photos.filter((photo) => publicPhotoUrl(photo));
  const [active, setActive] = useState<number | null>(null);
  const current = active === null ? null : valid[active];
  const move = (delta: number) =>
    setActive((value) => (value === null ? null : (value + delta + valid.length) % valid.length));
  if (!valid.length)
    return (
      <Box
        sx={{
          minHeight: 130,
          aspectRatio: variant === 'thumbnail' ? '16/10' : undefined,
          p: 3,
          bgcolor: '#eef3f8',
          borderRadius: 2,
          display: 'grid',
          placeContent: 'center',
          textAlign: 'center',
          gap: 1,
        }}
      >
        <ApartmentOutlined sx={{ mx: 'auto', color: 'text.secondary', fontSize: 38 }} />
        <Typography color="text.secondary">Chưa có ảnh được công bố.</Typography>
      </Box>
    );
  if (variant === 'thumbnail')
    return <Photo key={valid[0].url} photo={valid[0]} name={name} variant="thumbnail" />;
  return (
    <>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: {
            xs: '1fr',
            sm: valid.length > 1 ? 'minmax(0, 2fr) minmax(0, 1fr)' : '1fr',
          },
          gap: 1.25,
          my: 2,
        }}
      >
        <Box sx={{ position: 'relative', minWidth: 0 }}>
          <Photo
            key={valid[0].url}
            photo={valid[0]}
            name={name}
            variant="preview"
            ratio={valid.length > 1 ? '16/10' : '21/9'}
            onOpen={() => setActive(0)}
          />
          <Button
            variant="contained"
            startIcon={<PhotoLibraryOutlined />}
            onClick={() => setActive(0)}
            sx={{
              position: 'absolute',
              bottom: 12,
              right: 12,
              bgcolor: 'background.paper',
              color: 'text.primary',
              '&:hover': { bgcolor: 'grey.100' },
            }}
          >
            Xem {valid.length} ảnh
          </Button>
        </Box>
        {valid.length > 1 && (
          <Stack sx={{ gap: 1.25, display: { xs: 'none', sm: 'flex' }, minWidth: 0 }}>
            {valid.slice(1, 3).map((photo, i) => (
              <Box key={photo.url} sx={{ position: 'relative' }}>
                <Photo
                  photo={photo}
                  name={name}
                  variant="thumbnail"
                  ratio={valid.length === 2 ? '8/10' : '16/10'}
                  onOpen={() => setActive(i + 1)}
                />
              </Box>
            ))}
          </Stack>
        )}
      </Box>
      <Dialog
        fullWidth
        maxWidth="lg"
        open={!!current}
        onClose={() => setActive(null)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowRight') move(1);
          if (event.key === 'ArrowLeft') move(-1);
        }}
      >
        <DialogTitle
          sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2 }}
        >
          {name} · {active === null ? 0 : active + 1}/{valid.length}
          <IconButton aria-label="Đóng bộ ảnh" onClick={() => setActive(null)}>
            <Close />
          </IconButton>
        </DialogTitle>
        <DialogContent>
          {current && (
            <Box
              sx={{ bgcolor: '#101c2a', borderRadius: 2, display: 'grid', placeItems: 'center' }}
            >
              <Photo
                key={current.url}
                photo={current}
                name={name}
                variant="preview"
                ratio="16/10"
                fit="contain"
              />
            </Box>
          )}
          <Stack direction="row" sx={{ justifyContent: 'space-between', mt: 1 }}>
            <Button
              disabled={valid.length < 2}
              startIcon={<ArrowBackIosNew />}
              onClick={() => move(-1)}
            >
              Ảnh trước
            </Button>
            <Button
              disabled={valid.length < 2}
              endIcon={<ArrowForwardIos />}
              onClick={() => move(1)}
            >
              Ảnh tiếp
            </Button>
          </Stack>
        </DialogContent>
      </Dialog>
    </>
  );
}
export function Amenities({ items }: { items: string[] }) {
  return items.length ? (
    <Stack direction="row" useFlexGap sx={{ my: 2, flexWrap: 'wrap', gap: 1 }}>
      {items.map((item, index) => (
        <Chip
          key={`${index}-${item}`}
          label={item}
          variant="outlined"
          sx={{
            maxWidth: '100%',
            height: 'auto',
            '& .MuiChip-label': { whiteSpace: 'normal', py: 0.5, overflowWrap: 'anywhere' },
          }}
        />
      ))}
    </Stack>
  ) : null;
}
export function Price({ value }: { value: number | null }) {
  return (
    <Typography sx={{ fontWeight: 700, my: 1, color: 'primary.main', fontSize: '1.125rem' }}>
      {value == null
        ? 'Liên hệ để biết giá'
        : `${new Intl.NumberFormat('vi-VN').format(value)} ₫ / tháng (tham khảo)`}
    </Typography>
  );
}
export function RoomSummary({ room, detail = false }: { room: PublicRoom; detail?: boolean }) {
  return (
    <Box
      component="article"
      sx={{
        minWidth: 0,
        ...(detail
          ? {}
          : {
              border: '1px solid',
              borderColor: 'divider',
              bgcolor: 'background.paper',
              borderRadius: 3,
              p: 1.5,
              display: 'flex',
              flexDirection: 'column',
            }),
      }}
    >
      {!detail && (
        <>
          <Photos
            photos={room.photos.slice(0, 1)}
            name={`Phòng ${room.roomNumber}`}
            variant="thumbnail"
          />
          <Typography
            variant="caption"
            sx={{
              color: room.vacancy === 'Available' ? 'secondary.main' : 'text.secondary',
              fontWeight: 700,
              mt: 1.5,
            }}
          >
            ● {vacancyLabel(room.vacancy)}
          </Typography>
          <Typography variant="h6" component="h3" sx={{ fontWeight: 700 }}>
            <Link style={{ color: 'inherit', textDecoration: 'none' }} to={`/rooms/${room.roomId}`}>
              Phòng {room.roomNumber}
            </Link>
          </Typography>
          {room.locationName && (
            <Typography variant="body2" color="text.secondary">
              {room.locationName}
            </Typography>
          )}
        </>
      )}
      <Price value={room.indicativePrice} />
      <Typography>
        {room.capacity} người{detail ? ` · ${vacancyLabel(room.vacancy)}` : ''}
      </Typography>
      {(room.areaM2 != null || room.roomType || room.floor) && (
        <Typography variant="body2" color="text.secondary">
          {[
            room.areaM2 != null ? `${room.areaM2} m²` : '',
            room.roomType,
            room.floor ? `Tầng ${room.floor}` : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </Typography>
      )}
      {detail ? (
        <>
          <Typography sx={{ mt: 1, whiteSpace: 'pre-wrap' }}>{room.description}</Typography>
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: 'repeat(2,minmax(0,1fr))' },
              gap: 1.5,
              mt: 2,
            }}
          >
            {room.amenities.map((item, index) => (
              <Stack key={`${index}-${item}`} direction="row" sx={{ alignItems: 'center', gap: 1 }}>
                <CheckCircleOutline fontSize="small" color="secondary" />
                <Typography>{item}</Typography>
              </Stack>
            ))}
          </Box>
        </>
      ) : (
        <>
          <Amenities items={room.amenities.slice(0, 3)} />
          <Button
            component={Link}
            to={`/rooms/${room.roomId}`}
            variant="outlined"
            sx={{ mt: 'auto' }}
          >
            Xem chi tiết
          </Button>
        </>
      )}
    </Box>
  );
}
export function Contact({ location }: { location: PublicLocation }) {
  return (
    <Box sx={{ my: 2 }}>
      <Typography variant="h6" component="h2">
        Thông tin liên hệ
      </Typography>
      {!location.contactPhone && !location.contactEmail && (
        <Typography>Chưa có thông tin liên hệ được công bố.</Typography>
      )}
      {location.contactPhone && (
        <Button
          component="a"
          href={`tel:${location.contactPhone}`}
          color="secondary"
          variant="contained"
          fullWidth
          startIcon={<PhoneOutlined />}
          sx={{ mt: 1.5 }}
        >
          {location.contactPhone}
        </Button>
      )}
      {location.contactEmail && (
        <Button
          component="a"
          href={`mailto:${location.contactEmail}`}
          variant="outlined"
          fullWidth
          startIcon={<EmailOutlined />}
          sx={{ mt: 1.5, overflowWrap: 'anywhere', whiteSpace: 'normal' }}
        >
          {location.contactEmail}
        </Button>
      )}
    </Box>
  );
}
export function LocationsPage({ home = false }: { home?: boolean }) {
  const query = useQuery({
    queryKey: ['public', 'locations'],
    queryFn: ({ signal }) => publicInformation.locations(signal),
  });
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '',
    amenity = params.get('amenity') ?? '';
  const [page, setPage] = useState(1);
  usePublicMeta(
    home ? 'Tìm nơi ở phù hợp' : 'Khám phá cơ sở',
    'Khám phá cơ sở, tiện ích và phòng trọ được chủ cơ sở công bố trên BHome.',
  );
  const filter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
    setPage(1);
  };
  const all = query.data ?? [];
  const filtered = all.filter(
    (l) =>
      `${l.name} ${l.address}`
        .toLocaleLowerCase('vi')
        .includes(search.trim().toLocaleLowerCase('vi')) &&
      (!amenity || l.amenities.includes(amenity)),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / 9)),
    current = Math.min(page, pages);
  return (
    <>
      <Typography
        variant={home ? 'h4' : 'h3'}
        component={home ? 'h2' : 'h1'}
        sx={{ fontSize: { xs: '1.8rem', md: home ? '2rem' : '3rem' }, mb: 2 }}
      >
        {home ? 'Cơ sở được công bố' : 'Khám phá cơ sở'}
      </Typography>
      <Typography sx={{ mb: 3 }}>
        Thông tin cơ sở và phòng trọ được công bố bởi chủ cơ sở.
      </Typography>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 3 }}>
        <TextField
          type="search"
          label="Tìm tên cơ sở hoặc địa chỉ"
          value={search}
          onChange={(e) => filter('q', e.target.value)}
          fullWidth
          slotProps={{ htmlInput: { maxLength: 200 } }}
        />
        <TextField
          select
          label="Tiện ích cơ sở"
          value={amenity}
          onChange={(e) => filter('amenity', e.target.value)}
          sx={{ minWidth: { sm: 220 } }}
        >
          <MenuItem value="">Tất cả tiện ích</MenuItem>
          {[...new Set(all.flatMap((l) => l.amenities))].sort().map((a) => (
            <MenuItem key={a} value={a}>
              {a}
            </MenuItem>
          ))}
        </TextField>
      </Stack>
      {!query.isPending && !query.error && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Tìm thấy {filtered.length} cơ sở
        </Typography>
      )}
      <Status
        loading={query.isPending}
        fetching={query.isFetching}
        error={query.error}
        retry={() => query.refetch()}
      />
      {!query.error && all.length === 0 && !query.isPending && (
        <Alert severity="info">Hiện chưa có cơ sở được công bố. Vui lòng quay lại sau.</Alert>
      )}
      {!!all.length && !filtered.length && (
        <Alert
          severity="info"
          action={
            <Button
              onClick={() => {
                setParams({});
                setPage(1);
              }}
            >
              Xóa bộ lọc
            </Button>
          }
        >
          Không có cơ sở phù hợp. Thử tên hoặc khu vực khác.
        </Alert>
      )}
      {!query.error && (
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: {
              xs: '1fr',
              sm: 'repeat(2, minmax(0,1fr))',
              md: 'repeat(3, minmax(0,1fr))',
            },
            gap: 3,
          }}
        >
          {filtered.slice((current - 1) * 9, current * 9).map((location) => (
            <Card
              component="article"
              variant="outlined"
              key={location.locationId}
              sx={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}
            >
              <Box sx={{ p: 1.5, pb: 0 }}>
                <Photos
                  photos={location.photos.slice(0, 1)}
                  name={location.name}
                  variant="thumbnail"
                />
              </Box>
              <CardContent sx={{ flex: 1, pt: 0 }}>
                <Typography
                  variant="h5"
                  component={home ? 'h3' : 'h2'}
                  sx={{ overflowWrap: 'anywhere' }}
                >
                  <Link
                    style={{ color: 'inherit', textDecoration: 'none' }}
                    to={`/locations/${location.locationId}`}
                  >
                    {location.name}
                  </Link>
                </Typography>
                <Stack direction="row" sx={{ alignItems: 'flex-start', gap: 0.5, my: 1 }}>
                  <LocationOnOutlined fontSize="small" color="action" />
                  <Typography color="text.secondary" variant="body2">
                    {location.address}
                  </Typography>
                </Stack>
                {location.availableRoomCount != null && (
                  <Typography color="secondary.main" sx={{ fontWeight: 600 }}>
                    {location.availableRoomCount} phòng còn trống
                  </Typography>
                )}
                {location.minPrice != null && (
                  <Typography color="primary.main" sx={{ fontWeight: 700 }}>
                    Từ {new Intl.NumberFormat('vi-VN').format(location.minPrice)} ₫/tháng
                  </Typography>
                )}
                <Typography
                  sx={{
                    display: '-webkit-box',
                    WebkitLineClamp: 3,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                  }}
                >
                  {location.summary}
                </Typography>
                <Amenities items={location.amenities.slice(0, 3)} />
              </CardContent>
              <Box sx={{ p: 2, pt: 0 }}>
                <Button
                  component={Link}
                  to={`/locations/${location.locationId}`}
                  variant="outlined"
                  fullWidth
                >
                  Xem cơ sở và phòng
                </Button>
              </Box>
            </Card>
          ))}
        </Box>
      )}
      {pages > 1 && (
        <Pagination
          getItemAriaLabel={paginationLabel}
          aria-label="Trang cơ sở"
          count={pages}
          page={current}
          onChange={(_, value) => setPage(value)}
          sx={{ mt: 3 }}
        />
      )}
    </>
  );
}
function RoomList({ rooms }: { rooms: PublicRoom[] }) {
  const [params, setParams] = useSearchParams();
  const [more, setMore] = useState(() => !!(params.get('capacity') || params.get('amenity')));
  const filters = {
    search: params.get('room') ?? '',
    vacant: params.get('vacant') === '1',
    price: params.get('price') ?? '',
    capacity: params.get('capacity') ?? '',
    amenity: params.get('amenity') ?? '',
  };
  const [page, setPage] = useState(1);
  const change = (key: string, value: string) => {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
    setPage(1);
  };
  const filtered = rooms.filter(
    (r) =>
      (!filters.search ||
        `${r.roomNumber} ${r.description}`
          .toLocaleLowerCase('vi')
          .includes(filters.search.toLocaleLowerCase('vi'))) &&
      (!filters.vacant || r.vacancy === 'Available') &&
      (!filters.price ||
        (Number(filters.price) >= 0 &&
          r.indicativePrice != null &&
          r.indicativePrice <= Number(filters.price))) &&
      (!filters.capacity || r.capacity >= Number(filters.capacity)) &&
      (!filters.amenity || r.amenities.includes(filters.amenity)),
  );
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / 6)));
  return (
    <>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: {
            xs: '1fr',
            sm: 'repeat(2,minmax(0,1fr))',
            md: 'repeat(3,minmax(0,1fr))',
          },
          gap: 2,
          my: 3,
        }}
      >
        <TextField
          type="search"
          label="Tìm phòng"
          value={filters.search}
          onChange={(e) => change('room', e.target.value)}
        />
        <TextField
          type="number"
          label="Giá tối đa mỗi tháng"
          value={filters.price}
          onChange={(e) => change('price', e.target.value)}
          slotProps={{ htmlInput: { min: 0, step: 1 } }}
        />
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1 }}>
          <Button
            variant={filters.vacant ? 'contained' : 'outlined'}
            aria-pressed={filters.vacant}
            onClick={() => change('vacant', filters.vacant ? '' : '1')}
          >
            Chỉ xem phòng còn trống
          </Button>
          <Button aria-expanded={more} onClick={() => setMore((value) => !value)}>
            Bộ lọc thêm
          </Button>
        </Box>
        {more && (
          <>
            <TextField
              select
              label="Số người ở"
              value={filters.capacity}
              onChange={(e) => change('capacity', e.target.value)}
            >
              <MenuItem value="">Mọi sức chứa</MenuItem>
              {[...new Set(rooms.map((r) => r.capacity))]
                .sort((a, b) => a - b)
                .map((c) => (
                  <MenuItem key={c} value={String(c)}>
                    {c} người
                  </MenuItem>
                ))}
            </TextField>
            <TextField
              select
              label="Tiện nghi"
              value={filters.amenity}
              onChange={(e) => change('amenity', e.target.value)}
            >
              <MenuItem value="">Tất cả tiện ích</MenuItem>
              {[...new Set(rooms.flatMap((r) => r.amenities))].sort().map((a) => (
                <MenuItem key={a} value={a}>
                  {a}
                </MenuItem>
              ))}
            </TextField>
          </>
        )}
        <Button
          onClick={() => {
            setParams(
              (previous) => {
                const next = new URLSearchParams(previous);
                for (const key of ['room', 'vacant', 'price', 'capacity', 'amenity'])
                  next.delete(key);
                return next;
              },
              { replace: true },
            );
            setPage(1);
          }}
        >
          Xóa bộ lọc
        </Button>
      </Box>
      {!rooms.length ? (
        <Alert severity="info">Cơ sở chưa công bố phòng.</Alert>
      ) : !filtered.length ? (
        <Alert severity="info">Không có phòng phù hợp với bộ lọc.</Alert>
      ) : (
        <Typography color="text.secondary">Tìm thấy {filtered.length} phòng</Typography>
      )}
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', sm: 'repeat(2,minmax(0,1fr))' },
          gap: 3,
        }}
      >
        {filtered.slice((currentPage - 1) * 6, currentPage * 6).map((room) => (
          <RoomSummary key={room.roomId} room={room} />
        ))}
      </Box>
      {filtered.length > 6 && (
        <Pagination
          aria-label="Trang phòng"
          getItemAriaLabel={paginationLabel}
          page={currentPage}
          count={Math.ceil(filtered.length / 6)}
          onChange={(_, value) => setPage(value)}
        />
      )}
    </>
  );
}
export function LocationPage() {
  const { id = '' } = useParams();
  const query = useQuery({
    queryKey: ['public', 'location', id],
    queryFn: ({ signal }) => publicInformation.location(id, signal),
  });
  const rooms = useQuery({
    queryKey: ['public', 'rooms', id],
    queryFn: ({ signal }) => publicInformation.rooms(id, signal),
    enabled: !!query.data,
  });
  const location = query.data;
  usePublicMeta(
    location?.name ?? 'Thông tin cơ sở',
    location?.summary ?? 'Thông tin cơ sở được công bố trên BHome.',
    !!location && !query.error,
  );
  return (
    <>
      <Breadcrumbs sx={{ mb: 3 }}>
        <Link to="/">Trang chủ</Link>
        <Link to="/locations">Tất cả cơ sở</Link>
        <Typography>{location?.name ?? 'Chi tiết cơ sở'}</Typography>
      </Breadcrumbs>
      <Status
        loading={query.isPending}
        fetching={query.isFetching}
        error={query.error}
        retry={() => query.refetch()}
      />
      {!query.error && location && (
        <>
          <Typography
            variant="h3"
            component="h1"
            sx={{ overflowWrap: 'anywhere', fontSize: { xs: '2rem', md: '3rem' } }}
          >
            {location.name}
          </Typography>
          <Stack direction="row" sx={{ gap: 1, alignItems: 'center', my: 2 }}>
            <LocationOnOutlined color="action" />
            <Typography>{location.address}</Typography>
          </Stack>
          <Photos photos={location.photos} name={location.name} />
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 2fr) minmax(260px, 1fr)' },
              gap: 4,
              mt: 3,
            }}
          >
            <Box>
              <Typography variant="h5" component="h2">
                Giới thiệu cơ sở
              </Typography>
              <Typography sx={{ whiteSpace: 'pre-wrap', maxWidth: '75ch', mt: 2 }}>
                {location.summary || 'Chưa có mô tả được công bố.'}
              </Typography>
              <Typography variant="h6" component="h3" sx={{ mt: 3 }}>
                Tiện ích chung
              </Typography>
              <Amenities items={location.amenities} />
            </Box>
            <Card variant="outlined" sx={{ alignSelf: 'start', p: 2 }}>
              <Contact location={location} />
              {location.address && (
                <Button
                  fullWidth
                  variant="outlined"
                  component="a"
                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location.address)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  startIcon={<LocationOnOutlined />}
                >
                  Xem địa chỉ trên bản đồ
                </Button>
              )}
            </Card>
          </Box>
          <Divider sx={{ my: 4 }} />
          <Typography variant="h5" component="h2">
            Các phòng cho thuê
          </Typography>
          <Status
            loading={rooms.isPending}
            fetching={rooms.isFetching}
            error={rooms.error}
            retry={() => rooms.refetch()}
          />
          {rooms.data && !rooms.error && <RoomList key={id} rooms={rooms.data} />}
        </>
      )}
    </>
  );
}
export function RoomPage() {
  const { id = '' } = useParams();
  const query = useQuery({
    queryKey: ['public', 'room', id],
    queryFn: ({ signal }) => publicInformation.room(id, signal),
  });
  const room = query.data;
  const location = useQuery({
    queryKey: ['public', 'location', room?.locationId],
    queryFn: ({ signal }) => publicInformation.location(room!.locationId, signal),
    enabled: !!room,
  });
  const contact = location.data && !location.error ? location.data : null;
  usePublicMeta(
    room ? `Phòng ${room.roomNumber}` : 'Thông tin phòng',
    room?.description ?? 'Thông tin phòng được công bố trên BHome.',
    !!room && !query.error,
  );
  return (
    <>
      <Status
        loading={query.isPending}
        fetching={query.isFetching}
        error={query.error}
        retry={() => query.refetch()}
      />
      {!query.error && room && (
        <>
          <Breadcrumbs sx={{ mb: 3 }}>
            <Link to="/locations">Tất cả cơ sở</Link>
            <Link to={`/locations/${room.locationId}`}>Xem cơ sở</Link>
            <Typography>Phòng {room.roomNumber}</Typography>
          </Breadcrumbs>
          <Typography variant="h3" component="h1" sx={{ fontSize: { xs: '2rem', md: '3rem' } }}>
            Phòng {room.roomNumber}
          </Typography>
          <Stack direction="row" sx={{ flexWrap: 'wrap', alignItems: 'center', gap: 1, mt: 1 }}>
            <Chip
              label={vacancyLabel(room.vacancy)}
              color={room.vacancy === 'Available' ? 'success' : 'default'}
              variant="outlined"
            />
            {contact && (
              <Stack direction="row" sx={{ alignItems: 'center', gap: 0.5 }}>
                <LocationOnOutlined color="action" fontSize="small" />
                <Typography color="text.secondary">
                  {contact.name} · {contact.address}
                </Typography>
              </Stack>
            )}
          </Stack>
          <Photos photos={room.photos} name={`Phòng ${room.roomNumber}`} />
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 2fr) minmax(280px,1fr)' },
              gap: { xs: 3, md: 5 },
              mt: 3,
              alignItems: 'start',
            }}
          >
            <Box sx={{ minWidth: 0 }}>
              <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 3, pb: 2 }}>
                <Stack direction="row" sx={{ alignItems: 'center', gap: 1 }}>
                  <PeopleOutline color="action" />
                  <Box>
                    <Typography sx={{ fontWeight: 600 }}>{room.capacity} người</Typography>
                    <Typography variant="caption" color="text.secondary">
                      Sức chứa
                    </Typography>
                  </Box>
                </Stack>
                {room.areaM2 != null && (
                  <Stack direction="row" sx={{ alignItems: 'center', gap: 1 }}>
                    <SquareFootOutlined color="action" />
                    <Box>
                      <Typography sx={{ fontWeight: 600 }}>{room.areaM2} m²</Typography>
                      <Typography variant="caption" color="text.secondary">
                        Diện tích
                      </Typography>
                    </Box>
                  </Stack>
                )}
                {room.floor && (
                  <Stack direction="row" sx={{ alignItems: 'center', gap: 1 }}>
                    <ApartmentOutlined color="action" />
                    <Box>
                      <Typography sx={{ fontWeight: 600 }}>Tầng {room.floor}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        Vị trí
                      </Typography>
                    </Box>
                  </Stack>
                )}
                {room.roomType && (
                  <Box>
                    <Typography sx={{ fontWeight: 600 }}>{room.roomType}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      Loại phòng
                    </Typography>
                  </Box>
                )}
              </Stack>
              <Divider sx={{ my: 2 }} />
              <Typography variant="h5" component="h2">
                Giới thiệu phòng
              </Typography>
              <Typography sx={{ mt: 2, whiteSpace: 'pre-wrap' }}>
                {room.description || 'Chưa có mô tả được công bố.'}
              </Typography>
              <Divider sx={{ my: 3 }} />
              <Typography variant="h5" component="h2">
                Tiện nghi trong phòng
              </Typography>
              {room.amenities.length ? (
                <Box
                  sx={{
                    display: 'grid',
                    gridTemplateColumns: { xs: '1fr', sm: 'repeat(2,minmax(0,1fr))' },
                    gap: 1.5,
                    mt: 2,
                  }}
                >
                  {room.amenities.map((item, i) => (
                    <Stack
                      key={`${i}-${item}`}
                      direction="row"
                      sx={{ alignItems: 'center', gap: 1 }}
                    >
                      <CheckCircleOutline fontSize="small" color="secondary" />
                      <Typography>{item}</Typography>
                    </Stack>
                  ))}
                </Box>
              ) : (
                <Typography color="text.secondary" sx={{ mt: 1 }}>
                  Chưa có tiện nghi được công bố.
                </Typography>
              )}
              {contact && (
                <>
                  <Divider sx={{ my: 3 }} />
                  <Typography variant="h5" component="h2">
                    Tiện ích cơ sở
                  </Typography>
                  <Amenities items={contact.amenities} />
                  <Button
                    component={Link}
                    to={`/locations/${contact.locationId}`}
                    variant="outlined"
                  >
                    Xem các phòng khác tại cơ sở
                  </Button>
                </>
              )}
            </Box>
            <Card
              variant="outlined"
              sx={{ p: { xs: 2, md: 3 }, position: { md: 'sticky' }, top: 100, minWidth: 0 }}
            >
              <Typography variant="body2" color="text.secondary">
                Giá thuê tham khảo
              </Typography>
              <Price value={room.indicativePrice} />
              <Divider sx={{ my: 2 }} />
              <Status
                loading={location.isPending}
                fetching={location.isFetching}
                error={location.error}
                retry={() => location.refetch()}
              />
              {contact && <Contact location={contact} />}
              <Typography color="text.secondary" variant="body2">
                Giá và tình trạng phòng là thông tin tham khảo. Vui lòng liên hệ cơ sở để biết chi
                tiết.
              </Typography>
            </Card>
          </Box>
          {contact && (contact.contactPhone || contact.contactEmail) && (
            <Box
              sx={{
                display: { xs: 'flex', md: 'none' },
                position: 'fixed',
                zIndex: 10,
                bottom: 0,
                left: 0,
                right: 0,
                gap: 1,
                alignItems: 'center',
                justifyContent: 'space-between',
                bgcolor: 'background.paper',
                borderTop: '1px solid',
                borderColor: 'divider',
                p: 1.5,
                pb: 'max(12px, env(safe-area-inset-bottom))',
              }}
            >
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="caption" color="text.secondary">
                  Giá tham khảo
                </Typography>
                <Typography sx={{ fontWeight: 700 }} color="primary.main">
                  {room.indicativePrice == null
                    ? 'Liên hệ để biết giá'
                    : `${new Intl.NumberFormat('vi-VN').format(room.indicativePrice)} ₫/tháng`}
                </Typography>
              </Box>
              {contact.contactPhone ? (
                <Button
                  component="a"
                  href={`tel:${contact.contactPhone}`}
                  variant="contained"
                  color="secondary"
                  startIcon={<PhoneOutlined />}
                >
                  Gọi điện
                </Button>
              ) : (
                <Button
                  component="a"
                  href={`mailto:${contact.contactEmail}`}
                  variant="contained"
                  startIcon={<EmailOutlined />}
                >
                  Gửi email
                </Button>
              )}
            </Box>
          )}
        </>
      )}
    </>
  );
}
export function NotFoundPage() {
  usePublicMeta('Không tìm thấy trang', 'Trang bạn yêu cầu không tồn tại trên BHome.', false);
  return (
    <>
      <Typography variant="h4" component="h1" sx={{ mb: 2 }}>
        Không tìm thấy trang
      </Typography>
      <Button component={Link} to="/locations" variant="contained">
        Khám phá cơ sở
      </Button>
    </>
  );
}

export function ContactPage() {
  const query = useQuery({
    queryKey: ['public', 'locations'],
    queryFn: ({ signal }) => publicInformation.locations(signal),
  });
  usePublicMeta('Liên hệ', 'Liên hệ trực tiếp với các cơ sở công khai của BHome.');
  return (
    <Stack spacing={3}>
      <Typography component="h1" variant="h3" sx={{ fontSize: { xs: '2rem', md: '3rem' } }}>
        Liên hệ cơ sở
      </Typography>
      <Typography color="text.secondary">
        Chọn cơ sở bạn quan tâm để được tư vấn về giá và tình trạng phòng.
      </Typography>
      <Status
        loading={query.isPending}
        fetching={query.isFetching}
        error={query.error}
        retry={() => query.refetch()}
      />
      {!query.error && query.data?.length === 0 && (
        <Alert severity="info">Hiện chưa có cơ sở được công bố. Vui lòng quay lại sau.</Alert>
      )}
      {!query.error && (
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: {
              xs: '1fr',
              sm: 'repeat(2,minmax(0,1fr))',
              lg: 'repeat(3,minmax(0,1fr))',
            },
            gap: 2,
          }}
        >
          {query.data?.map((location) => (
            <Card variant="outlined" key={location.locationId} sx={{ p: 2.5 }}>
              <Typography component="h2" variant="h6">
                {location.name}
              </Typography>
              <Typography color="text.secondary">{location.address}</Typography>
              <Contact location={location} />
              <Button component={Link} to={`/locations/${location.locationId}`} fullWidth>
                Xem cơ sở
              </Button>
            </Card>
          ))}
        </Box>
      )}
    </Stack>
  );
}
