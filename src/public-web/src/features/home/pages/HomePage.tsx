import { Box, Typography, Button, Stack, TextField, MenuItem } from '@mui/material';
import SearchOutlined from '@mui/icons-material/SearchOutlined';
import ApartmentOutlined from '@mui/icons-material/ApartmentOutlined';
import { Link, useNavigate } from 'react-router';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LocationsPage, RoomSummary, Photo, Status } from './PublicContentPages';
import { publicInformation, publicPhotoUrl } from '../../../services/publicInformation';

export default function HomePage() {
  const [search, setSearch] = useState('');
  const [price, setPrice] = useState('');
  const [capacity, setCapacity] = useState('');
  const navigate = useNavigate();
  const locations = useQuery({
    queryKey: ['public', 'locations'],
    queryFn: ({ signal }) => publicInformation.locations(signal),
  });
  const rooms = useQuery({
    queryKey: ['public', 'featured-rooms'],
    queryFn: ({ signal }) =>
      publicInformation.searchRooms(
        new URLSearchParams({ vacancy: 'Available', sort: 'available', page: '1', pageSize: '3' }),
        signal,
      ),
  });
  const hero = locations.data?.find((location) =>
    location.photos.some((photo) => publicPhotoUrl(photo)),
  );
  const photo = hero?.photos.find((item) => publicPhotoUrl(item));
  function submit() {
    const params = new URLSearchParams({ vacancy: 'Available' });
    if (search.trim()) params.set('q', search.trim());
    if (price) params.set('maxPrice', price);
    if (capacity) params.set('capacity', capacity);
    navigate('/rooms?' + params.toString());
  }
  return (
    <Stack spacing={{ xs: 4, md: 7 }}>
      <Box
        sx={{
          p: { xs: 2.5, md: 5 },
          bgcolor: '#eaf2fa',
          borderRadius: 4,
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', md: 'minmax(0,1.1fr) minmax(0,1fr)' },
          gap: 4,
          alignItems: 'center',
        }}
      >
        <Box>
          <Typography variant="overline" color="secondary.main" sx={{ fontWeight: 700 }}>
            KHÔNG GIAN SỐNG CÙNG BHOME
          </Typography>
          <Typography
            variant="h2"
            component="h1"
            sx={{
              fontWeight: 700,
              fontSize: { xs: '2.4rem', md: '4rem' },
              lineHeight: 1.12,
              mb: 3,
            }}
          >
            Chào mừng đến với BHome
          </Typography>
          <Typography
            sx={{
              maxWidth: '60ch',
              fontSize: { xs: '1rem', md: '1.125rem' },
              mb: 3,
              color: 'text.secondary',
            }}
          >
            Khám phá phòng cho thuê, xem giá và tiện nghi. Tìm không gian phù hợp rồi liên hệ trực
            tiếp với cơ sở.
          </Typography>
          <Stack sx={{ gap: 1.5, p: 2, bgcolor: 'background.paper', borderRadius: 3 }}>
            <TextField
              fullWidth
              label="Bạn muốn sống ở đâu?"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') submit();
              }}
              slotProps={{
                input: { startAdornment: <SearchOutlined color="action" sx={{ mr: 1 }} /> },
                htmlInput: { maxLength: 200 },
              }}
            />
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 1 }}>
              <TextField
                select
                size="small"
                label="Ngân sách"
                value={price}
                onChange={(event) => setPrice(event.target.value)}
              >
                <MenuItem value="">Mọi mức giá</MenuItem>
                <MenuItem value="3000000">Đến 3 triệu</MenuItem>
                <MenuItem value="5000000">Đến 5 triệu</MenuItem>
                <MenuItem value="8000000">Đến 8 triệu</MenuItem>
                <MenuItem value="10000000">Đến 10 triệu</MenuItem>
              </TextField>
              <TextField
                select
                size="small"
                label="Số người ở"
                value={capacity}
                onChange={(event) => setCapacity(event.target.value)}
              >
                <MenuItem value="">Tất cả</MenuItem>
                {[1, 2, 3, 4].map((value) => (
                  <MenuItem key={value} value={String(value)}>
                    {value} người trở lên
                  </MenuItem>
                ))}
              </TextField>
            </Box>
            <Button
              onClick={submit}
              variant="contained"
              size="large"
              startIcon={<SearchOutlined />}
            >
              Tìm phòng còn trống
            </Button>
          </Stack>
          <Button component={Link} to="/locations" sx={{ mt: 1 }}>
            Khám phá cơ sở
          </Button>
        </Box>
        {hero && photo ? (
          <Box sx={{ position: 'relative', minWidth: 0, display: { xs: 'none', md: 'block' } }}>
            <Photo photo={photo} name={hero.name} variant="preview" ratio="4/3" />
            <Box
              sx={{
                position: 'absolute',
                bottom: 16,
                left: 16,
                bgcolor: 'background.paper',
                borderRadius: 2,
                p: 1.5,
                maxWidth: '90%',
              }}
            >
              <Typography sx={{ fontWeight: 600 }}>{hero.name}</Typography>
              <Typography variant="caption" color="text.secondary">
                {hero.address}
              </Typography>
            </Box>
          </Box>
        ) : (
          <Box
            sx={{
              display: { xs: 'none', md: 'grid' },
              placeItems: 'center',
              minHeight: 300,
              bgcolor: '#dceaf6',
              borderRadius: 3,
            }}
          >
            <ApartmentOutlined sx={{ fontSize: 120, color: 'primary.main', opacity: 0.35 }} />
          </Box>
        )}
      </Box>
      <Box>
        <Stack
          direction="row"
          sx={{ justifyContent: 'space-between', alignItems: 'center', gap: 1, mb: 2 }}
        >
          <Typography component="h2" variant="h4" sx={{ fontSize: { xs: '1.45rem', md: '2rem' } }}>
            Phòng còn trống
          </Typography>
          <Button component={Link} to="/rooms?vacancy=Available">
            Xem tất cả
          </Button>
        </Stack>
        <Status
          loading={rooms.isPending}
          fetching={rooms.isFetching}
          error={rooms.error}
          retry={() => rooms.refetch()}
        />
        {!rooms.error &&
          rooms.data &&
          (rooms.data.items?.length ? (
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: {
                  xs: '1fr',
                  sm: 'repeat(2,minmax(0,1fr))',
                  md: 'repeat(3,minmax(0,1fr))',
                },
                gap: 2,
              }}
            >
              {rooms.data.items.map((room) => (
                <RoomSummary room={room} key={room.roomId} />
              ))}
            </Box>
          ) : (
            <Typography color="text.secondary">Chưa có phòng còn trống được công bố.</Typography>
          ))}
      </Box>
      <Box>
        <LocationsPage home />
      </Box>
    </Stack>
  );
}
