import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { theme } from '../../theme/theme';
import type { Invoice } from '../../../../../packages/client-core/src/invoices';
import InvoicesPage, { LiveInvoicesPage } from './pages/InvoicesPage';
import { BillingConfigurationPage } from './pages/BillingConfigurationPage';

const mocks = vi.hoisted(() => ({
  api: {
    request: vi.fn(),
    list: vi.fn(),
    get: vi.fn(),
    draft: vi.fn(),
    refresh: vi.fn(),
    finalize: vi.fn(),
    schedule: vi.fn(),
    policies: vi.fn(),
    saveSchedule: vi.fn(),
  },
}));
vi.mock('./hooks/useInvoiceApi', () => ({ useInvoiceApi: () => mocks.api }));
vi.mock('../../services/config', () => ({ isMockMode: false, apiBaseUrl: '' }));
vi.mock('../property-api/propertyApi', () => ({
  usePropertyApi: () => ({
    roomTypes: vi.fn().mockResolvedValue({ items: [] }),
    rooms: vi.fn().mockResolvedValue({ items: [] }),
  }),
}));
vi.mock('../payments/OwnerInvoicePaymentPanel', () => ({ OwnerInvoicePaymentPanel: () => null }));
vi.mock('../../../../../packages/client-core/src/auth', () => ({
  useAuth: () => ({ session: { userId: 'owner' } }),
}));
const invoice: Invoice = {
  id: 'bill',
  roomId: 'room',
  locationId: 'location',
  roomNumber: 'P101',
  locationName: 'Synthetic',
  billingPeriod: '2026-10-01',
  status: 'Draft',
  version: 2,
  total: '3119250',
  missingInputs: [],
  scheduledFinalDate: '2026-11-01',
  dueDate: '2026-11-10',
  finalizedAt: null,
  representativeTenantUserId: 'tenant',
  lines: [
    {
      id: 'line',
      category: 'Electricity',
      chargeCode: 'ELECTRICITY',
      name: 'Điện tổng hợp',
      policyId: 'policy',
      policyVersion: 1,
      rateDate: '2026-10-01',
      rate: '3500',
      quantity: '25.5',
      occupiedDays: 31,
      periodDays: 31,
      amount: '89250',
      meterReadingId: 'reading',
      previousReading: '100',
      confirmedReading: '125.5',
    },
  ],
};
function mount(element: React.ReactNode) {
  return render(
    <ThemeProvider theme={theme}>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter>{element}</MemoryRouter>
      </QueryClientProvider>
    </ThemeProvider>,
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(window.matchMedia).mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  mocks.api.request.mockResolvedValue([]);
  mocks.api.list.mockResolvedValue({ items: [invoice], page: 1, pageSize: 20, totalCount: 1 });
  mocks.api.get.mockResolvedValue(invoice);
  mocks.api.schedule.mockResolvedValue(undefined);
  mocks.api.policies.mockResolvedValue({ items: [], page: 1, totalCount: 0 });
});
afterEach(cleanup);
it('shows the contract month and both saved billing ranges in invoice details', async () => {
  const contractInvoice: Invoice = {
    ...invoice,
    billingPeriod: '2027-01-01',
    contractPeriod: {
      month: 2,
      cycleId: 'synthetic-cycle',
      anchor: '2026-12-25',
      rentStart: '2027-01-25',
      rentEnd: '2027-02-24',
      usageStart: '2026-12-25',
      usageEnd: '2027-01-24',
    },
  };
  mocks.api.list.mockResolvedValue({
    items: [contractInvoice],
    page: 1,
    pageSize: 20,
    totalCount: 1,
  });
  mocks.api.get.mockResolvedValue(contractInvoice);
  mount(<LiveInvoicesPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Xem chi tiết' }));
  expect(await screen.findByText(/Phòng P101 · Tháng thứ 2 của hợp đồng/)).toBeInTheDocument();
  expect(
    screen.getByText(
      /Tiền thuê: 25\/01\/2027 – 24\/02\/2027 · Điện nước, dịch vụ: 25\/12\/2026 – 24\/01\/2027/,
    ),
  ).toBeInTheDocument();
});
it('renders the actual live invoice route (not demo) when API mode is enabled', async () => {
  mount(<InvoicesPage />);
  await screen.findByRole('table', { name: 'Danh sách hóa đơn' });
  expect(mocks.api.list).toHaveBeenCalled();
  expect(screen.getByRole('group', { name: 'Lọc nhanh trạng thái hóa đơn' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Bản nháp' })).toHaveAttribute('aria-pressed', 'false');
  expect(screen.queryByText('Bạn cần làm gì?')).not.toBeInTheDocument();
  expect(screen.queryByText(/Mọi thao tác tại trang này chỉ thay đổi bản xem thử/)).toBeNull();
});
it('keeps creation out of the operational list and sends status/month filters to the server', async () => {
  mount(<LiveInvoicesPage />);
  expect(screen.queryByLabelText('Hợp đồng đại diện phòng trong kỳ')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Kỳ hóa đơn cần lọc'), { target: { value: '2026-11' } });
  fireEvent.click(screen.getByRole('button', { name: 'Bản nháp' }));
  expect(screen.getByRole('button', { name: 'Bản nháp' })).toHaveAttribute('aria-pressed', 'true');
  await waitFor(() =>
    expect(mocks.api.list).toHaveBeenCalledWith(
      1,
      expect.any(AbortSignal),
      '',
      expect.objectContaining({ billingPeriod: '2026-11-01', status: 'Draft' }),
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Lập hóa đơn nháp' }));
  expect(screen.getByRole('dialog', { name: 'Lập hóa đơn nháp' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Tạo / mở bản nháp' })).toBeDisabled();
  expect(screen.queryByLabelText('Hợp đồng đại diện phòng trong kỳ')).not.toBeInTheDocument();
  expect(screen.queryByRole('stepper')).not.toBeInTheDocument();
  expect(mocks.api.draft).not.toHaveBeenCalled();
});
it('creates by room and period without manual contract selection and preserves input after a server conflict', async () => {
  const room = '00000000-0000-4000-8000-000000000001';
  mocks.api.request.mockImplementation(async (path: string) => [
    {
      id: path.endsWith('/locations') ? 'location' : room,
      label: path.endsWith('/locations') ? 'Cơ sở tổng hợp' : 'Phòng tổng hợp',
    },
  ]);
  mocks.api.draft.mockRejectedValue({ status: 409 });
  mount(<LiveInvoicesPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Lập hóa đơn nháp' }));
  const dialog = screen.getByRole('dialog', { name: 'Lập hóa đơn nháp' });
  await waitFor(() =>
    expect(within(dialog).getByLabelText('Cơ sở')).not.toHaveAttribute('aria-disabled', 'true'),
  );
  fireEvent.mouseDown(within(dialog).getByLabelText('Cơ sở'));
  fireEvent.click(await screen.findByRole('option', { name: 'Cơ sở tổng hợp' }));
  await waitFor(() =>
    expect(within(dialog).getByLabelText('Phòng')).not.toHaveAttribute('aria-disabled', 'true'),
  );
  fireEvent.mouseDown(within(dialog).getByLabelText('Phòng'));
  fireEvent.click(await screen.findByRole('option', { name: 'Phòng tổng hợp' }));
  fireEvent.change(within(dialog).getByLabelText('Kỳ hóa đơn'), { target: { value: '2026-11' } });
  expect(
    within(dialog).queryByLabelText('Hợp đồng đại diện phòng trong kỳ'),
  ).not.toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo / mở bản nháp' }));
  expect(
    await within(dialog).findByText(
      'Cấu hình đã thay đổi hoặc bị xung đột. Tải lại và kiểm tra trước khi lưu.',
    ),
  ).toBeInTheDocument();
  await waitFor(() => expect(mocks.api.draft).toHaveBeenCalledWith(room, '2026-11-01'));
  expect(within(dialog).getByLabelText('Kỳ hóa đơn')).toHaveValue('2026-11');
  expect(
    within(dialog).queryByLabelText('Hợp đồng đại diện phòng trong kỳ'),
  ).not.toBeInTheDocument();
});
it('reopens the draft in the new filtered location without retaining the old room, and blocks failed or pending room reads', async () => {
  const locationA = 'location-a';
  const locationB = 'location-b';
  const roomA = { id: 'room-a1', label: 'Phòng A1' };
  const roomB = { id: 'room-b1', label: 'Phòng B1' };
  let rejectB!: (error: unknown) => void;
  const pendingB = new Promise<never>((_, reject) => {
    rejectB = reject;
  });
  let bCalls = 0;
  mocks.api.request.mockImplementation(async (path: string) => {
    if (path.endsWith('/locations'))
      return [
        { id: locationA, label: 'Cơ sở A' },
        { id: locationB, label: 'Cơ sở B' },
      ];
    if (path.includes('/location-a/rooms')) return [roomA];
    if (path.includes('/location-b/rooms')) {
      bCalls++;
      if (bCalls === 2) return pendingB;
      return [roomB];
    }
    return [];
  });
  mocks.api.draft.mockResolvedValue(invoice);
  mount(<LiveInvoicesPage />);
  const choose = async (label: string, option: string, root = screen) => {
    const select = root.getByLabelText(label);
    await waitFor(() => expect(select).not.toHaveAttribute('aria-disabled', 'true'));
    fireEvent.mouseDown(select);
    fireEvent.click(await screen.findByRole('option', { name: option }));
  };
  await screen.findByRole('table', { name: 'Danh sách hóa đơn' });
  await choose('Cơ sở lọc hóa đơn', 'Cơ sở A');
  await choose('Lọc danh sách hóa đơn theo phòng', 'Phòng A1');
  fireEvent.click(screen.getByRole('button', { name: 'Lập hóa đơn nháp' }));
  let dialog = screen.getByRole('dialog', { name: 'Lập hóa đơn nháp' });
  await waitFor(() => expect(within(dialog).getByLabelText('Phòng')).toHaveTextContent('Phòng A1'));
  fireEvent.change(within(dialog).getByLabelText('Kỳ hóa đơn'), { target: { value: '2026-11' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Hủy' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  await choose('Cơ sở lọc hóa đơn', 'Cơ sở B');
  await waitFor(() => expect(bCalls).toBe(1));
  fireEvent.click(screen.getByRole('button', { name: 'Lập hóa đơn nháp' }));
  dialog = screen.getByRole('dialog', { name: 'Lập hóa đơn nháp' });
  const submit = within(dialog).getByRole('button', { name: 'Tạo / mở bản nháp' });
  expect(within(dialog).getByLabelText('Cơ sở')).toHaveTextContent('Cơ sở B');
  expect(within(dialog).getByLabelText('Phòng')).not.toHaveTextContent('Phòng A1');
  expect(submit).toBeDisabled();
  fireEvent.click(submit);
  expect(mocks.api.draft).not.toHaveBeenCalled();
  await act(async () => rejectB({ status: 503 }));
  await within(dialog).findByRole('alert');
  expect(submit).toBeDisabled();
  fireEvent.click(submit);
  expect(mocks.api.draft).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Thử lại danh sách phòng' }));
  await choose('Phòng', 'Phòng B1', within(dialog) as typeof screen);
  expect(submit).toBeEnabled();
  fireEvent.click(submit);
  expect(mocks.api.draft).toHaveBeenCalledExactlyOnceWith(roomB.id, '2026-11-01');
});
it('shows persisted charges and finalizes only after explicit review confirmation, blocking duplicate clicks', async () => {
  let resolve!: (value: Invoice) => void;
  mocks.api.finalize.mockImplementation(
    () =>
      new Promise<Invoice>((done) => {
        resolve = done;
      }),
  );
  mount(<LiveInvoicesPage />);
  fireEvent.click(await screen.findByText('Xem chi tiết'));
  await screen.findByText('Điện tổng hợp');
  expect(screen.getByText('100 → 125,5')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Phát hành hóa đơn'));
  expect(mocks.api.finalize).not.toHaveBeenCalled();
  const dialog = screen.getByRole('dialog');
  const submit = within(dialog).getByText('Xác nhận phát hành');
  fireEvent.click(submit);
  fireEvent.click(submit);
  expect(mocks.api.finalize).toHaveBeenCalledTimes(1);
  expect(mocks.api.finalize).toHaveBeenCalledWith('bill', 2);
  mocks.api.get.mockResolvedValue({ ...invoice, status: 'Final', version: 3 });
  resolve({ ...invoice, status: 'Final', version: 3 });
  await screen.findByText('Đã phát hành — chi phí được giữ nguyên');
  expect(screen.queryByText('Phát hành hóa đơn')).toBeNull();
});
it('keeps incomplete drafts visible and disables finalization', async () => {
  mocks.api.get.mockResolvedValue({ ...invoice, missingInputs: ['confirmed_reading_Water'] });
  mount(<LiveInvoicesPage />);
  fireEvent.click(await screen.findByText('Xem chi tiết'));
  await screen.findByText(/Chỉ số nước hợp lệ đã xác nhận/);
  expect(screen.getByText('Phát hành hóa đơn')).toBeDisabled();
});
it('opens invoice detail immediately in a dismissible panel with contextual draft actions', async () => {
  mocks.api.get.mockResolvedValue({
    ...invoice,
    missingInputs: ['confirmed_reading_Water'],
  });
  mount(<LiveInvoicesPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Xem chi tiết' }));
  const drawer = await screen.findByLabelText('Chi tiết hóa đơn');
  expect(await within(drawer).findByText('Điện tổng hợp')).toBeInTheDocument();
  expect(within(drawer).getByRole('button', { name: 'Phát hành hóa đơn' })).toBeDisabled();
  expect(within(drawer).getByRole('link', { name: 'Kiểm tra chỉ số' })).toHaveAttribute(
    'href',
    '/meters',
  );
  fireEvent.click(within(drawer).getByRole('button', { name: 'Đóng chi tiết hóa đơn' }));
  await waitFor(() => expect(screen.queryByLabelText('Chi tiết hóa đơn')).not.toBeInTheDocument());
  expect(screen.getByRole('table', { name: 'Danh sách hóa đơn' })).toBeInTheDocument();
});
it('keeps the amount, incomplete state and detail action in the mobile invoice row', async () => {
  vi.mocked(window.matchMedia).mockImplementation((query) => ({
    matches: query.includes('max-width:599px'),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  const incomplete = { ...invoice, missingInputs: ['WaterReading'], total: '9007199254740993' };
  mocks.api.list.mockResolvedValue({ items: [incomplete], page: 1, pageSize: 20, totalCount: 1 });
  mocks.api.get.mockResolvedValue(incomplete);
  mount(<LiveInvoicesPage />);
  const table = await screen.findByRole('table', { name: 'Danh sách hóa đơn' });
  expect(within(table).getAllByRole('columnheader')).toHaveLength(2);
  const identity = within(table).getByRole('rowheader');
  expect(within(identity).getByText('Bản nháp')).toBeVisible();
  expect(within(identity).getByText('Thiếu dữ liệu')).toBeVisible();
  expect(within(identity).getByText('9.007.199.254.740.993 ₫')).toBeVisible();
  expect(within(identity).getByText('Tạm tính')).toBeVisible();
  fireEvent.click(within(table).getByRole('button', { name: 'Xem chi tiết' }));
  expect(await screen.findByRole('button', { name: 'Phát hành hóa đơn' })).toBeDisabled();
  expect(mocks.api.finalize).not.toHaveBeenCalled();
});
it('shows the signed per-person fee and actual person-days without claiming prior settlement', async () => {
  mocks.api.get.mockResolvedValue({
    ...invoice,
    lines: [
      {
        ...invoice.lines[0],
        category: 'ServiceFee',
        chargeCode: 'CLEANING',
        name: 'Vệ sinh theo người',
        rate: '30000',
        quantity: '2',
        amount: '45000',
        meterReadingId: null,
        previousReading: null,
        confirmedReading: null,
        utilityCalculationSnapshot: JSON.stringify({
          kind: 'FixedChargeCoverage/v1',
          source: {
            ResidentCount: 2,
            PersonDays: 45,
            PeriodDays: 30,
            PartialMonth: 1,
            AlreadyPricedAmount: 0,
          },
        }),
      },
    ],
  });
  mount(<LiveInvoicesPage />);
  fireEvent.click(await screen.findByText('Xem chi tiết'));
  await screen.findByText('Vệ sinh theo người');
  expect(screen.getByText('30.000 đ/người/tháng')).toBeInTheDocument();
  expect(screen.getByText('45 người-ngày')).toBeInTheDocument();
  expect(screen.queryByText(/Đã ghi nhận trong quyết toán/)).not.toBeInTheDocument();
});
it('shows an empty list and a retryable failure without inventing financial values', async () => {
  mocks.api.list.mockRejectedValue({ status: 403 });
  mount(<LiveInvoicesPage />);
  await screen.findByText('Tài khoản không có quyền thực hiện thao tác này.');
  mocks.api.list.mockResolvedValue({ items: [], page: 1, pageSize: 20, totalCount: 0 });
  fireEvent.click(screen.getByText('Thử lại'));
  await screen.findByText('Chưa có hóa đơn.');
});
it('guides a first-time Owner from an empty invoice list to verified inputs and the draft action', async () => {
  mocks.api.list.mockResolvedValue({ items: [], page: 1, pageSize: 20, totalCount: 0 });
  mount(<LiveInvoicesPage />);
  await screen.findByText('Chưa có hóa đơn.');
  expect(screen.getByRole('link', { name: 'Kiểm tra chỉ số' })).toHaveAttribute('href', '/meters');
  expect(screen.getByRole('link', { name: 'Kiểm tra biểu giá' })).toHaveAttribute(
    'href',
    '/pricing',
  );
  fireEvent.click(screen.getAllByRole('button', { name: 'Lập hóa đơn nháp' })[1]);
  expect(screen.getByRole('dialog', { name: 'Lập hóa đơn nháp' })).toBeInTheDocument();
  expect(mocks.api.draft).not.toHaveBeenCalled();
});
it('links first-time billing setup to Location Settings without a second rule editor', async () => {
  mocks.api.request.mockResolvedValue([{ id: 'location', label: 'Synthetic' }]);
  mount(<BillingConfigurationPage />);
  fireEvent.mouseDown(await screen.findByLabelText('Cơ sở cấu hình'));
  fireEvent.click(await screen.findByRole('option', { name: 'Synthetic' }));
  expect(await screen.findByRole('link', { name: 'Thiết lập lịch' })).toHaveAttribute(
    'href',
    '/locations/location/settings',
  );
  expect(screen.queryByRole('button', { name: 'Lưu quy tắc hóa đơn' })).not.toBeInTheDocument();
  expect(mocks.api.saveSchedule).not.toHaveBeenCalled();
});
it('links an existing schedule to the same location configuration', async () => {
  mocks.api.schedule.mockResolvedValue({
    version: 8,
    rentSource: 1,
    rateDate: 0,
    partialMonth: 0,
    rounding: 0,
    draftDay: 5,
    draftMonthOffset: 0,
    finalDay: 10,
    finalMonthOffset: 1,
    dueDay: 15,
    dueMonthOffset: 2,
  });
  mocks.api.request.mockResolvedValue([{ id: 'location', label: 'Synthetic' }]);
  mount(<BillingConfigurationPage />);
  fireEvent.mouseDown(await screen.findByLabelText('Cơ sở cấu hình'));
  fireEvent.click(await screen.findByRole('option', { name: 'Synthetic' }));
  expect(
    await screen.findByRole('link', { name: 'Cấu hình lịch điện nước & hóa đơn' }),
  ).toHaveAttribute('href', '/locations/location/settings');
  expect(screen.queryByText('Lịch & quy tắc hóa đơn')).not.toBeInTheDocument();
});
