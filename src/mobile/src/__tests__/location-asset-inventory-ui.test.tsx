// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type {
  LocationAssetInventory,
  LocationAssetInventoryItem,
} from '../services/locationAssetInventory';
import type { OperationalTask } from '../services/operationalTasks';

const state = vi.hoisted(() => ({ request: vi.fn(), go: vi.fn() }));
vi.mock('expo-router', () => ({ useLocalSearchParams: () => ({}) }));
vi.mock('react-native', async () => {
  // Use RN-Web's compiled View and StyleSheet, not native Flow syntax.
  // @ts-expect-error react-native-web does not ship declarations for this direct entry.
  return import('react-native-web/dist/cjs/index.js');
});
vi.mock('../theme/theme', () => ({
  colors: {
    white: '#ffffff',
    ink: '#222222',
    primary: '#14213d',
    muted: '#555555',
    blue: '#2563eb',
    green: '#008000',
    greenSoft: '#e6f6e6',
    tint: '#eaf2ff',
    soft: '#f4f4f4',
    border: '#cccccc',
    red: '#b91c1c',
    redSoft: '#fff0f0',
    amber: '#7a4400',
    amberSoft: '#fff7db',
  },
}));
vi.mock('react-native-paper', () => {
  const Content = ({ children }: { children?: React.ReactNode }) => <span>{children}</span>;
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
    accessibilityState?: { selected?: boolean; expanded?: boolean };
  }) => (
    <button
      type="button"
      onClick={onPress}
      disabled={disabled}
      aria-label={accessibilityLabel}
      role={accessibilityRole || 'button'}
      aria-selected={accessibilityState?.selected}
      aria-expanded={accessibilityState?.expanded}
    >
      {children}
    </button>
  );
  return {
    Text: ({
      children,
      accessibilityRole,
    }: {
      children?: React.ReactNode;
      accessibilityRole?: string;
    }) => <span role={accessibilityRole}>{children}</span>,
    Button,
    Checkbox: {
      Item: ({
        label,
        status,
        onPress,
        disabled,
      }: {
        label: string;
        status: string;
        onPress: () => void;
        disabled?: boolean;
      }) => (
        <label>
          <input
            type="checkbox"
            checked={status === 'checked'}
            onChange={onPress}
            disabled={disabled}
          />
          {label}
        </label>
      ),
    },
    TouchableRipple: Button,
    Surface: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    ActivityIndicator: () => <span>Đang tải</span>,
    ProgressBar: () => <div role="progressbar" />,
    TextInput: ({
      label,
      value,
      onChangeText,
    }: {
      label: string;
      value: string;
      onChangeText: (value: string) => void;
    }) => (
      <label>
        {label}
        <textarea value={value} onChange={(event) => onChangeText(event.target.value)} />
      </label>
    ),
    Icon: Content,
    Chip: Content,
  };
});
vi.mock('../lib/SessionProvider', () => ({
  useSession: () => ({ api: { request: state.request } }),
}));
vi.mock('../features/workspace/useCachedWorkspaceQuery', () => ({
  useCachedWorkspaceQuery: (path: string) => {
    const [data, setData] = React.useState<LocationAssetInventory | null>(null);
    const [error, setError] = React.useState('');
    const [revision, setRevision] = React.useState(0);
    React.useEffect(() => {
      let cancelled = false;
      void state.request(path).then(
        (result: LocationAssetInventory) => {
          if (!cancelled) setData(result);
        },
        (failure: unknown) => {
          if (!cancelled) setError(String(failure));
        },
      );
      return () => {
        cancelled = true;
      };
    }, [path, revision]);
    const reload = React.useCallback(() => setRevision((r) => r + 1), []);
    return { data, error, loading: !data && !error, fetching: false, reload, setData };
  },
}));
vi.mock('../components/WorkspaceKit', () => ({
  Box: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Row: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Pill: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  ui: { muted: {}, red: {}, grow: {}, green: {} },
}));
vi.mock('../components/CameraCapture', () => ({ CameraCapture: () => null }));
vi.mock('../components/IncidentEvidencePicker', () => ({ IncidentEvidencePicker: () => null }));
vi.mock('../components/WorkflowControls', () => ({
  ChoiceField: ({
    label,
    value,
    options,
    onChange,
    disabled,
  }: {
    label: string;
    value: string;
    options: { id: string; label: string }[];
    onChange: (value: string) => void;
    disabled?: boolean;
  }) => (
    <label>
      {label}
      <select
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  ),
}));
vi.mock('../lib/toast', () => ({ showSuccess: vi.fn() }));
vi.mock('../features/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({ go: state.go }),
}));

