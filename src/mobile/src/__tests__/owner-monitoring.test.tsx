// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({
  role: 'Owner',
  go: vi.fn(),
  query: vi.fn(),
  responses: {} as Record<string, unknown>,
  errors: {} as Record<string, string>,
  reload: vi.fn(),
}));
vi.mock('../lib/SessionProvider', () => ({
  useSession: () => ({ session: { roles: [state.role], userId: 'user' } }),
}));
vi.mock('../features/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({ go: state.go }),
}));
vi.mock('../features/workspace/useWorkspaceQuery', () => ({
  useWorkspaceQuery: (path: string | null) => {
    state.query(path);
    return {
      data: path ? (state.responses[path] ?? null) : null,
      error: path ? (state.errors[path] ?? '') : '',
      fetching: false,
      loading: false,
      reload: state.reload,
    };
  },
}));
vi.mock('../components/WorkspaceKit', () => ({
  Heading: ({ title }: { title: string }) => <h2>{title}</h2>,
  Box: ({ children }: { children: React.ReactNode }) => <section>{children}</section>,
  Action: ({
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
vi.mock('../components/OwnerMobileKit', () => ({
  OwnerRecordRow: ({
    title,
    status,
    action,
    onPress,
    children,
  }: {
    title: string;
    status: string;
    action: string;
    onPress: () => void;
    children?: React.ReactNode;
  }) => (
    <section>
      <h3>{title}</h3>
      <span>{status}</span>
      {children}
      <button onClick={onPress}>{action}</button>
    </section>
  ),
  OwnerEmpty: ({ title }: { title: string }) => <p>{title}</p>,
}));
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
    onChange: (v: string) => void;
  }) => (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock('../components/WorkspaceQueryState', () => ({
  QueryState: ({ error, reload }: { error: string; reload: () => void }) =>
    error ? (
      <div role="alert">
        {error}
        <button onClick={reload}>Thử lại</button>
      </div>
    ) : null,
  Pagination: ({
    onChange,
    page,
    total,
  }: {
    onChange: (p: number) => void;
    page: number;
    total: number;
  }) => (
    <button disabled={page * 20 >= total} onClick={() => onChange(page + 1)}>
      Sau
    </button>
  ),
}));
vi.mock('react-native-paper', () => ({
  Text: ({
    children,
    accessibilityRole,
  }: {
    children: React.ReactNode;
    accessibilityRole?: string;
  }) => <span role={accessibilityRole}>{children}</span>,
  TextInput: ({
    label,
    value,
    onChangeText,
  }: {
    label: string;
    value: string;
    onChangeText: (v: string) => void;
  }) => <input aria-label={label} value={value} onChange={(e) => onChangeText(e.target.value)} />,
}));
import {
  OwnerRoomsScreen,
  OwnerInvoicesScreen,
  OwnerStaffScreen,
} from '../screens/OwnerMonitoringScreens';
const locations = '/api/v1/capture/locations';
const scope = 'page=1&pageSize=20&locationId=L';
const rooms = '/api/v1/occupancy?' + scope;
const history = '/api/v1/rooms/R/occupancy-history';
const invoices = '/api/v1/payment-invoices?' + scope;
const payment = '/api/v1/invoices/I/payment';
const room = {
  roomId: 'R',
  locationId: 'L',
  roomNumber: '101',
  roomStatus: 'Occupied',
  contractId: 'C',
  occupancyFrom: '2026-11-01',
  occupancyTo: '2027-10-31',
  occupants: [{ residentId: 'A', displayLabel: 'Current occupant', role: 'Representative' }],
};
const paged = (items: unknown[], totalCount = items.length) => ({
  items,
  page: 1,
  pageSize: 20,
  totalCount,
});
afterEach(() => {
  cleanup();
  state.role = 'Owner';
  state.responses = {};
  state.errors = {};
  state.query.mockClear();
  state.go.mockClear();
  state.reload.mockClear();
});
it('scopes occupancy and lazily loads exact room history, with contract links', () => {
  state.responses[locations] = [{ id: 'L', label: 'Cơ sở L' }];
  state.responses[rooms] = paged([room], 21);
  state.responses[history] = {
    roomId: 'R',
    locationId: 'L',
    roomNumber: '101',
    periods: [
      {
        contractId: 'OLD',
        from: '2025-11-01',
        to: '2026-10-31',
        actualEndDate: '2026-09-30',
        contractStatus: 'Terminated',
        occupants: [{ residentId: 'B', displayLabel: 'Prior occupant' }],
      },
    ],
  };
  render(<OwnerRoomsScreen initialLocationId="L" />);
  expect(state.query).toHaveBeenCalledWith(rooms);
  expect(state.query).not.toHaveBeenCalledWith(history);
  fireEvent.click(screen.getByText('Xem người ở'));
  expect(screen.getByText('Current occupant')).toBeTruthy();
  expect(screen.getByText('Prior occupant')).toBeTruthy();
  expect(screen.getByText('01/11/2025 – 30/09/2026')).toBeTruthy();
  fireEvent.click(screen.getByText('Xem hợp đồng trong lịch sử'));
  expect(state.go).toHaveBeenCalledWith('signing', { contractId: 'OLD' });
  fireEvent.change(screen.getByLabelText('Trạng thái phòng'), { target: { value: 'Available' } });
  expect(state.query).toHaveBeenCalledWith(rooms + '&roomStatus=Available');
  expect(screen.queryByText('Prior occupant')).toBeNull();
});
it('does not display stale occupancy history on failed read or wrong location', () => {
  state.responses[rooms] = paged([room]);
  state.responses[history] = {
    roomId: 'R',
    locationId: 'OTHER',
    periods: [{ contractId: 'OLD', occupants: [{ displayLabel: 'wrong person' }] }],
  };
  const { rerender } = render(<OwnerRoomsScreen initialLocationId="L" />);
  fireEvent.click(screen.getByText('Xem người ở'));
  expect(screen.queryByText('wrong person')).toBeNull();
  expect(screen.getByText('Dữ liệu lịch sử không khớp phòng đang xem.')).toBeTruthy();
  state.errors[history] = 'read failed';
  rerender(<OwnerRoomsScreen initialLocationId="L" />);
  fireEvent.click(screen.getByText('Thử lại'));
  expect(state.reload).toHaveBeenCalledOnce();
});
it('uses exact invoice payment source and separately labels room payment history', () => {
  state.responses[invoices] = paged([
    {
      invoiceId: 'I',
      locationId: 'L',
      roomId: 'R',
      locationName: 'L',
      roomNumber: '101',
      billingPeriod: '2026-11-01',
      dueDate: '2026-11-30',
      paymentStatus: 'Unpaid',
      overdueDays: 1,
      payableAmount: '1000',
      paidAmount: '200',
      outstandingAmount: '800',
    },
  ]);
  state.responses['/api/v1/invoices/I'] = {
    id: 'I',
    lines: [{ id: 'line', name: 'Tiền phòng', amount: '1000' }],
  };
  state.responses[payment] = {
    invoiceId: 'I',
    payableAmount: '1000',
    paidAmount: '200',
    outstandingAmount: '800',
    pendingReview: true,
    history: [],
  };
  state.responses['/api/v1/payment-history?' + scope + '&roomId=R'] = paged([]);
  render(<OwnerInvoicesScreen initialLocationId="L" />);
  fireEvent.click(screen.getByText('Xem hóa đơn'));
  expect(state.query).toHaveBeenCalledWith(payment);
  expect(screen.getByText('Thanh toán của hóa đơn này')).toBeTruthy();
  expect(screen.getByText('Đang chờ đối soát giao dịch.')).toBeTruthy();
  expect(screen.getByText('Lịch sử thanh toán của phòng')).toBeTruthy();
  expect(screen.getAllByText('Quá hạn').some((node) => node.tagName === 'SPAN')).toBe(true);
  expect(screen.getAllByText('Đã thanh toán').every((node) => node.tagName === 'OPTION')).toBe(
    true,
  );
});
it('maps real Staff responsibilities to exact operational detail routes', () => {
  state.responses['/api/v1/staff?page=1&pageSize=20'] = paged([
    { userId: 'S', fullName: 'Staff A', isActive: true },
  ]);
  state.responses['/api/v1/staff/S/responsibilities'] = {
    assignments: [],
    tasks: [
      { id: 'T', title: 'Task', taskType: 'GENERAL' },
      { id: 'W', title: 'Repair', taskType: 'WORK_ORDER' },
      { id: 'X', title: 'Unknown', taskType: 'OTHER' },
    ],
    moveOuts: [{ contractId: 'C', roomNumber: '101', locationName: 'L' }],
  };
  render(<OwnerStaffScreen />);
  fireEvent.click(screen.getByText('Xem phân công'));
  fireEvent.click(screen.getByText('Xem công việc'));
  expect(state.go).toHaveBeenCalledWith('task-detail', { taskId: 'T' });
  fireEvent.click(screen.getByText('Xem bảo trì'));
  expect(state.go).toHaveBeenCalledWith('maintenance-detail', { workOrderId: 'W' });
  fireEvent.click(screen.getByText('Xem trả phòng'));
  expect(state.go).toHaveBeenCalledWith('signing', { contractId: 'C', section: 'lifecycle' });
  expect(screen.getAllByText('Xem công việc')).toHaveLength(1);
});
it.each(['Staff', 'Tenant'])('does not request Owner monitoring data for %s', (role) => {
  state.role = role;
  render(
    <>
      <OwnerRoomsScreen />
      <OwnerInvoicesScreen />
      <OwnerStaffScreen />
    </>,
  );
  expect(state.query.mock.calls.every(([path]) => path === null)).toBe(true);
});
