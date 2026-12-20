vi.mock('../features/incidents/IncidentDateTimeField', () => ({
  incidentLocalTime: () => '2026-12-20T07:00:00+07:00',
  IncidentDateTimeField: ({
    label,
    value,
    onChange,
  }: {
    label: string;
    value: string;
    onChange: (v: string) => void;
  }) => (
    <input aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} />
  ),
}));
// @vitest-environment jsdom
import React, { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('../features/incidents/IncidentActionLayout', () => ({
  CostInfo: ({ label, value }: { label: string; value: string }) => (
    <p>
      {label}: {value}
    </p>
  ),
  staffPanelBox: {},
  staffPanelKicker: {},
  StaffActionGrid: ({
    items,
    onSelect,
  }: {
    items: { id: string; label: string }[];
    onSelect: (id: string) => void;
  }) => (
    <>
      {items.map((item) => (
        <button key={item.id} onClick={() => onSelect(item.id)}>
          {item.label}
        </button>
      ))}
    </>
  ),
}));
vi.mock('../features/incidents/IncidentActionSheet', () => ({
  IncidentActionSheet: ({
    visible,
    onClose,
    children,
  }: React.PropsWithChildren<{ visible: boolean; onClose: () => void }>) =>
    visible ? (
      <div role="region" aria-label="Biểu mẫu thao tác">
        <button aria-label="Đóng thao tác" onClick={onClose} />
        {children}
      </div>
    ) : null,
}));
vi.mock('../components/IdentityDateField', () => ({
  IdentityDateField: ({
    accessibilityLabel,
    value,
    onChange,
    disabled,
  }: {
    accessibilityLabel: string;
    value: string;
    onChange: (value: string) => void;
    disabled: boolean;
  }) => (
    <input
      aria-label={accessibilityLabel}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));
import { QueryCache } from '../lib/queryCache';
import { MobileApiError } from '../lib/api';
import type { OperationalTask } from '../services/operationalTasks';
import type { LocationAssetInventoryReconcilePreview } from '../services/locationAssetInventory';

const state = vi.hoisted(() => ({
  request: vi.fn(),
  role: 'Owner',
  preview: false,
  roles: ['Owner'],
  lookup: vi.fn(),
  go: vi.fn(),
}));
const ownerId = '11111111-1111-4111-8111-111111111111';
const taskId = '22222222-2222-4222-8222-222222222222';
const locationId = '33333333-3333-4333-8333-333333333333';
const staffId = '44444444-4444-4444-8444-444444444444';
const roomId = '55555555-5555-4555-8555-555555555555';
const assetId = '66666666-6666-4666-8666-666666666666';
const inventoryRoot = '/api/v1/operational-tasks/' + taskId + '/location-asset-inventory';
const task = {
  id: taskId,
  locationId,
  kind: 'LocationAssetHandover',
  status: 'Assigned',
  version: 5,
} as OperationalTask;
let api: { request: typeof state.request; queryCache: QueryCache };
let scope: LocationAssetInventoryReconcilePreview;
let assignmentAvailable: boolean;
let changed = vi.fn<() => void>();
let closed = vi.fn<() => void>();

vi.mock('../lib/SessionProvider', () => ({
  useSession: () => ({ api, session: { userId: ownerId, roles: state.roles } }),
}));
vi.mock('../features/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({ role: state.role, preview: state.preview, go: state.go }),
}));
vi.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void) => useEffect(callback, [callback]),
  usePreventRemove: () => () => {},
}));
vi.mock('../lib/toast', () => ({
  conciseMessage: (value: string) => value,
  showSuccess: vi.fn(),
  showError: vi.fn(),
  clearToasts: vi.fn(),
}));
type Children = { children?: React.ReactNode };
vi.mock('react-native-paper', () => ({
  Text: ({ children, accessibilityRole }: Children & { accessibilityRole?: string }) => (
    <span role={accessibilityRole}>{children}</span>
  ),
  Checkbox: {
    Item: ({
      label,
      status,
      disabled,
      onPress,
    }: {
      label: string;
      status: string;
      disabled?: boolean;
      onPress: () => void;
    }) => (
      <label>
        <input
          type="checkbox"
          checked={status === 'checked'}
          disabled={disabled}
          onChange={onPress}
        />
        {label}
      </label>
    ),
  },
  Button: () => null,
  Dialog: () => null,
  Portal: ({ children }: Children) => children,
  ActivityIndicator: () => <span>Đang tải</span>,
}));
vi.mock('../components/WorkspaceKit', () => ({
  Action: ({
    children,
    disabled,
    onPress,
  }: Children & { disabled?: boolean; onPress: () => void }) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
  Box: ({ children }: Children) => <section>{children}</section>,
  Row: ({ children }: Children) => <div>{children}</div>,
  Heading: ({ title }: { title: string }) => <h2>{title}</h2>,
  Pill: ({ children }: Children) => <span>{children}</span>,
  ui: {},
}));
vi.mock('../components/WorkflowControls', () => ({
  Input: ({
    label,
    value,
    disabled,
    onChange,
  }: {
    label: string;
    value: string;
    disabled?: boolean;
    onChange: (value: string) => void;
  }) => (
    <input
      aria-label={label}
      disabled={disabled}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
  ChoiceField: ({
    label,
    value,
    options,
    disabled,
    onChange,
  }: {
    label: string;
    value: string;
    options: { id: string; label: string }[];
    disabled?: boolean;
    onChange: (value: string) => void;
  }) => (
    <select
      aria-label={label}
      disabled={disabled}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      {options.map((option) => (
        <option key={option.id} value={option.id}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock('../components/IncidentEvidencePicker', () => ({ IncidentEvidencePicker: () => null }));
vi.mock('../screens/LocationAssetHandoverSigning', () => ({
  LocationAssetHandoverSigning: () => <span>Biên bản cần ký</span>,
}));
vi.mock('../features/incidents/IncidentLookupDialog', () => ({
  IncidentLookupDialog: ({
    prefix,
    matches,
    label,
    choose,
  }: {
    prefix: string;
    matches?: (row: Record<string, unknown>) => boolean;
    label: (row: Record<string, unknown>) => string;
    choose: (row: Record<string, unknown>) => void;
  }) => (
    <div role="dialog">
      {state
        .lookup(prefix)
        .filter((row: Record<string, unknown>) => !matches || matches(row))
        .map((row: Record<string, unknown>) => (
          <button key={String(row.id)} onClick={() => choose(row)}>
            {label(row)}
          </button>
        ))}
    </div>
  ),
}));

import { OwnerLocationAssetReview } from '../screens/OwnerLocationAssetReview';
import { ProactiveMaintenanceForm } from '../features/incidents/IncidentActions';

const posts = () => state.request.mock.calls.filter(([, init]) => init?.method === 'POST');
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const confirm = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name }));

beforeEach(() => {
  vi.clearAllMocks();
  state.role = 'Owner';
  state.roles = ['Owner'];
  state.preview = false;
  api = { request: state.request, queryCache: new QueryCache() };
  scope = {
    taskId,
    version: task.version,
    currentCount: 0,
    ownerConfirmedCount: 2,
    removedCount: 0,
    addedCount: 2,
    preservedChecks: 0,
    canApply: true,
    blockedReason: null,
  };
  assignmentAvailable = true;
  changed = vi.fn<() => void>();
  closed = vi.fn<() => void>();
  state.request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === inventoryRoot)
      return {
        taskId,
        locationId,
        assignmentId: staffId,
        status: task.status,
        version: task.version,
        totalCount: 0,
        checkedCount: 0,
        items: [],
        pendingOwnerRooms: ['101'],
        pendingOwnerCommonAssets: false,
      };
    if (path === inventoryRoot + '/reconcile-preview') return scope;
    if (path.endsWith('/location-asset-handover')) throw new MobileApiError(404);
    if (path === inventoryRoot + '/reconcile' && init?.method === 'POST')
      return { taskId, version: 6 };
    if (path === '/api/v1/work-orders/assignment?locationId=' + locationId)
      return {
        available: assignmentAvailable,
        staffId: assignmentAvailable ? staffId : null,
      };
    if (path === '/api/v1/work-orders' && init?.method === 'POST')
      return { workOrderId: taskId, incidentId: null };
    throw new Error('Unexpected API request: ' + path);
  });
  state.lookup.mockImplementation((prefix: string) => {
    if (prefix === '/api/v1/locations?')
      return [
        { id: locationId, name: 'Cơ sở A', isActive: true },
        { id: staffId, name: 'Cơ sở đóng', isActive: false },
      ];
    if (prefix.startsWith('/api/v1/rooms?'))
      return [
        { id: roomId, roomNumber: '101', locationId },
        { id: staffId, roomNumber: '999', locationId: ownerId },
      ];
    if (prefix.startsWith('/api/v1/assets?'))
      return [
        { id: assetId, name: 'Quạt', roomId, locationId, status: 'Active', commonArea: null },
        {
          id: staffId,
          name: 'Tài sản đã loại',
          roomId,
          locationId,
          status: 'Retired',
          commonArea: null,
        },
      ];
    return [];
  });
});
afterEach(() => {
  cleanup();
  api.queryCache.dispose();
});

const pendingTask = { ...task, status: 'PendingVerification' as const };
const reportPath = '/api/v1/operational-tasks/' + taskId + '/location-asset-handover';
function submittedInventory(location = locationId) {
  const observation = {
    id: assetId,
    roomId,
    roomNumber: '101',
    name: 'Quạt',
    quantity: 2,
    verifiedQuantity: 1,
    condition: 'Missing',
    checked: true,
    inherited: false,
    incidentId: roomId,
    incidentStatus: 'InProgress',
    note: 'Thiếu một quạt',
  };
  return {
    taskId,
    locationId: location,
    assignmentId: staffId,
    status: 'PendingVerification',
    version: task.version,
    totalCount: 1,
    checkedCount: 1,
    items: [observation],
  };
}

it('requires reviewed current inventory and exception decision, then creates the Owner signing report once', async () => {
  const inventory = submittedInventory();
  const approved = {
    taskId,
    locationId,
    taskVersion: task.version,
    status: 'PendingOwnerSignature',
    revision: 1,
    approvedBy: ownerId,
    staffId,
  };
  let report: typeof approved | null = null;
  state.request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === inventoryRoot) return inventory;
    if (path === reportPath) {
      if (!report) throw new MobileApiError(404);
      return report;
    }
    if (path === reportPath + '/approve' && init?.method === 'POST') return (report = approved);
    throw new Error(path);
  });
  render(<OwnerLocationAssetReview task={pendingTask} onChanged={changed} />);
  await screen.findByText('Duyệt kiểm kê và lập biên bản');
  confirm('Tôi đã đối chiếu kết quả kiểm kê');
  expect(button('Duyệt và lập biên bản').disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Quyết định ngoại lệ'), {
    target: { value: 'Đã rõ' },
  });
  expect(button('Duyệt và lập biên bản').disabled).toBe(true);
  confirm('Tôi đã đối chiếu kết quả kiểm kê');
  fireEvent.click(button('Duyệt và lập biên bản'));
  await screen.findByText('Đã duyệt kiểm kê. Mở bản PDF và ký xác nhận.');
  await screen.findByText('Biên bản cần ký');
  expect(screen.queryByLabelText('Quyết định ngoại lệ')).toBeNull();
  fireEvent.click(screen.getByText('Xem kết quả kiểm kê'));
  expect(screen.getByText('Mở biên bản và ký')).toBeTruthy();
  fireEvent.click(screen.getByText('Mở biên bản và ký'));
  expect(screen.getByText('Biên bản cần ký')).toBeTruthy();
  expect(posts()).toHaveLength(1);
  expect(posts()[0]).toEqual([
    reportPath + '/approve',
    {
      method: 'POST',
      body: JSON.stringify({
        taskVersion: task.version,
        exceptionDecision: 'Đã rõ',
      }),
    },
  ]);
  expect(changed).toHaveBeenCalledOnce();
});