import {
  LocationAssetInventoryChecklist,
  LocationAssetInventoryProgressSummary,
} from '../screens/LocationAssetInventoryChecklist';
import { TaskCard } from '../screens/StaffTaskListScreen';

const taskId = '11111111-1111-4111-8111-111111111111';
const locationId = '22222222-2222-4222-8222-222222222222';
const roomIds = Array.from(
  { length: 12 },
  (_, index) => `33333333-3333-4333-8333-${String(index + 1).padStart(12, '0')}`,
);
const names = ['Bóng đèn', 'Chiếu', 'Giường', 'Tủ', 'Bàn', 'Ghế', 'Quạt', 'Nệm'];
const items: LocationAssetInventoryItem[] = Array.from({ length: 42 }, (_, index) => {
  const roomIndex = index < 16 ? Math.floor(index / 4) : 4 + Math.floor((index - 16) / 3);
  return {
    id: `44444444-4444-4444-8444-${String(index + 1).padStart(12, '0')}`,
    roomId: index < 40 ? roomIds[roomIndex]! : null,
    roomNumber: index < 40 ? String(101 + roomIndex) : null,
    assetId: null,
    name: index < 40 ? names[index % 8]! : index === 40 ? 'Camera hành lang' : 'Bình chữa cháy',
    quantity: 1,
    commonArea: index >= 40 ? 'Hành lang' : null,
    checked: false,
    inherited: false,
    sourceHandoverContractId: null,
    note: null,
    incidentId: null,
  };
});
const completeResponse: LocationAssetInventory = {
  taskId,
  locationId,
  assignmentId: '55555555-5555-4555-8555-555555555555',
  status: 'InProgress',
  version: 1,
  totalCount: 42,
  checkedCount: 0,
  items,
};
const onRefresh = vi.fn();
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  state.request.mockImplementation(async (path: string) => {
    if (path === `/api/v1/operational-tasks/${taskId}/location-asset-inventory`)
      return completeResponse;
    throw new Error(`Unexpected API request: ${path}`);
  });
});

