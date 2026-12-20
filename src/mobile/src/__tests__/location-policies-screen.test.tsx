// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({
  role: 'Tenant',
  preview: false,
  selected: 'a',
  loading: false,
  error: '',
  locations: [
    { id: 'a', label: 'Cơ sở A' },
    { id: 'b', label: 'Cơ sở B' },
  ],
  query: vi.fn(),
  reload: vi.fn(),
  reloadLocations: vi.fn(),
  registerHeader: vi.fn<(action: WorkspaceHeaderAction) => () => void>(() => () => undefined),
}));
vi.mock('react-native', () => ({
  View: ({ children, testID }: { children: React.ReactNode; testID?: string }) => (
    <div data-testid={testID}>{children}</div>
  ),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));
vi.mock('react-native-paper', () => ({
  Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  Button: ({
    children,
    onPress,
    disabled,
  }: {
    children: React.ReactNode;
    onPress: () => void;
    disabled?: boolean;
  }) => (
    <button onClick={onPress} disabled={disabled}>
      {children}
    </button>
  ),
}));
vi.mock('../theme/theme', () => ({
  staffColors: { navy: '#123047', blue: '#2563eb', blueSoft: '#e8f0fe' },
  colors: { border: '#e2e8f0', muted: '#64748b' },
}));
vi.mock('../components/WorkspaceKit', () => ({
  Box: ({ children }: { children: React.ReactNode }) => <section>{children}</section>,
  ui: {},
}));
vi.mock('../components/WorkspaceQueryState', () => ({
  QueryState: ({
    loading,
    error,
    reload,
  }: {
    loading: boolean;
    error: string;
    reload: () => void;
  }) => (
    <>
      {loading && <span>Đang tải</span>}
      {error && <button onClick={reload}>{error}</button>}
    </>
  ),
}));
vi.mock('../features/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({
    role: state.role,
    preview: state.preview,
    staffLocationId: state.selected,
    staffLocations: state.locations,
    staffLocationsLoading: state.loading,
    staffLocationsError: state.error,
    reloadStaffLocations: state.reloadLocations,
  }),
}));
vi.mock('../features/workspace/useWorkspaceQuery', () => ({
  useWorkspaceQuery: (path: string | null) => ({
    data: null,
    loading: false,
    error: '',
    reload: state.reload,
    ...state.query(path),
  }),
}));
import { LocationPoliciesScreen } from '../screens/LocationPoliciesScreen';
import { canOpenScreen } from '../features/workspace/navigation';
import {
  WorkspaceHeaderContext,
  type WorkspaceHeaderAction,
} from '../components/WorkspaceHeaderContext';
const policy = {
  id: 'policy',
  title: 'Nội quy sinh hoạt',
  content: 'Giữ vệ sinh chung.\nTôn trọng người ở khác.',
  effectiveFrom: '2026-12-01',
  recordedAt: '2026-12-17T09:30:00Z',
  version: 2,
};
beforeEach(() => {
  state.role = 'Tenant';
  state.preview = false;
  state.selected = 'a';
  state.error = '';
  state.loading = false;
  state.locations = [
    { id: 'a', label: 'Cơ sở A' },
    { id: 'b', label: 'Cơ sở B' },
  ];
  state.query.mockReset();
  state.reload.mockClear();
  state.reloadLocations.mockClear();
  state.registerHeader.mockClear();
});
afterEach(cleanup);
it('allows only Tenant and Staff to open the route', () => {
  expect(canOpenScreen('Tenant', 'location-policies')).toBe(true);
  expect(canOpenScreen('Staff', 'location-policies')).toBe(true);
  expect(canOpenScreen('Owner', 'location-policies')).toBe(false);
});
it('renders the Tenant server-scoped policy, complete content and date', () => {
  state.query.mockImplementation((path) =>
    path === '/api/v1/tenant/location-policies'
      ? { data: [{ locationId: 'a', locationName: 'Cơ sở A', roomNumbers: ['101'], policy }] }
      : {},
  );
  render(
    <WorkspaceHeaderContext.Provider value={state.registerHeader}>
      <LocationPoliciesScreen />
    </WorkspaceHeaderContext.Provider>,
  );
  expect(screen.getByText('Cơ sở A')).toBeTruthy();
  expect(screen.getByText('Phòng: 101')).toBeTruthy();
  expect(screen.getByText('Nội quy sinh hoạt')).toBeTruthy();
  expect(screen.getByText(/^Cập nhật:/)).toBeTruthy();
  expect(screen.queryByText(/Áp dụng từ ngày/)).toBeNull();
  expect(screen.getByText(/Giữ vệ sinh chung.*Tôn trọng người ở khác/)).toBeTruthy();
  expect(screen.queryByText('Tải lại nội quy')).toBeNull();
  expect(screen.queryByText(/Tra cứu nội quy do chủ cơ sở cung cấp/)).toBeNull();
  const header = state.registerHeader.mock.lastCall?.[0];
  expect(header?.title).toBe('Nội quy & chính sách');
  header?.onRefresh();
  expect(state.reload).toHaveBeenCalledOnce();
});
it('focuses the notified Tenant location and fails closed if it is no longer available', () => {
  state.query.mockImplementation((path) =>
    path
      ? {
          data: [
            { locationId: 'a', locationName: 'Cơ sở A', roomNumbers: ['101'], policy },
            {
              locationId: 'b',
              locationName: 'Cơ sở B',
              roomNumbers: ['201'],
              policy: { ...policy, title: 'Nội quy B' },
            },
          ],
        }
      : {},
  );
  const { rerender } = render(<LocationPoliciesScreen initialLocationId="b" />);
  expect(screen.getByText('Nội quy B')).toBeTruthy();
  expect(screen.queryByText('Cơ sở A')).toBeNull();
  rerender(<LocationPoliciesScreen initialLocationId="outside" />);
  expect(
    screen.getByText('Cơ sở không còn khả dụng hoặc bạn không còn quyền truy cập.'),
  ).toBeTruthy();
  expect(screen.queryByText('Nội quy B')).toBeNull();
});
it.each(['Tenant', 'Staff'])(
  'renders separate policy section cards and clause rows for %s',
  (role) => {
    state.role = role;
    const grouped = {
      ...policy,
      content:
        'An toàn điện, nước và phòng cháy chữa cháy\r\n1. Sử dụng điện đúng hướng dẫn.\r\n2. Không cản trở lối thoát nạn.\r\n\r\nBàn giao và trả phòng\r\n1. Thông báo trước khi trả phòng.\r\n• Phối hợp kiểm tra tài sản.',
    };
    state.query.mockImplementation((path) =>
      path === '/api/v1/tenant/location-policies'
        ? {
            data: [
              { locationId: 'a', locationName: 'Cơ sở A', roomNumbers: ['101'], policy: grouped },
            ],
          }
        : path
          ? { data: grouped }
          : {},
    );
    render(<LocationPoliciesScreen />);
    const sections = screen.getAllByTestId('policy-section');
    expect(sections).toHaveLength(2);
    expect(
      within(sections[0]).getByText('An toàn điện, nước và phòng cháy chữa cháy'),
    ).toBeTruthy();
    expect(within(sections[1]).getByText('Bàn giao và trả phòng')).toBeTruthy();
    expect(within(sections[0]).getAllByTestId('policy-clause')).toHaveLength(2);
    expect(within(sections[1]).getAllByTestId('policy-clause')).toHaveLength(2);
    expect(within(sections[1]).getByText('1.')).toBeTruthy();
    expect(within(sections[1]).getByText('•')).toBeTruthy();
    expect(screen.queryByText(/Tra cứu nội quy do chủ cơ sở cung cấp/)).toBeNull();
    expect(screen.queryByText('Tải lại nội quy')).toBeNull();
  },
);
it('keeps error retry available without a permanent introduction or reload card', () => {
  state.query.mockImplementation((path) => (path ? { error: 'Không tải được nội quy' } : {}));
  render(<LocationPoliciesScreen />);
  fireEvent.click(screen.getByText('Không tải được nội quy'));
  expect(state.reload).toHaveBeenCalledOnce();
  expect(screen.queryByText('Tải lại nội quy')).toBeNull();
});
it('distinguishes no tenancy from a Location without a published policy', () => {
  state.query.mockImplementation((path) => (path ? { data: [] } : {}));
  const { rerender } = render(<LocationPoliciesScreen />);
  expect(screen.getByText('Bạn chưa có cơ sở thuê phù hợp để xem nội quy.')).toBeTruthy();
  state.query.mockImplementation((path) =>
    path
      ? { data: [{ locationId: 'a', locationName: 'Cơ sở A', roomNumbers: ['101'], policy: null }] }
      : {},
  );
  rerender(<LocationPoliciesScreen />);
  expect(screen.getByText('Cơ sở chưa có nội quy đang hiệu lực.')).toBeTruthy();
});
it('requests only the selected Staff Location and clears the previous content on switch', () => {
  state.role = 'Staff';
  state.query.mockImplementation((path) =>
    path === '/api/v1/staff/locations/a/current-operating-policy'
      ? { data: policy }
      : path === '/api/v1/staff/locations/b/current-operating-policy'
        ? { loading: true }
        : {},
  );
  const { rerender } = render(<LocationPoliciesScreen />);
  expect(screen.getByText('Cơ sở A')).toBeTruthy();
  expect(screen.getByText('Nội quy sinh hoạt')).toBeTruthy();
  state.selected = 'b';
  rerender(<LocationPoliciesScreen />);
  expect(screen.queryByText('Nội quy sinh hoạt')).toBeNull();
  expect(screen.getByText('Đang tải')).toBeTruthy();
  expect(state.query).toHaveBeenCalledWith('/api/v1/staff/locations/b/current-operating-policy');
  state.selected = 'outside';
  state.query.mockClear();
  rerender(<LocationPoliciesScreen />);
  expect(screen.getByText('Chưa có cơ sở được phân công.')).toBeTruthy();
  expect(state.query.mock.calls.every(([path]) => path === null)).toBe(true);
});
it('does not request policies in preview or when Staff assignments fail to load', () => {
  state.preview = true;
  const { rerender } = render(<LocationPoliciesScreen />);
  expect(screen.getByText('Đăng nhập để xem nội quy thực tế của cơ sở.')).toBeTruthy();
  expect(state.query.mock.calls.every(([path]) => path === null)).toBe(true);
  state.preview = false;
  state.role = 'Staff';
  state.error = 'Lỗi tải cơ sở';
  state.query.mockClear();
  rerender(<LocationPoliciesScreen />);
  expect(state.query.mock.calls.every(([path]) => path === null)).toBe(true);
  fireEvent.click(screen.getByText('Lỗi tải cơ sở'));
  expect(state.reloadLocations).toHaveBeenCalledOnce();
});
