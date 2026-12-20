// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Incident, WorkOrder } from '../services/incidents';
import {
  IncidentDetailScreen,
  IncidentListScreen,
  MaintenanceListScreen,
} from '../features/incidents/IncidentScreens';

const s = vi.hoisted(() => ({
  params: {} as Record<string, string>,
  go: vi.fn(),
  query: vi.fn(),
  reload: vi.fn(),
  guard: vi.fn((action: () => void) => action()),
}));
const incidentId = '11111111-1111-4111-8111-111111111111';
const firstId = '22222222-2222-4222-8222-222222222222';
const secondId = '33333333-3333-4333-8333-333333333333';
const locationId = '44444444-4444-4444-8444-444444444444';
const actor = '55555555-5555-4555-8555-555555555555';
let report: Incident;
let orders: WorkOrder[];
let total: number;
let exact: Map<string, WorkOrder>;
const page = <T,>(items: T[], totalCount = items.length) => ({
  items,
  totalCount,
  page: 1,
  pageSize: 20,
});

vi.mock('../features/incidents/IncidentReportFab', () => ({
  IncidentReportFab: ({ onPress }: { onPress: () => void }) => (
    <button aria-label="Báo cáo sự cố mới" onClick={onPress}>
      Báo cáo sự cố mới
    </button>
  ),
}));
vi.mock('expo-router', () => ({ useLocalSearchParams: () => s.params }));
vi.mock('../lib/SessionProvider', () => ({
  useSession: () => ({ session: { userId: actor, roles: ['Staff'] } }),
}));
vi.mock('../features/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({
    role: 'Staff',
    preview: false,
    staffLocationId: locationId,
    go: s.go,
    requestNavigation: s.guard,
  }),
}));
vi.mock('react-native', () => ({
  View: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
  ScrollView: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
  StyleSheet: { create: (v: unknown) => v, hairlineWidth: 1 },
}));
vi.mock('react-native-paper', () => ({
  Text: ({ children }: React.PropsWithChildren) => <span>{children}</span>,
  Icon: () => null,
  IconButton: ({
    accessibilityLabel,
    onPress,
  }: {
    accessibilityLabel: string;
    onPress: () => void;
  }) => <button aria-label={accessibilityLabel} onClick={onPress} />,
  TouchableRipple: ({
    children,
    accessibilityLabel,
    accessibilityRole,
    accessibilityState,
    onPress,
  }: React.PropsWithChildren<{
    accessibilityLabel: string;
    accessibilityRole: string;
    accessibilityState?: { expanded?: boolean };
    onPress: () => void;
  }>) => (
    <button
      role={accessibilityRole}
      aria-label={accessibilityLabel}
      aria-expanded={accessibilityState?.expanded}
      onClick={onPress}
    >
      {children}
    </button>
  ),
}));
vi.mock('../theme/theme', () => ({ colors: {} }));
vi.mock('../theme/staffLayout', () => ({ staffUi: { surface: {}, body: {}, secondary: {} } }));
vi.mock('../components/WorkspaceKit', () => ({
  Action: ({
    children,
    onPress,
    disabled,
  }: React.PropsWithChildren<{ onPress: () => void; disabled?: boolean }>) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
  Box: ({ children }: React.PropsWithChildren) => <section>{children}</section>,
  Heading: ({ title, detail }: { title: string; detail?: string }) => (
    <>
      <h2>{title}</h2>
      {detail && <p>{detail}</p>}
    </>
  ),
  Pill: ({ children }: React.PropsWithChildren) => <span>{children}</span>,
  ui: {},
}));
vi.mock('../components/WorkspaceQueryState', () => ({
  QueryState: () => null,
  Pagination: () => <div data-testid="pager" />,
}));
vi.mock('../components/OwnerMobileKit', () => ({ OwnerDataState: () => null }));
vi.mock('../components/OwnerWebNotice', () => ({ OwnerWebNotice: () => null }));
vi.mock('../features/owner/OwnerStaffName', () => ({ OwnerStaffName: () => null }));
vi.mock('../components/WorkflowControls', () => ({
  ChoiceField: ({
    label,
    value,
    options,
    onChange,
  }: {
    label: string;
    value: string;
    options: { id: string; label: string }[];
    onChange: (id: string) => void;
  }) => (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.currentTarget.value)}
    >
      <option value="">Chọn</option>
      {options.map((option) => (
        <option key={option.id} value={option.id}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock('../features/incidents/IncidentUi', () => ({
  IncidentPlace: () => <span>Vị trí sự cố</span>,
  EvidenceImage: () => null,
  EvidenceGrid: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  IncidentInfo: ({ label, value }: { label: string; value: unknown }) =>
    value == null ? null : (
      <span>
        {label}: {String(value)}
      </span>
    ),
  IncidentTimeline: ({ items }: { items: { note: string }[] }) => (
    <div>
      {items.map((item) => (
        <span key={item.note}>{item.note}</span>
      ))}
    </div>
  ),
  incidentDate: (date: string) => date,
  incidentMoney: (cost: number) => String(cost),
}));
vi.mock('../features/incidents/IncidentActions', () => ({
  IncidentActionPanel: ({ work }: { work?: WorkOrder }) => (
    <div data-testid="action-panel">{work ? work.id : 'emergency'}</div>
  ),
  incidentActions: (incident: Incident) =>
    incident.severity === 'Emergency' ? ['acknowledge'] : [],
  ProactiveMaintenanceForm: () => null,
  OwnerFastRepairPolicy: () => null,
  emergencyCostLabel: () => 'Khẩn cấp',
}));
vi.mock('../features/incidents/useIncidentData', () => ({
  useIncidentQuery: (path: string | null) => {
    if (path) s.query(path);
    let data: unknown = null;
    if (path === `/api/v1/incidents/${incidentId}`) data = report;
    else if (path?.startsWith('/api/v1/incidents?')) data = page([report]);
    else if (path?.startsWith('/api/v1/work-orders?')) data = page(orders, total);
    else if (path?.includes('/history?')) data = page([{ note: 'Mốc xử lý trước' }]);
    else if (path?.endsWith('/evidence') || path?.endsWith('/emergency-actions')) data = [];
    else if (path?.startsWith('/api/v1/work-orders/'))
      data = exact.get(path.split('/').pop()!) ?? null;
    return { data, loading: false, fetching: false, error: '', reload: s.reload };
  },
  useIncidentMutation: () => ({ busy: false, error: '' }),
}));

function order(id: string, expectedOutcome: string, changes: Partial<WorkOrder> = {}): WorkOrder {
  return {
    id,
    incidentId,
    locationId,
    roomId: null,
    assetId: null,
    assignedStaffId: actor,
    expectedOutcome,
    targetCompletionAt: '2027-01-01T00:00:00Z',
    isOverdue: false,
    status: 'Assigned',
    inspectionResult: null,
    proposedSolution: null,
    estimatedMinutes: null,
    estimatedCost: null,
    vendor: null,
    proposalVersion: 0,
    planApproved: false,
    canStart: false,
    approvedById: null,
    approvedAt: null,
    result: null,
    actualCost: null,
    verifiedById: null,
    verifiedAt: null,
    version: 1,
    ...changes,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  s.params = { incidentId };
  report = {
    id: incidentId,
    code: 'INC-TEST',
    locationId,
    roomId: null,
    commonArea: 'Hành lang',
    assetId: null,
    description: 'Đường ống bị rò',
    severity: 'Normal',
    status: 'InProgress',
    type: null,
    category: null,
    acknowledgedAt: null,
    resolutionNote: null,
    version: 1,
    createdAt: '2026-12-17T00:00:00Z',
    staffAvailable: true,
    escalationEnabled: false,
  };
  orders = [order(firstId, 'Sửa ống nước')];
  exact = new Map(orders.map((item) => [item.id, item]));
  total = orders.length;
});
afterEach(cleanup);

// Bố cục mới của Staff: báo cáo gốc và lệnh sửa chữa là các mục thu gọn trên cùng một trang.
const section = (name: string) => screen.getByRole('button', { name });

it('shows the report and its linked work as collapsible sections on one page', () => {
  render(<IncidentDetailScreen />);
  expect(screen.queryByRole('tab', { name: 'Lệnh sửa chữa' })).toBeNull();
  expect(s.query).not.toHaveBeenCalledWith(`/api/v1/work-orders/${firstId}`);
  expect(screen.queryByTestId('action-panel')).toBeNull();
  expect(screen.getAllByText('Đường ống bị rò').length).toBeGreaterThan(0);
  expect(screen.queryByText('Mốc xử lý trước')).toBeNull();
  expect(section('Báo cáo gốc').getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(section('Lệnh sửa chữa liên quan'));
  expect(screen.queryByRole('button', { name: 'Xem chi tiết lệnh sửa chữa' })).toBeNull();
  fireEvent.click(section('Lệnh sửa chữa liên quan'));
  fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết lệnh sửa chữa' }));
  expect(s.go).toHaveBeenCalledWith('maintenance-detail', {
    workOrderId: firstId,
    returnTo: 'incident-detail',
    incidentId,
  });
  expect(screen.queryByTestId('pager')).toBeNull();
});

it('lists multiple linked work orders without inline actions', () => {
  orders.push(order(secondId, 'Sửa vòi nước'));
  exact.set(secondId, orders[1]);
  total = orders.length;
  render(<IncidentDetailScreen />);
  expect(screen.queryByTestId('action-panel')).toBeNull();
  expect(s.query).not.toHaveBeenCalledWith(`/api/v1/work-orders/${firstId}`);
  expect(screen.getByText('Sửa ống nước')).toBeTruthy();
  expect(screen.getByText('Sửa vòi nước')).toBeTruthy();
  fireEvent.click(screen.getAllByRole('button', { name: 'Xem chi tiết lệnh sửa chữa' })[1]);
  expect(s.go).toHaveBeenCalledWith('maintenance-detail', {
    workOrderId: secondId,
    returnTo: 'incident-detail',
    incidentId,
  });
});

it('does not auto-select from an incomplete work list', () => {
  total = 21;
  render(<IncidentDetailScreen />);
  expect(screen.queryByTestId('action-panel')).toBeNull();
  expect(screen.getByTestId('pager')).toBeTruthy();
});

it.each([{ locationId: 'other-location' }, { incidentId: 'other-incident' }])(
  'does not list orders outside the incident or location (%j)',
  (changes) => {
    orders[0] = { ...orders[0], ...changes };
    render(<IncidentDetailScreen />);
    expect(screen.queryByTestId('action-panel')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Xem chi tiết lệnh sửa chữa' })).toBeNull();
  },
);

it('keeps the emergency response panel at the top and opens repair on its own screen', () => {
  report.severity = 'Emergency';
  render(<IncidentDetailScreen />);
  expect(screen.getByTestId('action-panel').textContent).toBe('emergency');
  expect(s.query).not.toHaveBeenCalledWith(`/api/v1/work-orders/${firstId}`);
  fireEvent.click(section('Báo cáo gốc'));
  expect(screen.getByTestId('action-panel').textContent).toBe('emergency');
  expect(screen.getByRole('button', { name: 'Xem chi tiết lệnh sửa chữa' })).toBeTruthy();
});

it('opens with the report section collapsed when the route requests the repair list', () => {
  s.params = { incidentId, tab: 'work' };
  render(<IncidentDetailScreen />);
  expect(section('Báo cáo gốc').getAttribute('aria-expanded')).toBe('false');
  expect(screen.getByRole('button', { name: 'Xem chi tiết lệnh sửa chữa' })).toBeTruthy();
});

it('switches reports and repair queue in the same Staff workspace, preserving the legacy route', () => {
  s.params = {};
  const view = render(<IncidentListScreen />);
  expect(screen.getByRole('button', { name: 'Báo cáo sự cố mới' })).toBeTruthy();
  expect(screen.getByText('Khu vực chung')).toBeTruthy();
  expect(screen.queryByTestId('pager')).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: 'Công việc sửa chữa' }));
  expect(screen.getByText('Sửa ống nước')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết lệnh sửa chữa' }));
  expect(s.go).toHaveBeenCalledWith('maintenance-detail', {
    workOrderId: firstId,
    returnTo: 'staff-incidents',
  });
  view.unmount();
  render(<MaintenanceListScreen />);
  expect(screen.getByText('Sửa ống nước')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Báo cáo sự cố mới' })).toBeTruthy();
});