it('rechecks submitted inventory before approving and refuses a changed observation at the same task version', async () => {
  let inventory = submittedInventory();
  state.request.mockImplementation(async (path: string) => {
    if (path === inventoryRoot) return inventory;
    if (path === reportPath) throw new MobileApiError(404);
    throw new Error(path);
  });
  render(<OwnerLocationAssetReview task={pendingTask} onChanged={changed} />);
  await screen.findByText('Duyệt kiểm kê và lập biên bản');
  fireEvent.change(screen.getByLabelText('Quyết định ngoại lệ'), {
    target: { value: 'Đã kiểm tra sự cố thực tế' },
  });
  confirm('Tôi đã đối chiếu kết quả kiểm kê');
  inventory = {
    ...inventory,
    items: inventory.items.map((item) => ({ ...item, note: 'Kết quả đã thay đổi' })),
  };
  fireEvent.click(button('Duyệt và lập biên bản'));
  await screen.findByText('Kết quả bàn giao đã thay đổi. Hãy tải lại và đối chiếu.');
  expect(posts()).toHaveLength(0);
});

it('requests rework for selected items using the exact task version and never calls generic verify', async () => {
  const inventory = submittedInventory();
  state.request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === inventoryRoot) return inventory;
    if (path === reportPath) throw new MobileApiError(404);
    if (path === reportPath + '/rework' && init?.method === 'POST')
      return { taskId, locationId, version: task.version + 1, status: 'InProgress' };
    throw new Error(path);
  });
  render(<OwnerLocationAssetReview task={pendingTask} onChanged={changed} />);
  await screen.findByLabelText('Kiểm tra lại Quạt');
  confirm('Kiểm tra lại Quạt');
  fireEvent.change(screen.getByLabelText('Lý do kiểm tra lại'), { target: { value: '   ' } });
  expect(button('Gửi yêu cầu kiểm tra lại (1)').disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Lý do kiểm tra lại'), {
    target: { value: 'Thiếu ảnh' },
  });
  fireEvent.click(button('Gửi yêu cầu kiểm tra lại (1)'));
  await screen.findByText('Đã gửi yêu cầu kiểm tra lại cho Staff.');
  expect(posts()).toEqual([
    [
      reportPath + '/rework',
      {
        method: 'POST',
        body: JSON.stringify({
          taskVersion: task.version,
          itemIds: [assetId],
          note: 'Thiếu ảnh',
        }),
      },
    ],
  ]);
});

