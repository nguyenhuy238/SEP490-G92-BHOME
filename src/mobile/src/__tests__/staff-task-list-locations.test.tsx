// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OperationalTask, TaskPage } from '../services/operationalTasks';
import type { WorkOrder } from '../services/incidents';

const state = vi.hoisted(() => ({
  request: vi.fn(),
  go: vi.fn(),
  resetScroll: vi.fn(),
  routeTab: '' as string,
  cache: new Map<string, unknown>(),
}));

vi.mock('react-native', () => ({
  View: ({
    children,
    accessibilityRole,
    accessibilityLabel,
  }: {
    children?: React.ReactNode;
    accessibilityRole?: string;
    accessibilityLabel?: string;
  }) => (
    <div role={accessibilityRole} aria-label={accessibilityLabel}>
      {children}
    </div>
  ),
  ScrollView: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('expo-router', () => ({ useLocalSearchParams: () => ({ tab: state.routeTab }) }));

vi.mock('react-native-paper', () => {
  const Button = ({
    children,
    onPress,
    disabled,
    accessibilityLabel,
    accessibilityRole,
    accessibilityState,
  }: {
    children?: React.ReactNode;
    onPress?: () => void;
    disabled?: boolean;
    accessibilityLabel?: string;
    accessibilityRole?: string;
    accessibilityState?: { selected?: boolean };
  }) => (
    <button
      type="button"
      disabled={disabled}
      aria-label={accessibilityLabel}
      role={accessibilityRole ?? 'button'}
      aria-selected={accessibilityState?.selected}
      onClick={onPress}
    >
      {children}
    </button>
  );
  return {
    Button,
    Menu: Object.assign(
      ({
        anchor,
        visible,
        children,
      }: {
        anchor: React.ReactNode;
        visible: boolean;
        children: React.ReactNode;
      }) => (
        <>
          {anchor}
          {visible && children}
        </>
      ),
      {
        Item: ({ title, onPress }: { title: string; onPress: () => void }) => (
          <Button onPress={onPress}>{title}</Button>
        ),
      },
    ),
    SegmentedButtons: ({
      buttons,
      onValueChange,
    }: {
      buttons: { value: string; label: string }[];
      onValueChange: (value: string) => void;
    }) => (
      <div>
        {buttons.map((button) => (
          <Button key={button.value} onPress={() => onValueChange(button.value)}>
            {button.label}
          </Button>
        ))}
      </div>
    ),
    TextInput: Object.assign(
      ({
        value,
        onChangeText,
        accessibilityLabel,
      }: {
        value: string;
        onChangeText: (value: string) => void;
        accessibilityLabel: string;
      }) => (
        <input
          aria-label={accessibilityLabel}
          value={value}
          onChange={(event) => onChangeText(event.target.value)}
        />
      ),
      { Icon: () => null },
    ),
    IconButton: ({
      icon,
      ...props
    }: {
      icon: string;
      onPress?: () => void;
      disabled?: boolean;
      accessibilityLabel?: string;
    }) => <Button {...props}>{icon}</Button>,
    TouchableRipple: Button,
    Text: ({
      children,
      accessibilityRole,
    }: {
      children?: React.ReactNode;
      accessibilityRole?: string;
    }) => <span role={accessibilityRole}>{children}</span>,
    Icon: () => null,
    ActivityIndicator: () => <span>Đang tải</span>,
  };
});
vi.mock('../theme/theme', () => ({
  colors: {
    white: '#fff',
    ink: '#222',
    primary: '#123',
    muted: '#666',
    blue: '#26f',
    green: '#080',
    tint: '#eef',
    soft: '#eee',
    border: '#ccc',
    red: '#b00',
    amber: '#a70',
    redSoft: '#fee',
    amberSoft: '#ffc',
  },
}));
vi.mock('../lib/SessionProvider', () => ({
  useSession: () => ({ session: { userId: 'staff', roles: ['Staff'] } }),
}));
vi.mock('../features/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({ go: state.go, staffLocationId: loc1, resetScroll: state.resetScroll }),
}));
vi.mock('../components/WorkspaceHeaderContext', () => ({
  useWorkspaceHeaderRefresh: () => false,
}));
vi.mock('../features/workspace/useWorkspaceQuery', () => ({
  useWorkspaceQuery: (
    path: string | null,
    options?: {
      load?: (
        api: { request: typeof state.request },
        path: string,
        signal: AbortSignal,
      ) => Promise<unknown>;
    },
  ) => {
    const load = options?.load;
    const [result, setResult] = React.useState<{
      path: string;
      data: unknown;
      error: string;
    } | null>(null);
    const [revision, setRevision] = React.useState(0);
    React.useEffect(() => {
      if (!path) return;
      let active = true;
      if (state.cache.has(path)) return;
      void Promise.resolve()
        .then(() =>
          load
            ? load({ request: state.request }, path, new AbortController().signal)
            : state.request(path),
        )
        .then(
          (data) => {
            if (active) {
              state.cache.set(path, data);
              setResult({ path, data, error: '' });
            }
          },
          (error: unknown) => {
            if (active) setResult({ path, data: null, error: String(error) });
          },
        );
      return () => {
        active = false;
      };
    }, [path, revision, load]);
    const current =
      result?.path === path
        ? result
        : path && state.cache.has(path)
          ? { path, data: state.cache.get(path), error: '' }
          : null;
    return {
      data: current?.data ?? null,
      error: current?.error ?? '',
      fetching: !!path && !current,
      reload: () => setRevision((value) => value + 1),
    };
  },
}));

import { StaffTaskListScreen, TaskCard } from '../screens/StaffTaskListScreen';

const loc1 = '11111111-1111-4111-8111-111111111111';
const loc2 = '22222222-2222-4222-8222-222222222222';
const loc3 = '33333333-3333-4333-8333-333333333333';
function task(
  id: string,
  locationId: string,
  kind: OperationalTask['kind'] = 'AdHoc',
): OperationalTask {
  return {
    id,
    locationId,
    kind,
    title: `Công việc ${id}`,
    requirements: '',
    priority: 'Normal',
    dueAt: null,
    evidenceRequired: false,
    status: 'Assigned',
    isOverdue: false,
    currentResponsibleStaffUserId: 'staff',
    responsibilityAvailable: true,
    result: null,
    version: 1,
    verifiedAt: null,
  };
}
function repairTask(
  id: string,
  locationId: string,
  actor: string,
  status: WorkOrder['status'] = 'Assigned',
): WorkOrder {
  return {
    id,
    incidentId: 'incident-' + id,
    locationId,
    assignedStaffId: actor,
    status,
    description: 'Sửa chữa ' + id,
    expectedOutcome: 'Đã sửa',
    targetCompletionAt: '2026-12-20T12:00:00Z',
    roomNumber: '101',
    assetName: 'Vòi nước',
    isOverdue: false,
    source: 'Incident',
  } as WorkOrder;
}
const page = <T,>(items: T[], pageNumber = 1, totalCount = items.length): TaskPage<T> => ({
  items,
  page: pageNumber,
  pageSize: 20,
  totalCount,
});

beforeEach(() => {
  state.request.mockReset();
  state.go.mockReset();
  state.resetScroll.mockReset();
  state.routeTab = '';
  state.cache.clear();
});
afterEach(() => cleanup());

it('disables a future handover and displays its available date', () => {
  const open = vi.fn();
  render(
    <TaskCard
      compactHandover
      task={{ ...task('future', loc1), notYetDue: true, availableOn: '2027-01-08' }}
      onPress={open}
    />,
  );
  expect(screen.getByText('Chưa đến ngày làm nhiệm vụ')).toBeTruthy();
  expect(screen.getByText('Bắt đầu từ 08/01/2027')).toBeTruthy();
  expect(screen.queryByText('Mở nhiệm vụ')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết: Công việc future' }));
  expect(open).not.toHaveBeenCalled();
});

it('labels a reopened handover as reinspection without changing its workflow status', () => {
  render(
    <TaskCard
      compactHandover
      task={{
        ...task('recheck', loc1),
        status: 'InProgress',
        reinspectionRequestedAt: '2026-11-29T00:00:00Z',
      }}
      onPress={vi.fn()}
    />,
  );
  expect(screen.getByText('Kiểm tra lại')).toBeTruthy();
  expect(screen.queryByText('Đang xử lý')).toBeNull();
});

it('loads both sources across server pages, filters scope, and paginates the combined queue', async () => {
  const initial = Array.from({ length: 20 }, (_, i) => task(String(i + 1), loc1));
  const works = Array.from({ length: 20 }, (_, i) => repairTask('work-' + i, loc1, 'staff'));
  state.request.mockImplementation(async (path: string) => {
    if (path === '/api/v1/locations/assigned-to-me') return [{ id: loc1, name: 'Cơ sở Phú Thọ' }];
    if (path.startsWith('/api/v1/work-orders?')) {
      if (path.includes('page=2'))
        return page(
          [
            repairTask('later', loc1, 'staff'),
            repairTask('other', loc1, 'other-staff'),
            repairTask('outside', loc2, 'staff'),
          ],
          2,
          23,
        );
      return page(works, 1, 23);
    }
    if (path.includes('page=2')) return page([task('next', loc1, 'MoveInInventory')], 2, 21);
    return page(initial, 1, 21);
  });
  render(<StaffTaskListScreen />);
  await screen.findByText('Trang 1 / 3');
  await waitFor(() => expect(screen.getAllByText('Cơ sở: Cơ sở Phú Thọ')).toHaveLength(20));
  expect(screen.queryByRole('tab', { name: 'Vận hành' })).toBeNull();
  expect(screen.queryByRole('tab', { name: 'Sửa chữa & bảo trì' })).toBeNull();
  expect(
    state.request.mock.calls.some(
      ([path]) => path.startsWith('/api/v1/work-orders?') && path.includes('page=2'),
    ),
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Trang công việc sau' }));
  await screen.findByText('Trang 2 / 3');
  fireEvent.click(screen.getByRole('button', { name: 'Trang công việc sau' }));
  await screen.findByText('Trang 3 / 3');
  expect(screen.getAllByText('Cơ sở: Cơ sở Phú Thọ')).toHaveLength(2);
  expect(screen.queryByText('Sửa chữa other')).toBeNull();
  expect(screen.queryByText('Sửa chữa outside')).toBeNull();
  expect(
    state.request.mock.calls.filter(([path]) => path === '/api/v1/locations/assigned-to-me'),
  ).toHaveLength(1);
});

it('never displays a card from another location even if the API response contains it', async () => {
  state.request.mockImplementation(async (path: string) =>
    path === '/api/v1/locations/assigned-to-me'
      ? [{ id: loc1, name: 'Cơ sở Phú Thọ' }]
      : page([task('one', loc1), task('two', loc3, 'MoveInInventory')]),
  );
  render(<StaffTaskListScreen />);
  await waitFor(() => expect(screen.getByText('Cơ sở: Cơ sở Phú Thọ')).toBeTruthy());
  expect(screen.queryByText('Công việc two')).toBeNull();
  expect(screen.getAllByText(/^Cơ sở:/)).toHaveLength(1);
});

it('preserves task cards when the directory fails and supports retrying Location names only', async () => {
  let directoryAttempts = 0;
  state.request.mockImplementation(async (path: string) => {
    if (path === '/api/v1/locations/assigned-to-me') {
      directoryAttempts++;
      if (directoryAttempts === 1) throw new Error('Lỗi tên cơ sở');
      return [{ id: loc1, name: 'Cơ sở Phú Thọ' }];
    }
    return page([task('one', loc1)]);
  });
  render(<StaffTaskListScreen />);
  await waitFor(() => expect(screen.getByText('Cơ sở: Chưa tải được tên cơ sở')).toBeTruthy());
  expect(screen.getByText('Công việc one')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Tải lại tên cơ sở' }));
  await waitFor(() => expect(screen.getByText('Cơ sở: Cơ sở Phú Thọ')).toBeTruthy());
  expect(
    state.request.mock.calls.filter(([path]) => path === '/api/v1/locations/assigned-to-me'),
  ).toHaveLength(2);
  expect(
    state.request.mock.calls.filter(([path]) => path.startsWith('/api/v1/operational-tasks?')),
  ).toHaveLength(1);
});

it('does not request Location names for an empty task page and retains empty-state wording', async () => {
  state.request.mockResolvedValue(page([]));
  render(<StaffTaskListScreen />);
  await waitFor(() => expect(screen.getByText('Chưa có công việc được giao')).toBeTruthy());
  expect(
    state.request.mock.calls.filter(([path]) => path === '/api/v1/locations/assigned-to-me'),
  ).toHaveLength(0);
});

it('always renders a Location row for a standalone ordinary task card', () => {
  render(<TaskCard task={task('one', loc1)} onPress={vi.fn()} />);
  expect(screen.getByText('Cơ sở: Chưa xác định tên cơ sở')).toBeTruthy();
});

it('shows mixed task cards and directly opens their existing details without intermediate screens', async () => {
  state.request.mockImplementation(async (path: string) => {
    if (path === '/api/v1/locations/assigned-to-me') return [{ id: loc1, name: 'Cơ sở Phú Thọ' }];
    if (path.startsWith('/api/v1/work-orders?'))
      return page([
        repairTask('one', loc1, 'staff', 'InProgress'),
        { ...repairTask('proactive', loc1, 'staff'), source: 'Proactive', incidentId: null },
        repairTask('another-staff', loc1, 'other'),
      ]);
    return page([task('one', loc1)]);
  });
  render(<StaffTaskListScreen />);
  await screen.findByText('Công việc one');
  await screen.findByText('Sửa chữa one');
  expect(screen.getByText('Bảo trì chủ động')).toBeTruthy();
  expect(screen.getAllByText('Đang xử lý').length).toBeGreaterThan(0);
  expect(screen.queryByText('Sửa chữa another-staff')).toBeNull();
  expect(screen.queryByRole('tab', { name: 'Vận hành' })).toBeNull();
  expect(screen.queryByRole('tab', { name: 'Sửa chữa & bảo trì' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết: Công việc one' }));
  expect(state.go).toHaveBeenCalledWith('task-detail', { taskId: 'one' });
  fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết: Sửa chữa one' }));
  expect(state.go).toHaveBeenCalledWith('maintenance-detail', {
    workOrderId: 'one',
    returnTo: 'work-orders',
  });
  fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết: Sửa chữa proactive' }));
  expect(state.go).toHaveBeenCalledWith('maintenance-detail', {
    workOrderId: 'proactive',
    returnTo: 'work-orders',
  });
  expect(state.request.mock.calls.some(([path]) => path.startsWith('/api/v1/incidents'))).toBe(
    false,
  );
});

it('maps the shared waiting filter to both approval and verification work states', async () => {
  state.request.mockImplementation(async (path: string) => {
    if (path === '/api/v1/locations/assigned-to-me') return [{ id: loc1, name: 'Cơ sở Phú Thọ' }];
    if (path.startsWith('/api/v1/work-orders?')) {
      if (path.includes('workOrderStatus=PendingApproval'))
        return page([repairTask('approval', loc1, 'staff', 'PendingApproval')]);
      if (path.includes('workOrderStatus=PendingVerification'))
        return page([repairTask('verification', loc1, 'staff', 'PendingVerification')]);
      return page([repairTask('active', loc1, 'staff', 'InProgress')]);
    }
    return page([{ ...task('waiting', loc1), status: 'PendingVerification' }]);
  });
  render(<StaffTaskListScreen />);
  await screen.findByText('Sửa chữa active');
  fireEvent.click(screen.getByRole('tab', { name: 'Chờ chủ trọ kiểm tra' }));
  await screen.findByText('Chờ duyệt phương án');
  await screen.findByText('Chờ nghiệm thu');
  expect(screen.getByText('Công việc waiting')).toBeTruthy();
  expect(screen.queryByText('Sửa chữa active')).toBeNull();
});

it('accepts the old maintenance deep link as the unified list', async () => {
  state.routeTab = 'maintenance';
  state.request.mockImplementation(async (path: string) =>
    path === '/api/v1/locations/assigned-to-me'
      ? [{ id: loc1, name: 'Cơ sở Phú Thọ' }]
      : path.startsWith('/api/v1/work-orders?')
        ? page([repairTask('one', loc1, 'staff')])
        : page([task('one', loc1)]),
  );
  render(<StaffTaskListScreen />);
  await screen.findByText('Sửa chữa one');
  expect(screen.getByText('Công việc one')).toBeTruthy();
  expect(screen.queryByRole('tab', { name: 'Sửa chữa & bảo trì' })).toBeNull();
});

it('keeps available operational cards when repair API fails and offers independent retry', async () => {
  let attempts = 0;
  state.request.mockImplementation(async (path: string) => {
    if (path === '/api/v1/locations/assigned-to-me') return [{ id: loc1, name: 'Cơ sở Phú Thọ' }];
    if (path.startsWith('/api/v1/work-orders?')) {
      if (++attempts === 1) throw new Error('Lỗi sửa chữa');
      return page([repairTask('retry', loc1, 'staff')]);
    }
    return page([task('one', loc1)]);
  });
  render(<StaffTaskListScreen />);
  await screen.findByText('Công việc one');
  const retry = await screen.findByRole('button', { name: 'Thử lại sửa chữa và bảo trì' });
  expect(screen.queryByText('Chưa có công việc được giao')).toBeNull();
  fireEvent.click(retry);
  await screen.findByText('Sửa chữa retry');
  expect(screen.getByText('Công việc one')).toBeTruthy();
});

it('shows only actionable handovers, selects a room, and opens both task categories', async () => {
  const contractId = '44444444-4444-4444-8444-444444444444';
  const taskId = '55555555-5555-4555-8555-555555555555';
  const moveOut = {
    ...task(taskId, loc1),
    title: 'Kiểm tra trả phòng R.101',
    target: {
      roomId: '66666666-6666-4666-8666-666666666666',
      assetId: null,
      commonArea: null,
      label: 'R.101',
      contractId,
    },
  } satisfies OperationalTask;
  const room2 = '77777777-7777-4777-8777-777777777777';
  const second = {
    ...moveOut,
    id: 'second',
    title: 'Kiểm tra trả phòng R.102',
    status: 'InProgress' as const,
    target: { ...moveOut.target, roomId: room2, label: 'R.102' },
  };
  const hidden = (['PendingVerification', 'Completed', 'Cancelled'] as const).map((status) => ({
    ...moveOut,
    id: status,
    title: 'Kiểm tra trả phòng ' + status,
    status,
    target: { ...moveOut.target, roomId: 'historical-' + status, label: 'Historical ' + status },
  }));
  const moveIn = { ...moveOut, id: 'move-in', title: 'Bàn giao vào phòng R.101' };
  const later = {
    ...second,
    id: 'later',
    target: { ...second.target, roomId: '88888888-8888-4888-8888-888888888888', label: 'R.103' },
  };
  state.request.mockImplementation(async (path: string) => {
    if (path === '/api/v1/locations/assigned-to-me') return [{ id: loc1, name: 'Cơ sở Phú Thọ' }];
    if (path.includes('category=MoveIn')) return page([moveIn]);
    if (path.includes('pageSize=100')) {
      if (path.includes('page=2')) return { ...page([later], 2, 101), pageSize: 100 };
      return { ...page([moveOut, second, ...hidden], 1, 101), pageSize: 100 };
    }
    if (path.includes('roomId=' + room2)) return page([second]);
    return page([moveOut, second, ...hidden]);
  });
  render(<StaffTaskListScreen handovers initialCategory="MoveOut" />);
  const item = await screen.findByRole('button', {
    name: 'Xem chi tiết: Kiểm tra trả phòng R.101',
  });
  expect(
    screen
      .getAllByRole('button', { name: /^Xem chi tiết:/ })
      .map((button) => button.getAttribute('aria-label')),
  ).toEqual(['Xem chi tiết: Kiểm tra trả phòng R.101', 'Xem chi tiết: Kiểm tra trả phòng R.102']);
  expect(screen.queryByText('Biên bản đã ký')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Chọn cơ sở' })).toBeNull();
  expect(screen.queryByRole('tab', { name: 'Tất cả' })).toBeNull();
  expect(screen.queryByText('Hoàn thành')).toBeNull();
  fireEvent.click(item);
  expect(state.go).toHaveBeenCalledWith('move-out', { contractId, taskId });
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: 'Lọc theo phòng' }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Lọc theo phòng' }));
  expect(screen.getByRole('button', { name: 'R.103' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Historical/ })).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: 'R.102' }));
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: 'Xem chi tiết: Kiểm tra trả phòng R.101' }),
    ).toBeNull(),
  );
  expect(
    await screen.findByRole('button', { name: 'Xem chi tiết: Kiểm tra trả phòng R.102' }),
  ).toBeTruthy();
  expect(
    state.request.mock.calls.some(
      ([path]) =>
        path.includes('actionableOnly=true') &&
        path.includes('category=MoveOut') &&
        path.includes('roomId=' + room2),
    ),
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Lọc theo phòng' }));
  fireEvent.click(screen.getByRole('button', { name: 'Tất cả phòng' }));
  fireEvent.click(screen.getByRole('button', { name: 'Bàn giao' }));
  fireEvent.click(
    await screen.findByRole('button', { name: 'Xem chi tiết: Bàn giao vào phòng R.101' }),
  );
  expect(state.go).toHaveBeenLastCalledWith('move-in', {
    contractId,
    section: 'handover',
    origin: 'staff-handovers',
  });
  expect(
    state.request.mock.calls.some(
      ([path]) => path.includes('actionableOnly=true') && path.includes('category=MoveIn'),
    ),
  ).toBe(true);
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: 'Lọc theo phòng' }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Lọc theo phòng' }));
  expect(screen.getByRole('button', { name: 'R.101' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'R.102' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'R.103' })).toBeNull();
});

