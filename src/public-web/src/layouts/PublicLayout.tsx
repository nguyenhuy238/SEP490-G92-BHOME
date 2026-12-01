import {
  AppBar,
  Toolbar,
  Typography,
  Box,
  Container,
  Button,
  Menu,
  MenuItem,
  IconButton,
  Stack,
} from '@mui/material';
import MenuIcon from '@mui/icons-material/Menu';
import { useEffect, useState } from 'react';
import { Outlet, Link, useLocation } from 'react-router';

const navigation = [
  { to: '/', label: 'Trang chủ' },
  { to: '/locations', label: 'Cơ sở' },
  { to: '/rooms', label: 'Tìm phòng' },
  { to: '/contact', label: 'Liên hệ' },
];

export default function PublicLayout() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [pathname]);
  return (
    <>
      <AppBar
        position="sticky"
        color="inherit"
        elevation={0}
        sx={{ borderBottom: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}
      >
        <Toolbar
          sx={{
            gap: 2,
            width: '100%',
            maxWidth: 1440,
            mx: 'auto',
            px: { xs: 2, sm: 3 },
            minHeight: { xs: 64, md: 76 },
          }}
        >
          <Box
            component={Link}
            to="/"
            aria-label="BHome - Trang chủ"
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 1,
              flexGrow: 1,
              minWidth: 0,
              textDecoration: 'none',
              color: 'inherit',
              minHeight: 44,
              '&:focus-visible': { outlineColor: 'primary.main' },
            }}
          >
            <Box
              component="img"
              src="/bhome-mark.png"
              alt=""
              aria-hidden="true"
              sx={{
                width: 40,
                height: 40,
                p: 0.4,
                borderRadius: 1,
                bgcolor: 'common.white',
                objectFit: 'contain',
                flexShrink: 0,
              }}
            />
            <Typography
              variant="h6"
              color="primary.main"
              sx={{ fontWeight: 750, letterSpacing: '-0.02em' }}
            >
              BHome
            </Typography>
          </Box>

          <Box
            component="nav"
            aria-label="Điều hướng chính"
            sx={{
              display: { xs: 'none', sm: 'flex' },
              flexShrink: 0,
              gap: { xs: 1.5, sm: 3 },
              '& a': { display: 'flex', alignItems: 'center', minHeight: 44, whiteSpace: 'nowrap' },
              '& a:focus-visible': {
                outline: '2px solid',
                outlineColor: 'primary.main',
                outlineOffset: 2,
              },
            }}
          >
            {navigation.map(({ to, label }) => (
              <Button
                key={to}
                component={Link}
                to={to}
                aria-current={
                  pathname === to || (to !== '/' && pathname.startsWith(to + '/'))
                    ? 'page'
                    : undefined
                }
                sx={{
                  color: pathname === to ? 'primary.main' : 'text.primary',
                  borderBottom: pathname === to ? '2px solid' : '2px solid transparent',
                  borderRadius: 0,
                }}
              >
                {label}
              </Button>
            ))}
          </Box>
          <IconButton
            aria-label="Mở menu điều hướng"
            aria-expanded={!!anchor}
            onClick={(event) => setAnchor(event.currentTarget)}
            sx={{ display: { xs: 'inline-flex', sm: 'none' } }}
          >
            <MenuIcon />
          </IconButton>
          <Menu
            anchorEl={anchor}
            open={!!anchor}
            onClose={() => setAnchor(null)}
            slotProps={{ list: { 'aria-label': 'Điều hướng chính' } }}
          >
            {navigation.map(({ to, label }) => (
              <MenuItem
                key={to}
                component={Link}
                to={to}
                selected={pathname === to}
                onClick={() => setAnchor(null)}
              >
                {label}
              </MenuItem>
            ))}
          </Menu>
        </Toolbar>
      </AppBar>

      <Container
        component="main"
        maxWidth={false}
        sx={{ maxWidth: 1440, py: { xs: 3, md: 5 }, minHeight: '70vh', overflowWrap: 'anywhere' }}
      >
        <Outlet />
      </Container>

      <Box
        component="footer"
        sx={{
          py: 4,
          pb: { xs: 12, sm: 4 },
          bgcolor: '#eef4fa',
          borderTop: '1px solid',
          borderColor: 'divider',
        }}
      >
        <Container maxWidth="lg">
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            sx={{ justifyContent: 'space-between', gap: 2 }}
          >
            <Box>
              <Typography variant="h6" color="primary.main" sx={{ fontWeight: 700 }}>
                BHome
              </Typography>
              <Typography color="text.secondary" variant="body2">
                Khám phá cơ sở và phòng cho thuê.
              </Typography>
            </Box>
            <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 2 }}>
              <Link to="/locations">Danh sách cơ sở</Link>
              <Link to="/rooms">Danh sách phòng</Link>
              <Link to="/contact">Thông tin liên hệ</Link>
            </Stack>
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 3 }}>
            © BHome · Giá và tình trạng phòng mang tính tham khảo. Liên hệ trực tiếp cơ sở để xác
            nhận.
          </Typography>
        </Container>
      </Box>
    </>
  );
}