it('blocks cross-location inventory review and opens initial inventory at the actual blocked task location', async () => {
  state.request.mockImplementation(async (path: string) => {
    if (path === inventoryRoot) return submittedInventory(ownerId);
    if (path === reportPath) throw new MobileApiError(404);
    throw new Error(path);
  });
  const view = render(<OwnerLocationAssetReview task={pendingTask} onChanged={changed} />);
  await screen.findByText('Kết quả kiểm kê không khớp công việc hoặc cơ sở.');
  expect(screen.queryByText('Duyệt và lập biên bản')).toBeNull();
  view.unmount();
  api.queryCache.dispose();
  api = { request: state.request, queryCache: new QueryCache() };
  state.request.mockImplementation(async (path: string) => {
    if (path === inventoryRoot) return { ...submittedInventory(), pendingOwnerRooms: ['101'] };
    if (path === reportPath) throw new MobileApiError(404);
    throw new Error(path);
  });
  render(<OwnerLocationAssetReview task={pendingTask} onChanged={changed} />);
  fireEvent.click(await screen.findByText('Xác nhận kiểm kê ban đầu tại cơ sở'));
  expect(state.go).toHaveBeenCalledWith('owner-inventory', { locationId });
  expect(posts()).toHaveLength(0);
});

it('requires explicit scope confirmation and posts only the current version and confirmation once', async () => {
  render(<OwnerLocationAssetReview task={task} onChanged={changed} />);
  await screen.findByText('Owner đã xác nhận: 2 mục');
  await waitFor(() =>
    expect(
      (
        screen.getByRole('checkbox', {
          name: 'Tôi xác nhận đồng bộ phạm vi kiểm kê',
        }) as HTMLInputElement
      ).disabled,
    ).toBe(false),
  );
  expect(button('Đồng bộ kiểm kê').disabled).toBe(true);
  confirm('Tôi xác nhận đồng bộ phạm vi kiểm kê');
  expect(button('Đồng bộ kiểm kê').disabled).toBe(false);
  fireEvent.click(button('Đồng bộ kiểm kê'));
  fireEvent.click(button('Đồng bộ kiểm kê'));
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
  expect(posts()).toHaveLength(1);
  expect(posts()[0][0]).toBe(inventoryRoot + '/reconcile');
  expect(JSON.parse(posts()[0][1].body)).toEqual({ version: 5, confirmed: true });
  expect(posts()[0][1].headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/i);
});