it('shows the authoritative checked/total progress and provenance on the task overview summary', async () => {
  const openInventory = vi.fn();
  render(
    <LocationAssetInventoryProgressSummary
      taskId={taskId}
      taskStatus="InProgress"
      onOpenInventory={openInventory}
    />,
  );
  await screen.findByRole('progressbar', { name: /0\/42/ });
  expect(screen.getByText('Tiến độ kiểm kê')).toBeTruthy();
  expect(screen.getByText('Đã kiểm tra 0/42 mục tài sản')).toBeTruthy();
  expect(screen.queryByText('42 mục cần kiểm tra trực tiếp')).toBeNull();
  expect(screen.queryByText('0 kế thừa từ Tenant')).toBeNull();
  expect(screen.queryByText('Tổng số mục tài sản trong phạm vi được giao')).toBeNull();
  expect(screen.queryByText('Đang kiểm kê')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Mở danh sách kiểm kê' }));
  expect(openInventory).toHaveBeenCalledTimes(1);
});
it('quick confirms a room in one versioned request without including already checked or rework rows', async () => {
  const source = {
    ...completeResponse,
    totalCount: 3,
    checkedCount: 1,
    items: [
      items[0]!,
      {
        ...items[1]!,
        checked: true,
        condition: 'Missing',
        verifiedQuantity: 0,
        note: 'Thiếu tài sản',
      },
      { ...items[2]!, requiresDirectRecheck: true },
    ],
  };
  state.request.mockImplementation(async (path: string, init?: { body?: string }) => {
    if (path.endsWith('/quick-confirm')) {
      expect(JSON.parse(init!.body!)).toEqual({ version: 1, confirmed: true, roomId: roomIds[0] });
      return {
        ...source,
        version: 2,
        checkedCount: 2,
        items: [
          { ...source.items[0], checked: true, condition: 'Intact', verifiedQuantity: 1 },
          ...source.items.slice(1),
        ],
      };
    }
    return source;
  });
  render(
    <LocationAssetInventoryChecklist
      taskId={taskId}
      taskStatus="InProgress"
      editable
      onTaskRefresh={onRefresh}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Kiểm kê nhanh phòng' }));
  expect(screen.getByText('Xác nhận kiểm kê nhanh 1 mục')).toBeTruthy();
  const confirm = screen.getByRole('button', {
    name: 'Xác nhận kiểm kê nhanh',
  }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(confirm);
  await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
  expect(state.request.mock.calls.filter(([path]) => path.endsWith('/quick-confirm'))).toHaveLength(
    1,
  );
});

it('keeps Owner-pending scope visible on the overview progress without mixing it into the Staff total', async () => {
  state.request.mockResolvedValueOnce({
    ...completeResponse,
    totalCount: 1,
    checkedCount: 1,
    items: [
      {
        ...items[0]!,
        priorStaffTaskId: taskId,
        priorStaffUserId: '66666666-6666-4666-8666-666666666666',
      },
    ],
    pendingOwnerRooms: ['102', '103'],
    pendingOwnerCommonAssets: true,
  });
  render(
    <LocationAssetInventoryProgressSummary
      taskId={taskId}
      taskStatus="InProgress"
      onOpenInventory={vi.fn()}
    />,
  );
  await screen.findByRole('progressbar', { name: /1\/1/ });
  expect(screen.getByText('Chờ Owner hoàn tất kiểm kê ban đầu')).toBeTruthy();
  expect(screen.getByText(/2 phòng chưa được Owner xác nhận/)).toBeTruthy();
  expect(screen.getByText(/Tài sản khu vực chung chưa được xác nhận/)).toBeTruthy();
  expect(screen.queryByText('0 mục cần kiểm tra trực tiếp')).toBeNull();
  expect(screen.getByText('1 kế thừa từ Staff trước')).toBeTruthy();
});

it('renders all 42 server items into named room and common-area sections without repeating overview progress', async () => {
  render(
    <LocationAssetInventoryChecklist
      taskId={taskId}
      taskStatus="InProgress"
      editable={true}
      onTaskRefresh={onRefresh}
    />,
  );
  await waitFor(() => expect(screen.getByText('Bóng đèn')).toBeTruthy());
  // Overall progress belongs on the task overview, not repeated above the detail checklist.
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(screen.queryByText(/nh.m t.i s.n/)).toBeNull();
  expect(screen.getAllByRole('button', { name: /^Xem kiểm kê/ })).toHaveLength(13);
  expect(
    screen.getByRole('button', { name: 'Xem kiểm kê Phòng 101' }).getAttribute('aria-expanded'),
  ).toBe('true');
  expect(screen.getByRole('button', { name: 'Xem kiểm kê Phòng 112' })).toBeTruthy();
  expect(
    screen.getByRole('button', { name: 'Xem kiểm kê Khu vực chung · Hành lang' }),
  ).toBeTruthy();
  expect(screen.getByText('Phòng 101')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: /^Chi tiết kiểm kê:/ })).toHaveLength(4);
  expect(screen.getByText('Bóng đèn')).toBeTruthy();
  expect(screen.getAllByText(/: 1/)).toHaveLength(4);
  fireEvent.click(screen.getByRole('button', { name: 'Xem kiểm kê Khu vực chung · Hành lang' }));
  expect(screen.getAllByRole('button', { name: /^Chi tiết kiểm kê:/ })).toHaveLength(2);
  expect(screen.getByText('Camera hành lang')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Chi tiết kiểm kê: Camera hành lang' }));
  expect(screen.getByRole('button', { name: /X.c nh.n .?/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /B.o v.n ?./ })).toBeTruthy();
  expect(screen.queryByText(/Chưa tải đầy đủ checklist/)).toBeNull();
});

it('uses the shared header and shows one condition label for a directly checked asset', async () => {
  state.request.mockResolvedValueOnce({
    ...completeResponse,
    totalCount: 1,
    checkedCount: 1,
    items: [{ ...items[0]!, checked: true, condition: 'Intact' }],
  });
  render(
    <LocationAssetInventoryChecklist
      taskId={taskId}
      taskStatus="InProgress"
      editable={true}
      onTaskRefresh={onRefresh}
      hideReload
    />,
  );
  await screen.findByText('Đủ và nguyên vẹn');
  expect(screen.queryByText('Kiểm kê tài sản')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Tải lại' })).toBeNull();
  const asset = screen.getByRole('button', { name: 'Chi tiết kiểm kê: Bóng đèn' });
  expect(within(asset).queryByText('Đã kiểm tra', { exact: true })).toBeNull();
  expect(screen.getByText('Đã kiểm tra 1/1')).toBeTruthy();
});

it('keeps error retry available when the shared header replaces the local reload', async () => {
  state.request.mockRejectedValueOnce(new Error('Checklist unavailable'));
  render(
    <LocationAssetInventoryChecklist
      taskId={taskId}
      taskStatus="InProgress"
      editable={true}
      onTaskRefresh={onRefresh}
      hideReload
    />,
  );
  await screen.findByText(/Checklist unavailable/);
  expect(screen.getByRole('button', { name: 'Thử lại' })).toBeTruthy();
});

it('reports a discrepancy on a Tenant-inherited asset without exposing baseline edit controls', async () => {
  const inherited = {
    ...items[0]!,
    checked: true,
    inherited: true,
    condition: 'Intact' as const,
    sourceHandoverContractId: '77777777-7777-4777-8777-777777777777',
  };
  state.request.mockResolvedValueOnce({
    ...completeResponse,
    checkedCount: 1,
    items: [inherited, ...items.slice(1)],
  });
  render(
    <LocationAssetInventoryChecklist
      taskId={taskId}
      taskStatus="InProgress"
      editable={true}
      onTaskRefresh={onRefresh}
    />,
  );
  const itemButtons = await screen.findAllByRole('button', { name: /Chi ti.t ki.m k./ });
  fireEvent.click(itemButtons[0]!);
  expect(screen.getByRole('button', { name: /B.o thi.u/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /B.o h.ng/ })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /X.c nh.n .?/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /B.o thi.u/ }));
  expect(state.go).toHaveBeenCalledWith(
    'report-incident',
    expect.objectContaining({
      inventoryTaskId: taskId,
      locationAssetInventoryItemId: inherited.id,
      locationId,
      roomId: roomIds[0],
      inventoryCondition: 'Missing',
      description: expect.stringContaining(items[0]!.name),
    }),
  );
});

it('identifies prior Staff checks as inherited provenance without signing for the successor', async () => {
  const checked = {
    ...items[0]!,
    checked: true,
    priorStaffTaskId: taskId,
    priorStaffUserId: '66666666-6666-4666-8666-666666666666',
  };
  state.request.mockResolvedValueOnce({
    ...completeResponse,
    checkedCount: 1,
    items: [checked, ...items.slice(1)],
  });
  render(
    <LocationAssetInventoryChecklist
      taskId={taskId}
      taskStatus="InProgress"
      editable={true}
      onTaskRefresh={onRefresh}
    />,
  );
  await waitFor(() =>
    expect(screen.getByText('Gi\u1eef k\u1ebft qu\u1ea3 Staff tr\u01b0\u1edbc')).toBeTruthy(),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Chi tiết kiểm kê: Bóng đèn' }));
  expect(
    screen.getByText(/Thông tin được tiếp nhận từ đợt kiểm kê của nhân viên trước/),
  ).toBeTruthy();
  expect(screen.getByRole('button', { name: /Ki.m tra l.i/ })).toBeTruthy();
});

it('shows an explicit incomplete-data notice rather than a blank checklist when totals disagree', async () => {
  state.request.mockResolvedValueOnce({ ...completeResponse, items: [] });
  render(
    <LocationAssetInventoryChecklist
      taskId={taskId}
      taskStatus="InProgress"
      editable={true}
      onTaskRefresh={onRefresh}
    />,
  );
  await waitFor(() =>
    expect(screen.getByText(/Chưa tải đầy đủ checklist: nhận được 0\/42/)).toBeTruthy(),
  );
  expect(screen.getByText('Tải lại checklist')).toBeTruthy();
});

it('separates Owner-unconfirmed rooms from Staff checklist and prevents an empty checklist being ready', async () => {
  state.request.mockResolvedValueOnce({
    ...completeResponse,
    totalCount: 0,
    checkedCount: 0,
    items: [],
    pendingOwnerRooms: ['102', '103'],
    pendingOwnerCommonAssets: true,
  });
  render(
    <LocationAssetInventoryChecklist
      taskId={taskId}
      taskStatus="InProgress"
      editable={true}
      onTaskRefresh={onRefresh}
    />,
  );
  await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/Owner/));
  expect(screen.getByText('Chờ Owner hoàn tất kiểm kê ban đầu')).toBeTruthy();
  expect(screen.getByText('Phòng 102 · Còn tài sản chờ Owner xác nhận')).toBeTruthy();
  expect(screen.getByText('Phòng 103 · Còn tài sản chờ Owner xác nhận')).toBeTruthy();
  expect(screen.getByText('Tài sản khu vực chung · Còn tài sản chờ Owner xác nhận')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Chi tiết kiểm kê:/ })).toBeNull();
});

