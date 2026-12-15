import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material';
import { AuthProvider } from '../../../../packages/client-core/src/auth';
import { PortalProvider } from './PortalProvider';
import { AppRouter } from './router';
import { portalRoutes } from './routePaths';
import { demoAuth, DEMO_USER, DEMO_PASSWORD } from '../services/demoAuth';
import { theme } from '../theme/theme';
// Keep module evaluation outside the route-render deadline. The /debts lazy
// import previously remained at the root Suspense fallback under full-suite
// load. AppRouter still has to resolve its own lazy route and render the page.
import '../features/debts/pages/DebtsPage';
vi.mock('../services/config', () => ({ isMockMode: true, apiBaseUrl: '' }));
// jsdom has no physical chart/grid layout; behavioral smoke tests do not assert pixels.
vi.mock('recharts', async () => {
  const real = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...real,
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
      <div style={{ width: 600, height: 300 }}>{children}</div>
    ),
  };
});
beforeAll(async () => {
  await demoAuth.login(DEMO_USER, DEMO_PASSWORD);
});
beforeEach(() => localStorage.clear());
it('redirects the old SMS recovery URL to the email recovery dialog', async () => {
  await demoAuth.logout();
  render(
    <ThemeProvider theme={theme}>
      <AuthProvider>
        <PortalProvider>
          <MemoryRouter initialEntries={['/forgot-password']}>
            <AppRouter />
          </MemoryRouter>
        </PortalProvider>
      </AuthProvider>
    </ThemeProvider>,
  );
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByRole('textbox', { name: 'Email' })).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: 'Gửi hướng dẫn' })).toBeInTheDocument();
  expect(screen.queryByText(/SMS/)).not.toBeInTheDocument();
});
it('redirects the retired MySign configuration URL to contracts', async () => {
  await demoAuth.login(DEMO_USER, DEMO_PASSWORD);
  render(
    <ThemeProvider theme={theme}>
      <AuthProvider>
        <PortalProvider>
          <MemoryRouter initialEntries={['/digital-signing']}>
            <AppRouter />
          </MemoryRouter>
        </PortalProvider>
      </AuthProvider>
    </ThemeProvider>,
  );
  expect(
    await screen.findByRole('heading', { name: 'Quản lý hợp đồng' }, { timeout: 20000 }),
  ).toBeInTheDocument();
  expect(screen.queryByRole('tab', { name: 'Cấu hình tích hợp MySign' })).not.toBeInTheDocument();
}, 25000);
it('protects deep links and returns to the requested screen after demo login', async () => {
  await demoAuth.logout();
  render(
    <ThemeProvider theme={theme}>
      <AuthProvider>
        <PortalProvider>
          <MemoryRouter initialEntries={['/invoices']}>
            <AppRouter />
          </MemoryRouter>
        </PortalProvider>
      </AuthProvider>
    </ThemeProvider>,
  );
  expect(await screen.findByRole('heading', { name: 'Đăng nhập tài khoản' })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Email hoặc số điện thoại'), {
    target: { value: DEMO_USER },
  });
  fireEvent.change(screen.getByLabelText('Mật khẩu'), { target: { value: DEMO_PASSWORD } });
  fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập vào hệ thống' }));
  expect(
    await screen.findByRole('heading', { name: 'Hóa đơn phòng' }, { timeout: 20000 }),
  ).toBeInTheDocument();
}, 25000);
it.each(portalRoutes)(
  'renders independent route %s without API calls',
  async (path) => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    try {
      render(
        <ThemeProvider theme={theme}>
          <AuthProvider>
            <PortalProvider>
              <MemoryRouter initialEntries={[path]}>
                <AppRouter />
              </MemoryRouter>
            </PortalProvider>
          </AuthProvider>
        </ThemeProvider>,
      );
      // Wait for the lazy page's real heading without scanning every cell in the
      // mock property/finance tables on each polling iteration.
      await waitFor(() => expect(document.querySelector('h1')).toBeVisible(), {
        timeout: 20000,
      });
      expect(document.querySelectorAll('h1')).toHaveLength(1);
      expect(document.querySelector('h1')).toHaveRole('heading');
      if (path === '/debts') {
        expect(document.querySelector('h1')).toHaveTextContent('Công nợ phòng');
      }
      if (
        path === '/configuration/holding-contracts' ||
        path === '/configuration/contract-templates?type=Holding' ||
        path === '/contracts/settings'
      ) {
        const label = path.includes('holding-contracts')
          ? 'Giữ chỗ'
          : path.includes('contract-templates')
            ? 'Mẫu hợp đồng'
            : 'Bên cho thuê';
        expect(screen.getByRole('tab', { name: label })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByRole('tabpanel')).toHaveTextContent(
          'Cấu hình hợp đồng chỉ hoạt động ở chế độ API.',
        );
        expect(screen.getByRole('tab', { name: 'Thuê chính thức' })).toBeVisible();
      }
      expect(screen.getByRole('navigation', { name: 'Điều hướng chính' })).toBeInTheDocument();
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  },
  30000,
);