it('blocks reconciliation for stale preview and Staff-work conflict', async () => {
  scope.version = 4;
  render(<OwnerLocationAssetReview task={task} onChanged={changed} />);
  await screen.findByText('Owner đã xác nhận: 2 mục');
  expect(button('Đồng bộ kiểm kê').disabled).toBe(true);
  scope = {
    ...scope,
    version: 5,
    canApply: false,
    blockedReason: 'location_asset_inventory_staff_work_conflict',
  };
  fireEvent.click(button('Tải lại phạm vi kiểm kê'));
  await screen.findByText('Phạm vi thay đổi xung đột với kết quả Staff đã ghi nhận.');
  expect(screen.queryByRole('button', { name: 'Đồng bộ kiểm kê' })).toBeNull();
  expect(posts()).toHaveLength(0);
});

it('does not expose Owner writes or call Owner endpoints for Staff or preview mode', async () => {
  state.role = 'Staff';
  state.roles = ['Staff'];
  const { rerender } = render(
    <>
      <OwnerLocationAssetReview task={task} onChanged={changed} />
      <ProactiveMaintenanceForm close={closed} />
    </>,
  );
  expect(screen.queryByText('Đồng bộ phạm vi kiểm kê')).toBeNull();
  expect(screen.queryByText('Tạo bảo trì chủ động')).toBeNull();
  state.role = 'Owner';
  state.roles = ['Owner'];
  state.preview = true;
  rerender(
    <>
      <OwnerLocationAssetReview task={task} onChanged={changed} />
      <ProactiveMaintenanceForm close={closed} />
    </>,
  );
  await act(async () => {});
  expect(state.request).not.toHaveBeenCalled();
});