it('shows pending Owner rooms separately while retaining confirmed asset rows', async () => {
  state.request.mockResolvedValueOnce({
    ...completeResponse,
    pendingOwnerRooms: ['105'],
    pendingOwnerCommonAssets: false,
  });
  render(
    <LocationAssetInventoryChecklist
      taskId={taskId}
      taskStatus="InProgress"
      editable={true}
      onTaskRefresh={onRefresh}
    />,
  );
  await waitFor(() =>
    expect(screen.getByText('Phòng 105 · Còn tài sản chờ Owner xác nhận')).toBeTruthy(),
  );
  expect(screen.getByText('Bóng đèn')).toBeTruthy();
});

it('allows work on individually Owner-confirmed room assets while other assets in the room remain pending', async () => {
  state.request.mockResolvedValueOnce({
    ...completeResponse,
    totalCount: 1,
    checkedCount: 0,
    items: [{ ...items[0]!, roomNumber: 'P.101' }],
    pendingOwnerRooms: ['101'],
    pendingOwnerCommonAssets: false,
  });
  render(
    <LocationAssetInventoryChecklist
      taskId={taskId}
      taskStatus="InProgress"
      editable={true}
      onTaskRefresh={onRefresh}
    />,
  );
  await screen.findByText('Phòng 101 · Còn tài sản chờ Owner xác nhận');
  fireEvent.click(screen.getByRole('button', { name: 'Chi tiết kiểm kê: Bóng đèn' }));
  expect(screen.queryByText(/Dữ liệu không nhất quán/)).toBeNull();
  expect(screen.getByRole('button', { name: /Xác nhận đủ/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /Báo vấn đề/ })).toBeTruthy();
});

