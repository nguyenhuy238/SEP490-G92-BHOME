import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { beforeEach, expect, it, vi } from 'vitest';
import { TenantsApiPage } from './TenantsApiPage';
const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../meters/useMeterApi', () => ({ useMeterApi: () => ({ request: mocks.request }) }));
vi.mock('../../../../../packages/client-core/src/auth', () => ({
  useAuth: () => ({ session: { userId: 'owner', roles: ['Owner'] } }),
}));
const person = {
  id: 'resident',
  locationId: 'location',
  roomId: 'room',
  roomNumber: 'Synthetic room',
  displayLabel: 'Synthetic resident',
  residentType: 'CoOccupant',
  verificationStatus: 'Pending',
  version: 'a'.repeat(64),
  tenancies: [],
  tenantUserId: null,
  contactEmail: 'synthetic@example.test',
  contactPhone: null,
};
beforeEach(() => {
  mocks.request.mockReset();
  mocks.request.mockImplementation(async (path: string) =>
    path === '/api/v1/residents/resident'
      ? person
      : path === '/api/v1/locations/location'
        ? { id: 'location', name: 'Synthetic location' }
        : path.includes('/preparation/accounts')
          ? []
          : { items: path.startsWith('/api/v1/residents?') ? [person] : [], totalCount: 1 },
  );
});
function mount() {
  render(
    <MemoryRouter>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <TenantsApiPage />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
it('does not label a failed resident query as an empty collection', async () => {
  const request = mocks.request.getMockImplementation()!;
  mocks.request.mockImplementation((path: string) =>
    path.startsWith('/api/v1/residents?')
      ? Promise.reject(new Error('Synthetic unavailable'))
      : request(path),
  );
  mount();
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.queryByText('Không có dữ liệu phù hợp với bộ lọc.')).not.toBeInTheDocument();
});
it('forwards paginated search to administration and keeps identity confirmation out of Owner actions', async () => {
  mount();
  fireEvent.change(screen.getByLabelText('Tìm tên hoặc phòng'), { target: { value: 'synthetic' } });
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      expect.stringContaining('search=synthetic'),
      expect.anything(),
    ),
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Xem chi tiết' }));
  const drawer = await screen.findByRole('dialog', { name: 'Hồ sơ khách thuê' });
  expect(await within(drawer).findByText(/không hiển thị CCCD/i)).toBeInTheDocument();
  fireEvent.click(within(drawer).getByRole('button', { name: 'Quản lý tài khoản & liên hệ' }));
  expect(screen.queryByRole('button', { name: 'Xác nhận định danh' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Gửi lời mời Tenant' })).toBeDisabled();
});
it('uses the bounded server projection and distinguishes holding from actual residence', async () => {
  const request = mocks.request.getMockImplementation()!;
  const active = {
    ...person,
    accountName: 'Synthetic account',
    tenantUserId: 'tenant-account',
    accountIsActive: true,
    locationName: 'Projected location',
    residenceStatus: 'Residing',
    relevantTenancy: { contractKind: 'MAIN', status: 'Active' },
  };
  const holding = {
    ...person,
    id: 'holding-resident',
    displayLabel: 'Synthetic holding',
    locationName: 'Projected location',
    residenceStatus: 'NotApplicable',
    relevantTenancy: { contractKind: 'HOLDING', status: 'Active' },
  };
  const inactive = {
    ...person,
    id: 'inactive-resident',
    displayLabel: 'Synthetic inactive',
    tenantUserId: 'inactive-account',
    accountIsActive: false,
    locationName: 'Projected location',
    residenceStatus: 'MovedOut',
  };
  mocks.request.mockImplementation((path: string) =>
    path.startsWith('/api/v1/residents?')
      ? Promise.resolve({ items: [active, holding, inactive], totalCount: 3 })
      : request(path),
  );
  mount();
  const activeRow = await screen.findByRole('row', { name: /Synthetic account/ });
  expect(within(activeRow).getByText('Đang lưu trú')).toBeVisible();
  expect(within(activeRow).getByText('Đang hoạt động')).toBeVisible();
  expect(within(activeRow).getByText('Thuê chính thức · Đang hiệu lực')).toBeVisible();
  const holdingRow = screen.getByRole('row', { name: /Synthetic holding/ });
  expect(within(holdingRow).getByText('Không áp dụng')).toBeVisible();
  expect(within(holdingRow).getByText('Giữ chỗ · Đang hiệu lực')).toBeVisible();
  expect(within(holdingRow).getByText('Chưa liên kết')).toBeVisible();
  const inactiveRow = screen.getByRole('row', { name: /Synthetic inactive/ });
  expect(within(inactiveRow).getByText('Ngừng hoạt động')).toBeVisible();
  expect(within(inactiveRow).getByText('Đã rời phòng')).toBeVisible();
  expect(mocks.request.mock.calls.some(([path]) => path === '/api/v1/locations/location')).toBe(
    false,
  );
});
it('shows the contract location and actual dates independently of the current room', async () => {
  const request = mocks.request.getMockImplementation()!;
  const history = {
    contractId: 'previous',
    contractKind: 'MAIN',
    status: 'Terminated',
    role: 'Representative',
    residenceFrom: '2026-01-01',
    residenceTo: '2026-12-31',
    actualResidenceFrom: '2026-01-03',
    actualMoveOutDate: '2026-10-01',
    roomId: 'previous-room',
    roomNumber: 'P099',
    locationName: 'Cơ sở cũ',
  };
  const resident = {
    ...person,
    tenancies: [history],
    relevantTenancy: history,
    residenceStatus: 'MovedOut',
  };
  mocks.request.mockImplementation((path: string) =>
    path === '/api/v1/residents/resident'
      ? Promise.resolve(resident)
      : path.startsWith('/api/v1/residents?')
        ? Promise.resolve({ items: [resident], totalCount: 1 })
        : request(path),
  );
  mount();
  expect(await screen.findByText('Phòng hợp đồng: P099 · Cơ sở cũ')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết' }));
  const drawer = await screen.findByRole('dialog', { name: 'Hồ sơ khách thuê' });
  expect(await within(drawer).findByText('P099 · Cơ sở cũ', { exact: true })).toBeVisible();
  expect(within(drawer).getByText('Dự kiến: 01/01/2026 – 31/12/2026')).toBeVisible();
  expect(within(drawer).getByText('Vào ở: 03/01/2026 · Rời phòng: 01/10/2026')).toBeVisible();
});
it('updates only the workspace label with its reviewed version and reason', async () => {
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Xem chi tiết' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Chỉnh sửa tên hồ sơ' }));
  fireEvent.change(await screen.findByLabelText('Tên hiển thị hồ sơ'), {
    target: { value: 'Updated label' },
  });
  fireEvent.change(screen.getByLabelText('Lý do chỉnh sửa'), {
    target: { value: 'Synthetic correction' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu tên hiển thị' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Xác nhận' }));
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      '/api/v1/residents/resident/workspace-label',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({
          displayLabel: 'Updated label',
          version: 'a'.repeat(64),
          reason: 'Synthetic correction',
        }),
      }),
    ),
  );
});

it('shows room and location in the list, keeping contact information inside the selected profile', async () => {
  mount();
  expect(await screen.findByText('Synthetic location')).toBeVisible();
  expect(screen.getByText('Synthetic room')).toBeVisible();
  expect(screen.queryByText(/synthetic@example.test/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết' }));
  const drawer = await screen.findByRole('dialog', { name: 'Hồ sơ khách thuê' });
  expect(await within(drawer).findByText('Chưa có hợp đồng liên kết.')).toBeVisible();
  fireEvent.click(within(drawer).getByRole('button', { name: 'Quản lý tài khoản & liên hệ' }));
  expect(await within(drawer).findByText('Email liên hệ: synthetic@example.test')).toBeVisible();
  fireEvent.click(within(drawer).getByRole('button', { name: 'Đóng chi tiết' }));
  await waitFor(() =>
    expect(screen.queryByRole('dialog', { name: 'Hồ sơ khách thuê' })).not.toBeInTheDocument(),
  );
});