async function fillProactive() {
  fireEvent.click(button('Chọn cơ sở'));
  expect(screen.queryByRole('button', { name: 'Cơ sở đóng' })).toBeNull();
  fireEvent.click(button('Cơ sở A'));
  fireEvent.click(button('Chọn phòng (tùy chọn)'));
  expect(screen.queryByRole('button', { name: '999' })).toBeNull();
  fireEvent.click(button('101'));
  fireEvent.click(button('Chọn tài sản (tùy chọn)'));
  expect(screen.queryByRole('button', { name: 'Tài sản đã loại' })).toBeNull();
  fireEvent.click(button('Quạt'));
  fireEvent.change(screen.getByLabelText('Nội dung bảo trì'), {
    target: { value: 'Thay thế quạt trần' },
  });
  fireEvent.change(screen.getByLabelText('Kết quả yêu cầu'), {
    target: { value: 'Quạt hoạt động tốt' },
  });
  fireEvent.change(screen.getByLabelText('Hạn hoàn thành (dd/MM/yyyy HH:mm)'), {
    target: { value: '01/01/2099 09:30' },
  });
}

it('uses exact proactive DTO and direct-cost decimal string, requires reconfirmation when edits change', async () => {
  render(<ProactiveMaintenanceForm close={closed} />);
  await fillProactive();
  await screen.findByText('Giao cho Staff đang phụ trách cơ sở.');
  expect(button('Tạo và giao việc').disabled).toBe(true);
  confirm('Tôi xác nhận nội dung và giao việc');
  fireEvent.change(screen.getByLabelText('Cách giao việc'), {
    target: { value: 'DirectExecution' },
  });
  fireEvent.change(screen.getByLabelText('Hạn mức chi phí được duyệt (VND)'), {
    target: { value: '999999999999999999' },
  });
  expect(button('Tạo và giao việc').disabled).toBe(true);
  confirm('Tôi xác nhận nội dung và giao việc');
  fireEvent.click(button('Tạo và giao việc'));
  fireEvent.click(button('Tạo và giao việc'));
  await waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
  expect(posts()).toHaveLength(1);
  expect(posts()[0][0]).toBe('/api/v1/work-orders');
  expect(JSON.parse(posts()[0][1].body)).toEqual({
    locationId,
    roomId,
    commonArea: null,
    assetId,
    description: 'Thay thế quạt trần',
    expectedOutcome: 'Quạt hoạt động tốt',
    targetCompletionAt: '2099-01-01T09:30:00+07:00',
    assignmentMode: 'DirectExecution',
    directCostLimit: '999999999999999999',
  });
});

it('blocks creation if responsible Staff is unavailable', async () => {
  assignmentAvailable = false;
  render(<ProactiveMaintenanceForm close={closed} />);
  await fillProactive();
  await screen.findByText('Cơ sở chưa có Staff đủ điều kiện.');
  expect(button('Tạo và giao việc').disabled).toBe(true);
  expect(posts()).toHaveLength(0);
});

it('retains the proactive command key for explicit retry after an ambiguous failure', async () => {
  const respond = state.request.getMockImplementation()!;
  let fail = true;
  state.request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === '/api/v1/work-orders' && init?.method === 'POST' && fail) {
      fail = false;
      throw new Error('Timeout');
    }
    return respond(path, init);
  });
  render(<ProactiveMaintenanceForm close={closed} />);
  await fillProactive();
  await screen.findByText('Giao cho Staff đang phụ trách cơ sở.');
  confirm('Tôi xác nhận nội dung và giao việc');
  fireEvent.click(button('Tạo và giao việc'));
  await waitFor(() => expect(posts()).toHaveLength(1));
  await waitFor(() =>
    expect(
      (
        screen.getByRole('checkbox', {
          name: 'Tôi xác nhận nội dung và giao việc',
        }) as HTMLInputElement
      ).disabled,
    ).toBe(false),
  );
  expect(button('Tạo và giao việc').disabled).toBe(true);
  confirm('Tôi xác nhận nội dung và giao việc');
  fireEvent.click(button('Tạo và giao việc'));
  await waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
  expect(posts()).toHaveLength(2);
  expect(posts()[0][1].headers['Idempotency-Key']).toBe(posts()[1][1].headers['Idempotency-Key']);
  expect(JSON.parse(posts()[1][1].body)).not.toHaveProperty('directCostLimit');
});
