// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TenantMeterReadingPage } from '../../../../packages/client-core/src/tenantReadings';
import { loadTenantReadings } from '../features/workspace/tenantFinancialLoads';
const state = vi.hoisted(() => ({
  query: vi.fn(),
  reload: vi.fn(),
  go: vi.fn(),
  request: vi.fn(),
  role: 'Tenant',
  roomId: undefined as string | undefined,
}));
vi.mock('expo-router', () => ({
  useFocusEffect: () => {},
  useLocalSearchParams: () => ({ roomId: state.roomId }),
}));
vi.mock('../lib/SessionProvider', () => {
  // Match the real provider's stable API identity across local component rerenders.
  const api = { request: state.request };
  return {
    useSession: () => ({ session: { userId: 'tenant-meter-test', roles: [state.role] }, api }),
  };
});
vi.mock('../features/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({ go: state.go }),
}));
vi.mock('../features/workspace/useWorkspaceQuery', () => ({ useWorkspaceQuery: state.query }));
vi.mock('../theme/theme', () => ({
  colors: {
    navy: '#001637',
    primary: '#172b4d',
    blue: '#1052cf',
    white: '#fff',
    soft: '#f1f3ff',
    tint: '#e8edff',
    border: '#e2e8f0',
    ink: '#111b2e',
    muted: '#64748b',
    red: '#ba1a1a',
  },
  staffColors: { blue: '#2563eb' },
}));
vi.mock('react-native-paper', () => ({
  Button: ({ children, onPress }: { children: React.ReactNode; onPress: () => void }) => (
    <button onClick={onPress}>{children}</button>
  ),
  Text: ({
    children,
    accessibilityRole,
  }: {
    children: React.ReactNode;
    accessibilityRole?: string;
  }) => <p role={accessibilityRole === 'alert' ? 'alert' : undefined}>{children}</p>,
  Icon: () => null,
  ActivityIndicator: () => <span>Đang tải ảnh</span>,
  TouchableRipple: ({
    children,
    onPress,
    disabled,
    accessibilityLabel,
  }: {
    children: React.ReactNode;
    onPress: () => void;
    disabled?: boolean;
    accessibilityLabel?: string;
  }) => (
    <button aria-label={accessibilityLabel} disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  Modal: ({ children }: { children: React.ReactNode }) => <div role="dialog">{children}</div>,
  ScrollView: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  StyleSheet: { create: <T,>(styles: T) => styles },
  View: ({
    children,
    accessibilityLabel,
  }: {
    children: React.ReactNode;
    accessibilityLabel?: string;
  }) => <div aria-label={accessibilityLabel}>{children}</div>,
  Image: ({
    accessibilityLabel,
    source,
  }: {
    accessibilityLabel: string;
    source: { uri: string };
  }) => <img alt={accessibilityLabel} src={source.uri} />,
}));
vi.mock('../components/WorkspaceKit', () => ({
  Box: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Heading: ({ title, detail }: { title: string; detail: string }) => (
    <div>
      {title} {detail}
    </div>
  ),
  Action: ({
    children,
    onPress,
    disabled,
  }: {
    children: React.ReactNode;
    onPress: () => void;
    disabled?: boolean;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock('../components/WorkspaceQueryState', () => ({
  QueryState: ({ error, loading }: { error?: string; loading?: boolean }) =>
    error ? <div role="alert">{error}</div> : loading ? <div>Đang tải dữ liệu</div> : null,
  Pagination: () => null,
}));
import { TenantMeterHistoryScreen } from '../features/tenant/room/TenantMeterHistoryScreen';
import { notificationDestination } from '../services/notificationInbox';
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const data: TenantMeterReadingPage = {
  page: 1,
  pageSize: 20,
  totalCount: 1,
  items: [
    {
      id,
      roomId: id,
      roomNumber: 'S101',
      locationName: 'Synthetic location',
      meterCode: 'E-S101',
      utilityType: 'Electricity',
      purpose: 'Periodic',
      readingDate: '2026-11-11',
      billingPeriod: '2026-11-01',
      previousValue: '100',
      confirmedValue: '125.5',
      consumption: '25.5',
      confirmedAt: '2026-11-11T01:00:00Z',
      status: 'Confirmed',
    },
  ],
};
beforeEach(() => {
  vi.clearAllMocks();
  state.role = 'Tenant';
  state.roomId = undefined;
  state.query.mockReturnValue({ data, reload: state.reload, loading: false, error: '' });
});
afterEach(cleanup);
it('uses confirmed-reading source before any Draft invoice and loads private evidence only on demand', async () => {
  state.request.mockResolvedValue(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
  const revoke = vi.spyOn(URL, 'revokeObjectURL');
  render(<TenantMeterHistoryScreen />);
  expect(state.query).toHaveBeenCalledWith('/api/v1/tenant/meter-readings?page=1&pageSize=20', {
    load: loadTenantReadings,
  });
  expect(screen.getByText('Chỉ số điện nước theo tháng')).toBeTruthy();
  expect(screen.queryByText('125,5 kWh')).toBeNull();
  expect(screen.queryByText(/Số liệu đồng hồ/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Xem hóa đơn và thanh toán' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Tháng 11/2026' }));
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(screen.getByText('Chỉ số đầu kỳ')).toBeTruthy();
  expect(screen.getByText('100 kWh')).toBeTruthy();
  expect(screen.getByText('Chỉ số cuối kỳ')).toBeTruthy();
  expect(screen.getByText('125,5 kWh')).toBeTruthy();
  expect(screen.queryByText(/Phòng S101/)).toBeNull();
  expect(screen.queryByText(/^kWh$/)).toBeNull();
  expect(screen.getByText('Tiêu thụ: 25,5 kWh')).toBeTruthy();
  expect(screen.getByText(/Xác nhận lúc:/)).toBeTruthy();
  expect(state.request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Xem ảnh bằng chứng' }));
  const uri = (await screen.findByRole('img', { name: 'Ảnh bằng chứng' })).getAttribute('src');
  expect(uri).toMatch(/^blob:/);
  expect(state.request.mock.calls[0]![0]).toBe(
    '/api/v1/tenant/meter-readings/' + id + '/evidence?variant=preview',
  );
  expect(state.request.mock.calls[0]![2]).toBe('bytes');
  fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(revoke).toHaveBeenCalledWith(uri);
  revoke.mockRestore();
});
it('does not query Tenant records under another role and presents empty state', () => {
  state.role = 'Staff';
  state.roomId = id;
  state.query.mockReturnValue({ data: { ...data, items: [] }, reload: state.reload });
  render(<TenantMeterHistoryScreen />);
  expect(state.query).toHaveBeenCalledWith(null, { load: loadTenantReadings });
  expect(screen.getByText('Chưa có chỉ số đã xác nhận trong thời gian ở của bạn.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Xem ảnh bằng chứng' })).toBeNull();
  expect(state.request).not.toHaveBeenCalled();
});
it('groups periods newest first and distinguishes zero consumption from an absent utility reading', () => {
  const rows: TenantMeterReadingPage['items'] = [
    {
      ...data.items[0]!,
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      billingPeriod: '2026-10-01',
      readingDate: '2026-10-30',
      purpose: 'Initial',
      previousValue: null,
      confirmedValue: '100',
      consumption: null,
      status: 'Corrected',
    },
    {
      ...data.items[0]!,
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      utilityType: 'Water',
      meterCode: 'W-S101',
      billingPeriod: '2026-11-01',
      confirmedValue: '100',
      previousValue: '100',
      consumption: '0',
    },
    { ...data.items[0]!, billingPeriod: '2026-11-01', consumption: '25.5' },
  ];
  state.query.mockReturnValue({
    data: { ...data, items: rows, totalCount: rows.length },
    reload: state.reload,
    loading: false,
    error: '',
  });
  render(<TenantMeterHistoryScreen />);
  expect(screen.getAllByText(/^Tháng \d{2}\/\d{4}$/).map((x) => x.textContent)).toEqual([
    'Tháng 11/2026',
  ]);
  fireEvent.click(screen.getByRole('button', { name: 'Tháng 11/2026' }));
  expect(screen.getByText('Tiêu thụ: 0 m³')).toBeTruthy();
  expect(screen.getByText('Tiêu thụ: 25,5 kWh')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));
  fireEvent.click(screen.getByRole('button', { name: 'Khởi tạo chỉ số công tơ' }));
  expect(screen.getAllByText('Khởi tạo chỉ số công tơ')).toHaveLength(2);
  expect(screen.getByText('Chỉ số khởi tạo: 100 kWh')).toBeTruthy();
  expect(screen.queryByText(/Tiêu thụ:/)).toBeNull();
  expect(screen.queryByText('Chỉ số đầu kỳ')).toBeNull();
  expect(screen.queryByText('Chỉ số cuối kỳ')).toBeNull();
  expect(screen.queryByText(/Đã hiệu chỉnh/)).toBeNull();
  expect(screen.getByText('Chưa có chỉ số')).toBeTruthy();
});
it('shows loading and error feedback without a misleading empty state', () => {
  state.query.mockReturnValueOnce({ data: null, reload: state.reload, loading: true, error: '' });
  const view = render(<TenantMeterHistoryScreen />);
  expect(screen.getByText('Đang tải dữ liệu')).toBeTruthy();
  expect(screen.queryByText('Chưa có chỉ số đã xác nhận trong thời gian ở của bạn.')).toBeNull();
  state.query.mockReturnValue({
    data: null,
    reload: state.reload,
    loading: false,
    error: 'Không tải được chỉ số',
  });
  view.rerender(<TenantMeterHistoryScreen />);
  expect(screen.getByRole('alert').textContent).toContain('Không tải được chỉ số');
  expect(screen.queryByText('Chưa có chỉ số đã xác nhận trong thời gian ở của bạn.')).toBeNull();
});
it('loads all filtered pages when the selected month spans history pages', async () => {
  state.roomId = id;
  const water = {
    ...data.items[0]!,
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    utilityType: 'Water' as const,
    consumption: '8',
  };
  state.query.mockImplementation((path: string) =>
    path.includes('readingMonth=')
      ? { data: null, reload: state.reload, loading: true, error: '' }
      : { data: { ...data, pageSize: 1, totalCount: 2 }, reload: state.reload, loading: false },
  );
  const view = render(<TenantMeterHistoryScreen />);
  fireEvent.click(screen.getByRole('button', { name: 'Tháng 11/2026' }));
  expect(screen.queryByText('Chưa có chỉ số')).toBeNull();
  const path = `/api/v1/tenant/meter-readings?page=1&pageSize=100&readingMonth=2026-11-01&roomId=${id}`;
  const call = state.query.mock.calls.find(([queryPath]) => queryPath === path)!;
  expect(call).toBeTruthy();
  state.request.mockResolvedValueOnce({ ...data, pageSize: 1, totalCount: 2 });
  state.request.mockResolvedValueOnce({
    ...data,
    items: [water],
    page: 2,
    pageSize: 1,
    totalCount: 2,
  });
  const loaded = await call[1].load({ request: state.request }, path, new AbortController().signal);
  expect(loaded.items).toEqual([data.items[0], water]);
  expect(state.request.mock.calls[1]![0]).toBe(path.replace('page=1&', 'page=2&'));
  state.query.mockImplementation((queryPath: string) =>
    queryPath.includes('readingMonth=')
      ? { data: loaded, reload: state.reload, loading: false, error: '' }
      : { data: { ...data, pageSize: 1, totalCount: 2 }, reload: state.reload, loading: false },
  );
  view.rerender(<TenantMeterHistoryScreen />);
  expect(screen.getByText('Tiêu thụ: 25,5 kWh')).toBeTruthy();
  expect(screen.getByText('Tiêu thụ: 8 m³')).toBeTruthy();
});
it('does not reveal a private photo when the Tenant evidence endpoint rejects authorization', async () => {
  state.request.mockRejectedValue({ status: 403, message: 'Không có quyền xem ảnh' });
  render(<TenantMeterHistoryScreen />);
  fireEvent.click(screen.getByRole('button', { name: 'Tháng 11/2026' }));
  fireEvent.click(screen.getByRole('button', { name: 'Xem ảnh bằng chứng' }));
  await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
  expect(screen.queryByRole('img', { name: 'Ảnh bằng chứng' })).toBeNull();
  expect(state.request).toHaveBeenCalledTimes(1);
});
it.each([id, 'invalid-room', '00000000-0000-0000-0000-000000000000'])(
  'only forwards a valid room filter to the Tenant readings query (%s)',
  (roomId) => {
    state.roomId = roomId;
    render(<TenantMeterHistoryScreen />);
    expect(state.query).toHaveBeenCalledWith(
      '/api/v1/tenant/meter-readings?page=1&pageSize=20' + (roomId === id ? '&roomId=' + id : ''),
      { load: loadTenantReadings },
    );
  },
);
it('routes a reauthorized meter-reading notice to Tenant meter history', async () => {
  const api = { request: vi.fn().mockResolvedValue({ objectType: 'MeterReading', objectId: id }) };
  expect(
    await notificationDestination(api as never, 'Tenant', id, new AbortController().signal),
  ).toEqual({ screen: 'tenant-meters', params: { readingId: id } });
});