it('paginates handovers five at a time, preserves room scope, and resets on tab changes', async () => {
  const queue: OperationalTask[] = Array.from({ length: 11 }, (_, index) => ({
    ...task(String(index + 1), loc1),
    title: `Bàn giao vào phòng R.${index + 1}`,
    status: index < 7 ? 'InProgress' : 'Assigned',
    target: {
      roomId: index < 6 ? 'room-a' : 'room-b',
      assetId: null,
      commonArea: null,
      label: index < 6 ? 'R.A' : 'R.B',
      contractId: `contract-${index + 1}`,
    },
  }));
  state.request.mockImplementation(async (path: string) => {
    const params = new URLSearchParams(path.split('?')[1]);
    const size = Number(params.get('pageSize'));
    const number = Number(params.get('page'));
    const room = params.get('roomId');
    const filtered =
      params.get('category') === 'MoveOut'
        ? []
        : queue.filter((item) => !room || item.target?.roomId === room);
    return {
      items: filtered.slice((number - 1) * size, number * size),
      page: number,
      pageSize: size,
      totalCount: filtered.length,
    };
  });
  render(<StaffTaskListScreen handovers />);
  await screen.findByText('Trang 1/3');
  expect(screen.getByText('1–5 / 11')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: /^Xem chi tiết:/ })).toHaveLength(5);
  expect(screen.getByRole('button', { name: 'Trang công việc trước' })).toHaveProperty(
    'disabled',
    true,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Trang công việc sau' }));
  await screen.findByText('Trang 2/3');
  expect(screen.getByText('6–10 / 11')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: /^Xem chi tiết:/ })).toHaveLength(5);
  expect(state.resetScroll).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Trang công việc sau' }));
  await screen.findByText('Trang 3/3');
  expect(screen.getByText('11–11 / 11')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: /^Xem chi tiết:/ })).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Trang công việc sau' })).toHaveProperty(
    'disabled',
    true,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Trang công việc trước' }));
  await screen.findByText('Trang 2/3');
  fireEvent.click(screen.getByRole('button', { name: 'Lọc theo phòng' }));
  fireEvent.click(screen.getByRole('button', { name: 'R.A' }));
  await screen.findByText('Trang 1/2');
  expect(screen.getByText('1–5 / 6')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Trang công việc sau' }));
  await screen.findByText('Trang 2/2');
  expect(
    state.request.mock.calls.some(
      ([path]) =>
        path.includes('page=2&pageSize=5') &&
        path.includes('roomId=room-a') &&
        path.includes('actionableOnly=true'),
    ),
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Trả phòng' }));
  await screen.findByText('Không có nhiệm vụ cần xử lý');
  expect(screen.queryByRole('button', { name: 'Trang công việc sau' })).toBeNull();
  expect(
    state.request.mock.calls.some(
      ([path]) =>
        path.includes('page=1&pageSize=5') &&
        path.includes('category=MoveOut') &&
        !path.includes('roomId='),
    ),
  ).toBe(true);
});

it('recovers a valid page if the active queue shrinks during navigation', async () => {
  const entry: OperationalTask = {
    ...task('one', loc1),
    title: 'Bàn giao vào phòng R.101',
    target: {
      roomId: 'room-a',
      assetId: null,
      commonArea: null,
      label: 'R.101',
      contractId: 'contract-a',
    },
  };
  state.request.mockImplementation(async (path: string) => {
    const params = new URLSearchParams(path.split('?')[1]);
    const size = Number(params.get('pageSize'));
    const number = Number(params.get('page'));
    if (size === 100) return { ...page([entry]), pageSize: size };
    if (number === 2) return { ...page([], 2, 5), pageSize: 5 };
    return { ...page([entry], 1, 6), pageSize: 5 };
  });
  render(<StaffTaskListScreen handovers />);
  await screen.findByText('Trang 1/2');
  fireEvent.click(screen.getByRole('button', { name: 'Trang công việc sau' }));
  await waitFor(() =>
    expect(state.request.mock.calls.some(([path]) => path.includes('page=2&pageSize=5'))).toBe(
      true,
    ),
  );
  await screen.findByText('Trang 1/2');
  expect(screen.queryByText('Không có nhiệm vụ cần xử lý')).toBeNull();
});