it('allows work on individually Owner-confirmed common assets while other common assets remain pending', async () => {
  state.request.mockResolvedValueOnce({
    ...completeResponse,
    totalCount: 1,
    checkedCount: 0,
    items: [items[40]!],
    pendingOwnerCommonAssets: true,
  });
  render(
    <LocationAssetInventoryChecklist
      taskId={taskId}
      taskStatus="InProgress"
      editable={true}
      onTaskRefresh={onRefresh}
    />,
  );
  await screen.findByText('Tài sản khu vực chung · Còn tài sản chờ Owner xác nhận');
  fireEvent.click(screen.getByRole('button', { name: 'Chi tiết kiểm kê: Camera hành lang' }));
  expect(screen.getByRole('button', { name: /Xác nhận đủ/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /Báo vấn đề/ })).toBeTruthy();
});

it('renders only 12 Owner-confirmed assets in three rooms while listing nine rooms awaiting Owner', async () => {
  state.request.mockResolvedValueOnce({
    ...completeResponse,
    totalCount: 12,
    checkedCount: 0,
    items: items.slice(0, 12),
    pendingOwnerRooms: Array.from({ length: 9 }, (_, index) => String(104 + index)),
    pendingOwnerCommonAssets: true,
  });
  render(
    <LocationAssetInventoryChecklist
      taskId={taskId}
      taskStatus="InProgress"
      editable={true}
      onTaskRefresh={onRefresh}
    />,
  );
  await screen.findByRole('button', { name: 'Xem kiểm kê Phòng 101' });
  expect(screen.getAllByRole('button', { name: /^Xem kiểm kê Phòng/ })).toHaveLength(3);
  expect(screen.getByRole('button', { name: 'Xem kiểm kê Phòng 101' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Xem kiểm kê Phòng 104' })).toBeNull();
  expect(screen.getByText('Phòng 104 · Còn tài sản chờ Owner xác nhận')).toBeTruthy();
  expect(screen.getByText('Phòng 112 · Còn tài sản chờ Owner xác nhận')).toBeTruthy();
  expect(screen.getByText('Tài sản khu vực chung · Còn tài sản chờ Owner xác nhận')).toBeTruthy();
  expect(screen.getByText('Bóng đèn')).toBeTruthy();
});

it('confirms an intact asset with one versioned write and uses the returned server snapshot', async () => {
  const inventoryPath = '/api/v1/operational-tasks/' + taskId + '/location-asset-inventory';
  const item = items[0]!;
  const writePath = inventoryPath + '/items/' + item.id;
  let current = completeResponse;
  state.request.mockImplementation(
    async (path: string, options?: { method?: string; body?: string }) => {
      if (path === inventoryPath && !options?.method) return current;
      if (path === writePath && options?.method === 'PUT') {
        const input = JSON.parse(options.body ?? '{}') as {
          checked: boolean;
          condition: string;
          note: string | null;
          incidentId: string | null;
          version: number;
        };
        current = {
          ...current,
          version: current.version + 1,
          checkedCount: current.checkedCount + 1,
          items: current.items.map((entry) =>
            entry.id === item.id
              ? {
                  ...entry,
                  checked: input.checked,
                  condition: input.condition as LocationAssetInventoryItem['condition'],
                }
              : entry,
          ),
        };
        return current;
      }
      throw new Error('Unexpected API request: ' + path);
    },
  );

  render(
    <LocationAssetInventoryChecklist
      taskId={taskId}
      taskStatus="InProgress"
      editable={true}
      onTaskRefresh={onRefresh}
    />,
  );
  await screen.findByRole('button', { name: 'Chi tiết kiểm kê: Bóng đèn' });
  fireEvent.click(screen.getAllByRole('button', { name: /Chi ti.t ki.m k./ })[0]!);
  fireEvent.click(screen.getByRole('button', { name: /X.c nh.n .?/ }));

  await waitFor(() =>
    expect(state.request).toHaveBeenCalledWith(
      writePath,
      expect.objectContaining({ method: 'PUT' }),
    ),
  );
  const calls = state.request.mock.calls as unknown as [
    string,
    { method?: string; body?: string; headers?: Record<string, string> } | undefined,
  ][];
  await screen.findByText(/Đã kiểm tra 1\/4/);
  const gets = calls.filter(([path, options]) => path === inventoryPath && !options?.method);
  const put = calls.find(([path, options]) => path === writePath && options?.method === 'PUT');
  expect(gets).toHaveLength(1);
  expect(put).toBeTruthy();
  expect(JSON.parse(put?.[1]?.body ?? '{}')).toMatchObject({
    version: 1,
    checked: true,
    condition: 'Intact',
    note: null,
    incidentId: null,
  });
  expect(put?.[1]?.headers?.['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/i);
  expect(onRefresh).toHaveBeenCalledOnce();
});

it('reopens only a resolved incident item from PendingVerification and saves a fresh physical count', async () => {
  const incidentId = '66666666-6666-4666-8666-666666666666';
  const item: LocationAssetInventoryItem = {
    ...items[0]!,
    checked: true,
    condition: 'Missing',
    verifiedQuantity: 0,
    note: 'Lần trước thiếu',
    incidentId,
    incidentStatus: 'Resolved',
    incidentRecheckRequired: true,
  };
  const other: LocationAssetInventoryItem = {
    ...items[1]!,
    checked: true,
    condition: 'Intact',
    verifiedQuantity: 1,
  };
  const path = `/api/v1/operational-tasks/${taskId}/location-asset-inventory`;
  let current: LocationAssetInventory = {
    ...completeResponse,
    status: 'PendingVerification',
    version: 8,
    totalCount: 2,
    checkedCount: 1,
    items: [item, other],
  };
  state.request.mockImplementation(
    async (url: string, init?: { method?: string; body?: string }) => {
      if (url === path && !init?.method) return current;
      if (url === `${path}/items/${item.id}/recheck` && init?.method === 'POST') {
        expect(JSON.parse(init.body!)).toEqual({ version: 8 });
        current = { ...current, status: 'InProgress', version: 9 };
        return current;
      }
      if (url === `${path}/items/${item.id}` && init?.method === 'PUT') {
        expect(JSON.parse(init.body!)).toMatchObject({
          version: 9,
          condition: 'Intact',
          checked: true,
          verifiedQuantity: 1,
          incidentId,
        });
        current = {
          ...current,
          status: 'PendingVerification',
          version: 10,
          checkedCount: 2,
          items: [
            {
              ...item,
              condition: 'Intact',
              verifiedQuantity: 1,
              incidentRecheckRequired: false,
              recheckedIncidentId: incidentId,
            },
            other,
          ],
        };
        return current;
      }
      throw new Error('Unexpected API request ' + url);
    },
  );
  render(
    <LocationAssetInventoryChecklist
      taskId={taskId}
      taskStatus="PendingVerification"
      editable={true}
      onTaskRefresh={onRefresh}
    />,
  );
  await screen.findByText('Chờ kiểm kê lại');
  expect(screen.getByText('Thực tế lần trước: 0')).toBeTruthy();
  expect(screen.getByText(/Đã kiểm tra 1\/2/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Chi tiết kiểm kê: Bóng đèn' }));
  fireEvent.click(screen.getByRole('button', { name: 'Kiểm kê lại tài sản' }));
  const condition = await screen.findByLabelText('Tình trạng sau kiểm kê lại');
  fireEvent.change(condition, { target: { value: 'Intact' } });
  const saveButton = screen.getByRole('button', {
    name: 'Lưu kết quả kiểm kê lại',
  }) as HTMLButtonElement;
  expect(saveButton.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Số lượng thực tế sau kiểm kê lại'), {
    target: { value: '1' },
  });
  fireEvent.click(saveButton);
  await screen.findByText(/Đã kiểm tra 2\/2/);
  expect(screen.queryByText('Chờ kiểm kê lại')).toBeNull();
  expect(
    within(screen.getByRole('button', { name: 'Chi tiết kiểm kê: Bóng đèn' })).getByText(
      'Thực tế: 1',
    ),
  ).toBeTruthy();
  expect(state.request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  expect(state.request.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1);
});

it.each([true, false])(
  'allows a fresh report on an already checked item only before Owner approval (editable=%s)',
  async (canUpdateObservations) => {
    const incidentId = '66666666-6666-4666-8666-666666666666';
    const item: LocationAssetInventoryItem = {
      ...items[0]!,
      checked: true,
      condition: 'Intact',
      verifiedQuantity: 1,
      note: 'Oke',
      incidentId,
      incidentStatus: 'Resolved',
      recheckedIncidentId: incidentId,
    };
    state.request.mockResolvedValue({
      ...completeResponse,
      status: 'PendingVerification',
      canUpdateObservations,
      version: 10,
      totalCount: 1,
      checkedCount: 1,
      items: [item],
    });
    render(
      <LocationAssetInventoryChecklist
        taskId={taskId}
        taskStatus="PendingVerification"
        editable
        onTaskRefresh={onRefresh}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Chi tiết kiểm kê: Bóng đèn' }));
    if (!canUpdateObservations) {
      expect(screen.queryByRole('button', { name: 'Báo vấn đề' })).toBeNull();
      return;
    }
    fireEvent.click(screen.getByRole('button', { name: 'Báo vấn đề' }));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Missing' } });
    fireEvent.change(screen.getByLabelText('Mô tả hiện trạng *'), {
      target: { value: 'Tài sản lại bị thiếu.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tạo báo cáo sự cố' }));
    expect(state.go).toHaveBeenCalledWith(
      'report-incident',
      expect.objectContaining({
        inventoryTaskId: taskId,
        locationAssetInventoryItemId: item.id,
        inventoryCondition: 'Missing',
        inventoryVerifiedQuantity: '0',
        inventoryRecheckIncidentId: incidentId,
      }),
    );
  },
);

it.each(['Missing', 'Damaged'] as const)(
  'opens the Incident form for a %s inventory issue',
  async (condition) => {
    render(
      <LocationAssetInventoryChecklist
        taskId={taskId}
        taskStatus="InProgress"
        editable={true}
        onTaskRefresh={onRefresh}
      />,
    );
    await screen.findByRole('button', { name: 'Chi tiết kiểm kê: Bóng đèn' });
    fireEvent.click(screen.getAllByRole('button', { name: /Chi ti.t ki.m k./ })[0]!);
    fireEvent.click(screen.getByRole('button', { name: /B.o v.n ?./ }));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: condition } });
    fireEvent.change(screen.getByLabelText('Mô tả hiện trạng *'), {
      target: { value: 'Khong tim thay ban hoc trong phong.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /T.o b.o c.o s. c./ }));

    expect(state.go).toHaveBeenCalledWith(
      'report-incident',
      expect.objectContaining({
        inventoryTaskId: taskId,
        locationAssetInventoryItemId: items[0]!.id,
        locationId,
        roomId: roomIds[0],
        inventoryCondition: condition,
        inventoryVerifiedQuantity: condition === 'Missing' ? '0' : '1',
        description: expect.stringContaining('Khong tim thay ban hoc'),
      }),
    );
  },
);

it('saves NotAccessible as a blocker instead of creating an Incident', async () => {
  const inventoryPath = '/api/v1/operational-tasks/' + taskId + '/location-asset-inventory';
  const item = items[0]!;
  const writePath = inventoryPath + '/items/' + item.id;
  let current = completeResponse;
  state.request.mockImplementation(
    async (path: string, options?: { method?: string; body?: string }) => {
      if (path === inventoryPath && !options?.method) return current;
      if (path === writePath && options?.method === 'PUT') {
        const input = JSON.parse(options.body ?? '{}') as {
          checked: boolean;
          condition: string;
          note: string | null;
          incidentId: string | null;
        };
        current = {
          ...current,
          version: current.version + 1,
          checkedCount: current.checkedCount + 1,
          items: current.items.map((entry) =>
            entry.id === item.id
              ? {
                  ...entry,
                  checked: input.checked,
                  condition: input.condition as LocationAssetInventoryItem['condition'],
                  note: input.note,
                }
              : entry,
          ),
        };
        return current;
      }
      throw new Error('Unexpected API request: ' + path);
    },
  );

  render(
    <LocationAssetInventoryChecklist
      taskId={taskId}
      taskStatus="InProgress"
      editable={true}
      onTaskRefresh={onRefresh}
    />,
  );
  await screen.findByRole('button', { name: 'Chi tiết kiểm kê: Bóng đèn' });
  fireEvent.click(screen.getAllByRole('button', { name: /Chi ti.t ki.m k./ })[0]!);
  fireEvent.click(screen.getByRole('button', { name: /B.o v.n ?./ }));
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'NotAccessible' } });
  fireEvent.change(screen.getAllByRole('textbox')[1]!, {
    target: { value: 'Khong the vao phong de kiem tra.' },
  });
  fireEvent.click(screen.getByRole('button', { name: /L.u v..ng m.c/ }));

  await waitFor(() =>
    expect(state.request).toHaveBeenCalledWith(
      writePath,
      expect.objectContaining({ method: 'PUT' }),
    ),
  );
  const put = state.request.mock.calls.find(
    ([path, options]) => path === writePath && options?.method === 'PUT',
  );
  expect(JSON.parse(String(put?.[1]?.body ?? '{}'))).toMatchObject({
    checked: true,
    condition: 'NotAccessible',
    note: 'Khong the vao phong de kiem tra.',
    incidentId: null,
  });
  expect(state.go).not.toHaveBeenCalled();
});

it('shows an Owner-approved withdrawal without requiring a Staff mutation', async () => {
  const path = `/api/v1/operational-tasks/${taskId}/location-asset-inventory`;
  const removed = {
    ...items[0]!,
    name: 'Tủ đã loại bỏ',
    checked: true,
    condition: 'Missing' as const,
    verifiedQuantity: 0,
  };
  state.request.mockImplementation(async (url: string, options?: { method?: string }) => {
    if (url === path && !options?.method)
      return {
        ...completeResponse,
        items: items.slice(1),
        totalCount: items.length - 1,
        scopeRemovals: [
          { previousItem: removed, confirmedBy: null, confirmedAt: null, ownerApproved: true },
        ],
      };
    throw new Error('Unexpected API request: ' + url);
  });
  render(
    <LocationAssetInventoryChecklist
      taskId={taskId}
      taskStatus="InProgress"
      editable={true}
      onTaskRefresh={onRefresh}
    />,
  );
  expect(
    await screen.findByText(
      'Owner đã loại tài sản khỏi danh mục bàn giao. Tiếp tục kiểm kê các tài sản còn lại.',
    ),
  ).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Xác nhận tài sản không còn' })).toBeNull();
  expect(state.request.mock.calls.filter(([, options]) => options?.method === 'PUT')).toHaveLength(
    0,
  );
});

it('hides all checklist mutations when the current Staff is read-only', async () => {
  render(
    <LocationAssetInventoryChecklist
      taskId={taskId}
      taskStatus="InProgress"
      editable={false}
      onTaskRefresh={onRefresh}
    />,
  );
  await screen.findByRole('button', { name: 'Chi tiết kiểm kê: Bóng đèn' });
  fireEvent.click(screen.getAllByRole('button', { name: /Chi ti.t ki.m k./ })[0]!);
  expect(screen.queryByRole('button', { name: /X.c nh.n .?/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /B.o v.n ?./ })).toBeNull();
  expect(
    state.request.mock.calls.some(
      ([, options]) => (options as { method?: string } | undefined)?.method === 'PUT',
    ),
  ).toBe(false);
});

it('shows the assigned Location name directly on a Staff task card', () => {
  const task = {
    id: taskId,
    locationId,
    title: 'Kiểm kê tài sản toàn cơ sở',
    kind: 'LocationAssetHandover',
    status: 'InProgress',
    requirements: 'Kiểm tra 42 tài sản.',
    priority: 'Normal',
    dueAt: null,
    isOverdue: false,
    evidenceRequired: false,
    responsibilityAvailable: true,
    result: null,
  } as OperationalTask;
  render(<TaskCard task={task} locationName="Cơ Sở Phú Thọ" onPress={vi.fn()} />);
});