it('mounts the Owner-only investment child route inside a Location Workspace in demo mode', async () => {
  render(
    <ThemeProvider theme={theme}>
      <AuthProvider>
        <PortalProvider>
          <MemoryRouter initialEntries={['/locations/loc-1/investment']}>
            <AppRouter />
          </MemoryRouter>
        </PortalProvider>
      </AuthProvider>
    </ThemeProvider>,
  );
  // Phase 7 finance uses the real authenticated Owner session. Demo sign-in
  // grants access to the mock Location shell but deliberately has no API JWT.
  // Its child route must mount and show the authorization boundary rather than
  // silently falling back to the old investment screen.
  expect(
    await screen.findByText(
      'Chỉ Owner được truy cập thông tin vốn và chi phí của cơ sở.',
      {},
      { timeout: 10000 },
    ),
  ).toBeInTheDocument();
  expect(
    screen.getByRole('heading', { name: 'BHOME Central 1 - Bạch Đằng', level: 1 }),
  ).toBeInTheDocument();
}, 15000);

it('keeps property functions inside the selected Location Workspace', async () => {
  render(
    <ThemeProvider theme={theme}>
      <AuthProvider>
        <PortalProvider>
          <MemoryRouter initialEntries={['/locations']}>
            <AppRouter />
          </MemoryRouter>
        </PortalProvider>
      </AuthProvider>
    </ThemeProvider>,
  );

  const navigation = await screen.findByRole(
    'navigation',
    { name: 'Điều hướng chính' },
    { timeout: 12000 },
  );
  // One accessibility-tree scan per group avoids repeating expensive jsdom visibility/name
  // calculations. Keep exact accessible names, uniqueness and absent-link assertions.
  const expectedLinks: Record<string, string> = {
    '/locations': 'Cơ sở',
    '/configuration/room-types': 'Loại phòng mẫu',
    '/configuration/assets': 'Tài sản mẫu',
  };
  const propertyLinks = within(navigation).getAllByRole('link', {
    name: /^(Cơ sở|Loại phòng mẫu|Tài sản mẫu)$/,
  });
  expect(propertyLinks.map((link) => link.getAttribute('href')).sort()).toEqual(
    Object.keys(expectedLinks).sort(),
  );
  propertyLinks.forEach((link) =>
    expect(link).toHaveAccessibleName(expectedLinks[link.getAttribute('href')!]),
  );
  expect(propertyLinks.map((link) => link.getAttribute('href'))).toEqual([
    '/locations',
    '/configuration/assets',
    '/configuration/room-types',
  ]);
  expect(
    within(navigation).getByRole('link', { name: 'Phân công nhân viên cho từng cơ sở' }),
  ).toHaveAttribute('href', '/staff-assignments');
  expect(within(navigation).queryByRole('link', { name: 'Phân công cơ sở' })).toBeNull();
  expect(
    within(navigation).queryByRole('link', {
      name: /^(Phòng|Loại phòng|Tài sản|Giá thuê & Biểu phí)$/,
    }),
  ).not.toBeInTheDocument();
  // Select the exact anchor text before checking semantics/visibility, rather than
  // computing accessible names for every unrelated link in the page.
  const locationLinks = await screen.findAllByText('Xem cơ sở', { selector: 'a', exact: true });
  locationLinks.forEach((link) => {
    expect(link).toHaveRole('link');
    expect(link).toHaveAccessibleName('Xem cơ sở');
    expect(link).toBeVisible();
  });
  expect(locationLinks[0]).toHaveAttribute('href', '/locations/loc-1/overview');
  fireEvent.click(locationLinks[0]);
  // Locate exact visible text before asserting semantics, avoiding repeated whole-page
  // accessibility scans over the room grid on a two-core CI runner.
  const heading = await screen.findByText(
    'BHOME Central 1 - Bạch Đằng',
    { selector: 'h1', exact: true },
    { timeout: 12000 },
  );
  expect(heading).toHaveRole('heading');
  expect(heading).toHaveAccessibleName('BHOME Central 1 - Bạch Đằng');
  expect(heading).toBeVisible();
  for (const [name, href] of [
    ['Phòng & Sơ đồ tầng', '/locations/loc-1/rooms'],
    ['Vốn & Chi phí', '/locations/loc-1/investment'],
  ]) {
    const tab = screen.getByText(name, { selector: 'a[role="tab"]', exact: true });
    expect(tab).toHaveRole('tab');
    expect(tab).toHaveAccessibleName(name);
    expect(tab).toBeVisible();
    expect(tab).toHaveAttribute('href', href);
  }
  const roomsHeading = screen.getByText('Không gian phòng theo tầng', {
    selector: 'h2',
    exact: true,
  });
  expect(roomsHeading).toHaveRole('heading');
  expect(roomsHeading).toHaveAccessibleName('Không gian phòng theo tầng');
  expect(roomsHeading).toBeVisible();
  expect(document.querySelector('a[href="/rooms/room-0"]')).toBeInTheDocument();
  expect(document.querySelector('a[href="/rooms/room-25"]')).not.toBeInTheDocument();
}, 30000);

it('isolates the room space by Location route context', async () => {
  render(
    <ThemeProvider theme={theme}>
      <AuthProvider>
        <PortalProvider>
          <MemoryRouter initialEntries={['/locations/loc-2/overview']}>
            <AppRouter />
          </MemoryRouter>
        </PortalProvider>
      </AuthProvider>
    </ThemeProvider>,
  );

  expect(
    await screen.findByRole('heading', {
      level: 1,
      name: 'BHOME Riverside 2 - Phan Xích Long',
    }),
  ).toBeInTheDocument();
  expect(document.querySelector('a[href="/rooms/room-25"]')).toBeInTheDocument();
  expect(document.querySelector('a[href="/rooms/room-0"]')).not.toBeInTheDocument();
}, 15000);
