vi.mock('../features/incidents/IncidentDateTimePicker', () => ({
  IncidentDateTimePicker: () => null,
}));
// @vitest-environment jsdom
import React, { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  WorkspaceHeaderContext,
  type WorkspaceHeaderAction,
} from '../components/WorkspaceHeaderContext';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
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
vi.mock('../features/incidents/IncidentReportFab', () => ({
  IncidentReportFab: ({ onPress }: { onPress: () => void }) => (
    <button aria-label="Báo cáo sự cố mới" onClick={onPress}>
      Báo cáo sự cố mới
    </button>
  ),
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
import { MobileApiError } from '../lib/api';
import { QueryCache } from '../lib/queryCache';
import { incidentText } from '../services/incidents';
import type { Incident, WorkOrder } from '../services/incidents';

const s = vi.hoisted(() => ({
  role: 'Staff',
  platform: 'ios',
  preview: false,
  params: {} as Record<string, string>,
  request: vi.fn(),
  go: vi.fn(),
  success: vi.fn(),
  gallery: vi.fn(),
}));
const actor = '11111111-1111-4111-8111-111111111111';
const api = { request: s.request, queryCache: new QueryCache() };
vi.mock('../lib/SessionProvider', () => ({
  useSession: () => ({
    api,
    session: { userId: '11111111-1111-4111-8111-111111111111', roles: [s.role] },
  }),
}));
vi.mock('../features/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({
    role: s.role,
    preview: s.preview,
    go: s.go,
    staffLocationId: '44444444-4444-4444-8444-444444444444',
    selectStaffLocation: vi.fn(),
    registerExitGuard: vi.fn(() => () => {}),
  }),
}));
vi.mock('expo-router', () => ({
  useFocusEffect: (cb: () => void) => useEffect(cb, [cb]),
  useLocalSearchParams: () => s.params,
  usePreventRemove: () => () => {},
}));
vi.mock('../components/ContextPortal', () => ({
  ContextPortal: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('../lib/toast', () => ({
  conciseMessage: (v: string) => v,
  showError: vi.fn(),
  showSuccess: s.success,
  clearToasts: vi.fn(),
}));
vi.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: s.gallery,
  requestCameraPermissionsAsync: async () => ({ granted: true }),
  launchCameraAsync: async () => ({
    canceled: false,
    assets: [{ uri: 'file:///synthetic.png', mimeType: 'image/png' }],
  }),
}));
vi.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache' } },
  Directory: class {
    create() {}
  },
  File: class {
    uri = 'file:///synthetic.png';
    exists = true;
    create() {}
    write() {}
    delete() {}
    size = 8;
    async bytes() {
      return new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    }
  },
}));
type C = { children?: React.ReactNode };
vi.mock('react-native', () => ({
  StyleSheet: { create: (value: unknown) => value },
  Platform: {
    get OS() {
      return s.platform;
    },
  },
  ScrollView: ({ children }: C) => <div>{children}</div>,
  View: ({ children }: C) => <div>{children}</div>,
  Image: ({
    source,
    accessibilityLabel,
  }: {
    source: { uri: string };
    accessibilityLabel: string;
  }) => <img alt={accessibilityLabel} src={source.uri} />,
  Modal: ({ visible, children }: C & { visible: boolean }) =>
    visible ? <div>{children}</div> : null,
}));
vi.mock('react-native-paper', () => {
  const Button = ({
    children,
    onPress,
    disabled,
    accessibilityLabel,
    accessibilityRole,
    accessibilityState,
  }: C & {
    onPress: () => void;
    disabled: boolean;
    accessibilityLabel: string;
    accessibilityRole?: string;
    accessibilityState?: { selected?: boolean; checked?: boolean };
  }) => (
    <button
      role={accessibilityRole ?? 'button'}
      aria-selected={accessibilityState?.selected}
      aria-checked={accessibilityState?.checked}
      aria-label={accessibilityLabel}
      disabled={disabled}
      onClick={onPress}
    >
      {children}
    </button>
  );
  return {
    MD3LightTheme: { colors: {} },
    configureFonts: () => ({}),
    Icon: () => null,
    TouchableRipple: Button,
    TextInput: ({
      label,
      value,
      onChangeText,
      onBlur,
      disabled,
    }: {
      label: string;
      value: string;
      onChangeText: (v: string) => void;
      onBlur?: () => void;
      disabled?: boolean;
    }) => (
      <textarea
        aria-label={label}
        value={value}
        onChange={(event) => onChangeText(event.target.value)}
        onBlur={onBlur}
        disabled={disabled}
      />
    ),
    Text: ({ children }: C) => <span>{children}</span>,
    Button,
    Portal: ({ children }: C) => <>{children}</>,
    Dialog: Object.assign(
      ({ visible, children }: C & { visible: boolean }) =>
        visible ? <div role="dialog">{children}</div> : null,
      {
        Title: ({ children }: C) => <h3>{children}</h3>,
        Content: ({ children }: C) => <div>{children}</div>,
        Actions: ({ children }: C) => <div>{children}</div>,
      },
    ),
    IconButton: Button,
    ActivityIndicator: () => <span>Đang tải</span>,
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
        disabled: boolean;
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
  };
});
vi.mock('../components/WorkspaceKit', () => ({
  Action: ({ children, onPress, disabled }: C & { onPress: () => void; disabled: boolean }) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
  Row: ({ children }: C) => {
    const textNodes = React.Children.toArray(children).filter((child) => typeof child === 'string');
    if (textNodes.length) throw new Error(`Unexpected text node: ${JSON.stringify(textNodes)}`);
    return <div>{children}</div>;
  },
  Box: ({ children }: C) => {
    const childSummary = React.Children.toArray(children).map((child, index) =>
      typeof child === 'string'
        ? `${index}:string(${JSON.stringify(child)})`
        : React.isValidElement(child)
          ? `${index}:${typeof child.type === 'string' ? child.type : child.type.name || 'component'}`
          : `${index}:${typeof child}`,
    );
    if (childSummary.some((entry) => entry.includes(':string(')))
      throw new Error(`Unexpected text node in Box children: ${JSON.stringify(childSummary)}`);
    return <section>{children}</section>;
  },
  Heading: ({ title, detail }: { title: string; detail?: string }) => (
    <>
      <h2>{title}</h2>
      {!!detail && <p>{detail}</p>}
    </>
  ),
  Pill: ({ children }: C) => <span>{children}</span>,
  ui: {},
}));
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
    onChange: (v: string) => void;
    disabled: boolean;
  }) => (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">Chọn…</option>
      {options
        .filter((o) => o.id)
        .map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
    </select>
  ),
  Input: ({
    label,
    value,
    onChange,
    disabled,
    multiline,
  }: {
    label: string;
    value: string;
    onChange: (v: string) => void;
    disabled: boolean;
    multiline?: boolean;
  }) =>
    multiline ? (
      <textarea
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    ) : (
      <input
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    ),
}));
vi.mock('../components/CameraCapture', () => ({
  CameraCapture: ({
    label,
    disabled,
    onCapture,
  }: {
    label: string;
    disabled: boolean;
    onCapture: (b: Uint8Array) => Promise<void>;
  }) => (
    <button
      disabled={disabled}
      onClick={() => {
        const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
        void onCapture(bytes).finally(() => bytes.fill(0));
      }}
    >
      {label}
    </button>
  ),
}));

import {
  StaffIncidentReportScreen,
  StaffMaintenanceScreen,
  StaffEmergencyScreen,
} from '../screens/StaffIncidentScreens';
import { IncidentReportForm } from '../features/incidents/IncidentReportForm';
import {
  IncidentDetailScreen,
  IncidentListScreen,
  MaintenanceListScreen,
  MaintenanceDetailScreen,
} from '../features/incidents/IncidentScreens';
import { IncidentActionPanel, incidentActions } from '../features/incidents/IncidentActions';
import { IncidentEvidencePicker } from '../components/IncidentEvidencePicker';
import { EvidenceImage, eventFacts, IncidentTimeline } from '../features/incidents/IncidentUi';

const id = '22222222-2222-4222-8222-222222222222',
  wid = '33333333-3333-4333-8333-333333333333';
const lid = '44444444-4444-4444-8444-444444444444',
  rid = '55555555-5555-4555-8555-555555555555',
  eid = '66666666-6666-4666-8666-666666666666';
const inventoryTaskId = '99999999-9999-4999-8999-999999999999';
const inventoryItemId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
let report: Incident, work: WorkOrder;
const page = <T,>(items: T[]) => ({ items, page: 1, pageSize: 20, totalCount: items.length });
function respond(path: string, init?: RequestInit): unknown {
  if (init?.method === 'POST' || init?.method === 'PUT')
    return { incidentId: id, workOrderId: wid, resourceId: eid };
  if (path.startsWith('/api/v1/locations/')) return { name: 'Cơ sở thử nghiệm' };
  if (path.startsWith('/api/v1/rooms/')) return { roomNumber: 'A101' };
  if (path.startsWith('/api/v1/assets/')) return { name: 'Vòi nước', code: 'DEVICE-TEST' };
  if (path.includes('/reporting-rooms'))
    return page([
      { roomId: rid, roomNumber: 'A101', locationId: lid, locationName: 'Cơ sở thử nghiệm' },
    ]);
  if (path.includes('/reporting-assets')) return page([]);
  if (path === '/api/v1/capture/locations') return [{ id: lid, label: 'Cơ sở thử nghiệm' }];
  if (path.includes('/capture/locations/') && path.endsWith('/rooms'))
    return [{ id: rid, label: 'A101' }];
  if (path === `/api/v1/operational-tasks/${inventoryTaskId}/location-asset-inventory`)
    return {
      taskId: inventoryTaskId,
      locationId: lid,
      assignmentId: wid,
      status: 'InProgress',
      version: 5,
      totalCount: 1,
      checkedCount: 1,
      pendingOwnerRooms: [],
      pendingOwnerCommonAssets: false,
      items: [
        {
          id: inventoryItemId,
          roomId: rid,
          roomNumber: 'A101',
          assetId: eid,
          name: 'Quạt trần',
          quantity: 1,
          commonArea: null,
          checked: true,
          inherited: false,
          condition: 'Damaged',
          note: 'Cánh quạt bị nứt.',
          incidentId: null,
        },
      ],
    };
  if (path.startsWith('/api/v1/assets?')) return { ...page([]), pageSize: 100 };
  if (path.startsWith('/api/v1/staff-location-assignments'))
    return [{ id, staffUserId: actor, startDate: '2020-01-01', endDate: '2099-01-01' }];
  if (path === '/api/v1/capture/staff') return [{ id: actor, label: 'Nhân viên thử nghiệm' }];
  if (path.includes('/history?'))
    return page([
      {
        id: eid,
        workOrderId: wid,
        action: 'progress',
        note: 'Đã kiểm tra thực tế',
        occurredAt: '2026-11-06T01:00:00Z',
        actorId: 'PRIVATE-ACTOR',
        dataJson: '{"Vendor":"PRIVATE-VENDOR","ActualCost":999999}',
      },
    ]);
  if (path === `/api/v1/incidents/${id}/progress`)
    return {
      currentStep: 'Đang xử lý',
      events: [{ message: 'Đã kiểm tra thực tế', occurredAt: '2026-11-06T01:00:00Z' }],
    };
  if (
    path.endsWith('/evidence') ||
    path.endsWith('/expenses') ||
    path.endsWith('/emergency-actions')
  )
    return [];
  if (path.includes('/maintenance-history?')) return page([]);
  if (path.startsWith('/api/v1/work-orders?')) return page([work]);
  if (path === '/api/v1/work-orders/' + wid) return { ...work };
  if (path.startsWith('/api/v1/incidents?')) return page([report]);
  if (path === '/api/v1/incidents/' + id) return { ...report };
  throw new Error('Unexpected endpoint: ' + path);
}
beforeEach(() => {
  s.platform = 'ios';
  api.queryCache.dispose();
  api.queryCache = new QueryCache();
  vi.clearAllMocks();
  s.role = 'Staff';
  s.preview = false;
  s.params = {};
  report = {
    id,
    code: 'INC-SYNTHETIC',
    locationId: lid,
    roomId: rid,
    commonArea: null,
    assetId: null,
    roomNumber: 'P.101',
    locationName: 'Cơ sở thử nghiệm',
    assetName: 'Bóng đèn',
    description: 'Ống nước bị vỡ trong phòng',
    severity: 'Normal',
    status: 'Submitted',
    type: 'Thiếu đồ',
    category: 'Bàn học',
    acknowledgedAt: null,
    resolutionNote: null,
    version: 4,
    createdAt: '2026-11-06T01:00:00Z',
    staffAvailable: true,
    escalationEnabled: false,
  };
  work = {
    id: wid,
    incidentId: id,
    locationId: lid,
    roomId: rid,
    assetId: null,
    assignedStaffId: actor,
    expectedOutcome: 'Khắc phục rò nước',
    targetCompletionAt: '2099-11-06T08:00:00Z',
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
    version: 7,
  };
  s.request.mockImplementation(async (path, init) => respond(path, init));
  s.gallery.mockResolvedValue({ canceled: true, assets: null });
});
it('opens a proactive work order and permits Staff actions without an Incident request', async () => {
  s.params = { workOrderId: wid };
  work = {
    ...work,
    incidentId: null,
    source: 'Proactive',
    description: 'Kiểm tra phòng trống tổng hợp',
  };
  render(<MaintenanceDetailScreen />);
  expect(await screen.findByText(/Kiểm tra phòng trống tổng hợp/)).toBeTruthy();
  expect(await screen.findByText('Gửi phương án sửa chữa')).toBeTruthy();
  expect(screen.queryByRole('tab', { name: 'Phương án' })).toBeNull();
  expect(
    s.request.mock.calls.some(([path]) => path === `/api/v1/work-orders/${wid}/evidence`),
  ).toBe(true);
  expect(s.request.mock.calls.some(([path]) => path.includes('/incidents/null'))).toBe(false);
});
it('shows the saved proposal and result of a verified WorkOrder together without mutation controls', async () => {
  s.params = { workOrderId: wid };
  work = {
    ...work,
    status: 'Verified',
    description: 'Kiểm tra bóng đèn',
    inspectionResult: 'Đèn hỏng',
    proposedSolution: 'Thay bóng mới',
    estimatedMinutes: 60,
    estimatedCost: 50000,
    usesMaterials: true,
    proposalVersion: 1,
    planApproved: true,
    approvedAt: '2026-11-26T14:05:00Z',
    result: 'Đã thay bóng',
    actualCost: 100000,
    verifiedAt: '2026-11-26T14:12:00Z',
  };
  render(<MaintenanceDetailScreen />);
  await screen.findByText('Thông tin công việc');
  expect(screen.getByText('Đã thay bóng')).toBeTruthy();
  expect(screen.queryByText(/Chưa ở bước bắt đầu/)).toBeNull();
  expect(screen.queryByRole('tab', { name: 'Phương án' })).toBeNull();
  expect(await screen.findByText('Thay bóng mới')).toBeTruthy();
  expect(screen.getByText('Đèn hỏng')).toBeTruthy();
  expect(screen.getByText('60 phút')).toBeTruthy();
  expect(screen.queryByText('Sử dụng vật tư')).toBeNull();
  expect(screen.getByText('Đã được duyệt')).toBeTruthy();
  expect(screen.getByText('Đã thay bóng')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Gửi phương án sửa chữa' })).toBeNull();
  expect(mutations()).toHaveLength(0);
});
it('shows each WorkOrder as a separate item in the embedded Staff work list', async () => {
  const secondWorkId = '88888888-8888-4888-8888-888888888888';
  s.request.mockImplementation(async (path, init) =>
    path.startsWith('/api/v1/work-orders?')
      ? page([
          work,
          {
            ...work,
            id: secondWorkId,
            incidentId: null,
            source: 'Proactive',
            description: 'Bảo trì máy bơm',
          },
        ])
      : respond(path, init),
  );
  render(<MaintenanceListScreen embedded />);
  await screen.findByText('Bảo trì máy bơm');
  expect(screen.queryByText('Công việc sửa chữa & bảo trì')).toBeNull();
  expect(
    screen.queryByText('Các việc được giao từ báo cáo sự cố hoặc kế hoạch bảo trì chủ động'),
  ).toBeNull();
  expect(screen.queryByText('Tải lại', { exact: true })).toBeNull();
  // Thẻ gọn: cả thẻ là nút mở chi tiết, không còn dòng chữ liên kết riêng.
  expect(screen.getAllByRole('button', { name: 'Xem chi tiết công việc' })).toHaveLength(2);
  expect(screen.getByText('Bảo trì chủ động')).toBeTruthy();
  fireEvent.click(screen.getAllByRole('button', { name: 'Xem chi tiết công việc' })[0]!);
  expect(s.go).toHaveBeenCalledWith('maintenance-detail', {
    workOrderId: wid,
    returnTo: 'work-orders',
  });
});
it('retains the controlled maintenance queue page and resets it on filter change', async () => {
  const setPage = vi.fn();
  const setStatus = vi.fn();
  render(
    <MaintenanceListScreen
      embedded
      queueState={{ page: 2, status: 'Assigned', setPage, setStatus }}
    />,
  );
  await waitFor(() =>
    expect(
      s.request.mock.calls.some(
        ([path]) =>
          path.startsWith('/api/v1/work-orders?') &&
          path.includes('page=2') &&
          path.includes('workOrderStatus=Assigned'),
      ),
    ).toBe(true),
  );
  fireEvent.change(screen.getByLabelText('Trạng thái sửa chữa / bảo trì'), {
    target: { value: 'Verified' },
  });
  expect(setStatus).toHaveBeenCalledWith('Verified');
  expect(setPage).toHaveBeenCalledWith(1);
});
it('separates WorkOrder information, source incident and progress with authenticated thumbnails', async () => {
  s.platform = 'web';
  s.params = { workOrderId: wid };
  s.request.mockImplementation(async (path, init) => {
    if (path === `/api/v1/work-orders/${wid}/evidence`)
      return [
        {
          id: eid,
          workOrderId: wid,
          activityId: eid,
          kind: 'Completion',
          contentType: 'image/png',
          length: 8,
        },
      ];
    if (path === `/api/v1/work-orders/${wid}/evidence/${eid}?variant=thumbnail`)
      return new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    return respond(path, init);
  });
  render(<MaintenanceDetailScreen />);
  await screen.findByText(/Khắc phục rò nước/);
  expect(screen.queryByRole('tab', { name: 'Ảnh' })).toBeNull();
  expect(screen.queryByRole('tab', { name: 'Lịch sử' })).toBeNull();
  // Staff: Lệnh sửa chữa / Báo cáo gốc / Lịch sử xử lý là các mục thu gọn trên một trang.
  expect(screen.queryByRole('tab', { name: 'Công việc' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Lệnh sửa chữa' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Báo cáo gốc' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Lịch sử xử lý' })).toBeTruthy();
  const image = await screen.findByAltText('Ảnh minh chứng đã tải từ máy chủ');
  expect(image.getAttribute('src')).toMatch(/^blob:/);
  expect(screen.getByText('Đã kiểm tra thực tế')).toBeTruthy();
  expect(screen.queryByText('Ảnh chưa gắn với mốc tiến độ')).toBeNull();
  expect(
    s.request.mock.calls.some(
      ([path]) => path === `/api/v1/work-orders/${wid}/evidence/${eid}?variant=thumbnail`,
    ),
  ).toBe(true);
});
afterEach(() => {
  cleanup();
  api.queryCache.dispose();
});
it.each([
  'fast_repair_started',
  'fast_repair_blocked',
  'direct_execution_fallback',
  'asset_proposed',
  'asset_confirmed',
  'asset_rejected',
  'emergency_response_submitted',
  'emergency_response_confirmed_close',
  'emergency_response_confirmed_repair',
  'emergency_response_rework',
  'EmergencyResponse',
])('translates BF-07 timeline key %s into Vietnamese', (key) => {
  expect(incidentText(key)).not.toBe(key);
});
const actionLabels: Record<string, string> = {
  proposal: 'Gửi phương án sửa chữa',
  submit: 'Gửi kết quả nghiệm thu',
  progress: 'Cập nhật tiến độ',
  'plan-decision': 'Quyết định phương án',
  'emergency-actions': 'Ghi hành động khẩn cấp',
  'emergency-response/submit': 'Gửi kết quả ứng phó khẩn cấp',
  'cost-decision': 'Quyết định chi phí khẩn cấp',
  'emergency-response/decision': 'Quyết định kết quả ứng phó',
  start: 'Bắt đầu sửa chữa',
  acknowledge: 'Tiếp nhận khẩn cấp',
  rework: 'Yêu cầu làm lại',
  verify: 'Nghiệm thu hoàn thành',
};
const choose = (label: string, value: string) => {
  if (label === 'Chọn thao tác') {
    const actionLabel = actionLabels[value];
    if (!actionLabel) throw new Error(`Missing action label for ${value}`);
    const primary = screen.queryByRole('button', { name: actionLabel });
    if (primary) {
      fireEvent.click(primary);
      return;
    }
    const more = screen.queryByRole('button', { name: 'Thao tác khác' });
    if (more) fireEvent.click(more);
    fireEvent.click(screen.getByRole('button', { name: actionLabel }));
    return;
  }
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};
// Staff xác nhận bằng hộp thoại sau khi bấm gửi; Owner vẫn tick ô xác nhận rồi mới gửi.
const confirm = () => {
  const box = screen.queryByRole('checkbox');
  if (box) fireEvent.click(box);
};
const confirmDialog = () => {
  const button = screen.queryByRole('button', { name: 'Xác nhận gửi' });
  if (button && s.role === 'Staff') fireEvent.click(button);
};
const mutations = () =>
  s.request.mock.calls.filter(([, init]) => init?.method === 'POST' || init?.method === 'PUT');
async function photo() {
  fireEvent.click(screen.getByText('Chụp ảnh hiện trường'));
  await screen.findByAltText('Ảnh hiện trường 1');
}

it('submits a Tenant multipart report with UTF-8 description and opens the real ID returned by backend', async () => {
  s.role = 'Tenant';
  render(<IncidentReportForm />);
  await screen.findByText('Phòng A101');
  choose('Mô tả sự cố', 'Vỡ ống');
  fireEvent.click(screen.getByText('Khẩn cấp'));
  fireEvent.click(screen.getByText('Chụp ảnh'));
  await screen.findByAltText('Ảnh hiện trường 1');
  fireEvent.click(screen.getByText('Gửi báo cáo'));
  await waitFor(() => expect(s.go).toHaveBeenCalledWith('incident-detail', { incidentId: id }));
  expect(mutations()).toHaveLength(1);
  const [, init] = mutations()[0];
  expect(init.headers['Content-Type']).toContain('multipart/form-data');
  expect(new TextDecoder().decode(init.body)).toContain('Vỡ ống');
  expect(new TextDecoder().decode(init.body)).not.toContain('name="category"');
});
// Tài sản liên quan là danh sách thẻ chọn (bố cục mới): có đúng một thẻ tài sản đang được chọn.
const checkedAsset = () =>
  screen
    .getAllByRole('radio')
    .filter(
      (item) => !/Trong phòng|Khu vực chung|Thông thường|Khẩn cấp/.test(item.textContent ?? ''),
    )
    .filter((item) => item.getAttribute('aria-checked') === 'true').length === 1;
it('links a newly created incident back to the exact damaged Location inventory item without losing its condition', async () => {
  s.params = {
    inventoryTaskId,
    locationAssetInventoryItemId: inventoryItemId,
    locationId: lid,
    roomId: rid,
    assetId: eid,
    description: 'Kiểm kê: Quạt trần bị hỏng, cánh quạt bị nứt.',
  };
  render(<IncidentReportForm />);
  await screen.findByText(/Cơ sở đang làm việc: Cơ sở thử nghiệm/);
  await waitFor(() => {
    expect((screen.getByLabelText('Phòng') as HTMLSelectElement).value).toBe(rid);
    expect(checkedAsset()).toBe(true);
    expect((screen.getByText('Gửi báo cáo sự cố') as HTMLButtonElement).disabled).toBe(false);
  });
  fireEvent.click(screen.getByText('Gửi báo cáo sự cố'));

  await waitFor(() =>
    expect(s.go).toHaveBeenCalledWith('task-detail', { taskId: inventoryTaskId }),
  );
  const link = s.request.mock.calls.find(
    ([path, init]) =>
      path ===
        `/api/v1/operational-tasks/${inventoryTaskId}/location-asset-inventory/items/${inventoryItemId}` &&
      init?.method === 'PUT',
  );
  expect(link).toBeTruthy();
  expect(JSON.parse(link![1].body)).toEqual({
    version: 5,
    checked: true,
    condition: 'Damaged',
    note: 'Cánh quạt bị nứt.',
    incidentId: id,
  });
  expect(new Headers(link![1].headers).get('Idempotency-Key')).toMatch(/^[a-f\d-]{36}$/i);
});
it('links an Incident to an inherited item without changing its Tenant/Owner baseline', async () => {
  s.params = {
    inventoryTaskId,
    locationAssetInventoryItemId: inventoryItemId,
    locationId: lid,
    roomId: rid,
    assetId: eid,
    inventoryCondition: 'Missing',
    description: 'Inventory check: ceiling fan is missing from room A101.',
  };
  const inventoryPath = `/api/v1/operational-tasks/${inventoryTaskId}/location-asset-inventory`;
  s.request.mockImplementation(async (path, init) => {
    if (path === inventoryPath && !init?.method)
      return {
        taskId: inventoryTaskId,
        locationId: lid,
        assignmentId: wid,
        status: 'InProgress',
        version: 5,
        totalCount: 1,
        checkedCount: 1,
        items: [
          {
            id: inventoryItemId,
            roomId: rid,
            roomNumber: 'A101',
            assetId: eid,
            name: 'Qu?t tr?n',
            quantity: 1,
            commonArea: null,
            checked: true,
            inherited: true,
            sourceHandoverContractId: wid,
            condition: 'Intact',
            note: null,
            incidentId: null,
          },
        ],
      };
    return respond(path, init);
  });
  render(<IncidentReportForm />);
  await waitFor(() =>
    expect((screen.getAllByRole('combobox')[0] as HTMLSelectElement).value).toBe(rid),
  );
  await waitFor(() => expect(checkedAsset()).toBe(true));
  await screen.findByRole('button', { name: /G.*b.*c.*s.*c/ });
  fireEvent.click(screen.getByRole('button', { name: /G.*b.*c.*s.*c/ }));

  await waitFor(() =>
    expect(s.go).toHaveBeenCalledWith('task-detail', { taskId: inventoryTaskId }),
  );
  const link = s.request.mock.calls.find(
    ([path, init]) =>
      path === `${inventoryPath}/items/${inventoryItemId}` && init?.method === 'PUT',
  );
  expect(link).toBeTruthy();
  expect(JSON.parse(link![1].body)).toEqual({
    version: 5,
    checked: true,
    condition: 'Intact',
    note: null,
    incidentId: id,
  });
});

it.each([true, false])(
  'reports a new discrepancy on a previously intact asset only before approval (editable=%s)',
  async (canUpdateObservations) => {
    const oldIncidentId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    s.params = {
      inventoryTaskId,
      locationAssetInventoryItemId: inventoryItemId,
      locationId: lid,
      roomId: rid,
      assetId: eid,
      inventoryCondition: 'Missing',
      inventoryVerifiedQuantity: '0',
      inventoryRecheckIncidentId: oldIncidentId,
      description: 'Kiểm kê lại: tài sản vừa bị thiếu.',
    };
    const inventoryPath = `/api/v1/operational-tasks/${inventoryTaskId}/location-asset-inventory`;
    s.request.mockImplementation(async (path, init) => {
      if (path === inventoryPath && !init?.method) {
        const view = respond(path, init) as { items: Record<string, unknown>[] };
        return {
          ...view,
          status: 'PendingVerification',
          canUpdateObservations,
          items: view.items.map((item) => ({
            ...item,
            condition: 'Intact',
            verifiedQuantity: 1,
            note: 'Oke',
            incidentId: oldIncidentId,
            incidentStatus: 'Resolved',
            incidentRecheckRequired: false,
            recheckedIncidentId: oldIncidentId,
          })),
        };
      }
      return respond(path, init);
    });
    render(<IncidentReportForm />);
    await waitFor(() => {
      expect((screen.getByText('Gửi báo cáo sự cố') as HTMLButtonElement).disabled).toBe(false);
    });
    fireEvent.click(screen.getByText('Gửi báo cáo sự cố'));
    if (!canUpdateObservations) {
      await screen.findByText(/Owner đã duyệt hoặc công việc đã khóa/);
      expect(mutations()).toHaveLength(0);
      return;
    }
    await waitFor(() =>
      expect(s.go).toHaveBeenCalledWith('task-detail', { taskId: inventoryTaskId }),
    );
    const link = s.request.mock.calls.find(
      ([path, init]) =>
        path === `${inventoryPath}/items/${inventoryItemId}` && init?.method === 'PUT',
    );
    expect(link).toBeTruthy();
    expect(JSON.parse(link![1].body)).toMatchObject({
      version: 5,
      checked: true,
      condition: 'Missing',
      verifiedQuantity: 0,
      incidentId: id,
    });
  },
);

it('does not create a report when an old Backend cannot accept the actual quantity', async () => {
  s.params = {
    inventoryTaskId,
    locationAssetInventoryItemId: inventoryItemId,
    locationId: lid,
    roomId: rid,
    assetId: eid,
    inventoryCondition: 'Missing',
    inventoryVerifiedQuantity: '0',
    description: 'Kiểm kê: thiếu quạt trần trong phòng.',
  };
  render(<IncidentReportForm />);
  await waitFor(() =>
    expect((screen.getByText('Gửi báo cáo sự cố') as HTMLButtonElement).disabled).toBe(false),
  );
  fireEvent.click(screen.getByText('Gửi báo cáo sự cố'));
  await screen.findByText(/Máy chủ chưa hỗ trợ số lượng kiểm kê thực tế/);
  expect(mutations()).toHaveLength(0);
});

it('links an existing report with partial missing quantity, retries only the PUT with a fresh key after a changed version', async () => {
  s.params = {
    inventoryTaskId,
    locationAssetInventoryItemId: inventoryItemId,
    locationId: lid,
    roomId: rid,
    assetId: eid,
    inventoryCondition: 'Missing',
    inventoryVerifiedQuantity: '1',
    description: 'Kiểm kê: thiếu hai quạt trần trong phòng.',
  };
  const inventoryPath = `/api/v1/operational-tasks/${inventoryTaskId}/location-asset-inventory`;
  let version = 5;
  let attempts = 0;
  s.request.mockImplementation(async (path, init) => {
    if (path === inventoryPath && !init?.method) {
      const view = (await respond(path, init)) as { items: Record<string, unknown>[] };
      return {
        ...view,
        version,
        items: view.items.map((item) => ({ ...item, quantity: 3, verifiedQuantity: null })),
      };
    }
    if (path === `${inventoryPath}/items/${inventoryItemId}` && init?.method === 'PUT') {
      if (++attempts === 1) {
        version++;
        throw new MobileApiError(409, 'stale_version');
      }
    }
    return respond(path, init);
  });
  render(<IncidentReportForm />);
  await waitFor(() =>
    expect((screen.getByText('Gửi báo cáo sự cố') as HTMLButtonElement).disabled).toBe(false),
  );
  choose('Mã báo cáo đã gửi', id);
  expect((screen.getByText('Gửi báo cáo sự cố') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByText('Liên kết báo cáo đã gửi'));
  await screen.findByText(/Công việc đã thay đổi/);
  fireEvent.click(screen.getByText('Liên kết báo cáo đã gửi'));
  await waitFor(() =>
    expect(s.go).toHaveBeenCalledWith('task-detail', { taskId: inventoryTaskId }),
  );
  expect(mutations()).toHaveLength(2);
  expect(mutations().every(([, init]) => init.method === 'PUT')).toBe(true);
  const [first, second] = mutations().map(([, init]) => init);
  expect(JSON.parse(first.body)).toMatchObject({
    version: 5,
    verifiedQuantity: 1,
    incidentId: id,
    condition: 'Missing',
  });
  expect(JSON.parse(second.body)).toMatchObject({
    version: 6,
    verifiedQuantity: 1,
    incidentId: id,
  });
  expect(new Headers(first.headers).get('Idempotency-Key')).not.toBe(
    new Headers(second.headers).get('Idempotency-Key'),
  );
});

it('locks double submit and reuses the same idempotency key after ambiguous failure, without false success', async () => {
  let reject!: (e: Error) => void;
  s.request.mockImplementation(async (path, init) =>
    init?.method === 'POST'
      ? new Promise((_, r) => {
          reject = r;
        })
      : respond(path, init),
  );
  render(<StaffIncidentReportScreen />);
  await screen.findByText(/Cơ sở đang làm việc:/);
  await screen.findByRole('option', { name: 'A101' });
  choose('Phòng', rid);
  choose('Mô tả sự cố', 'Rò nước');
  const button = screen.getByText('Gửi báo cáo sự cố');
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(s.success).not.toHaveBeenCalled();
  reject(new MobileApiError(0, 'network_unavailable'));
  await screen.findByText(/Kết nối tới máy chủ đang gián đoạn/);
  const key = mutations()[0][1].headers['Idempotency-Key'];
  s.request.mockImplementation(async (path, init) => respond(path, init));
  fireEvent.click(button);
  await waitFor(() => expect(mutations()).toHaveLength(2));
  expect(mutations()[1][1].headers['Idempotency-Key']).toBe(key);
});
it('Tenant detail shows sanitized progress but never requests or exposes WorkOrder finances and actors', async () => {
  s.role = 'Tenant';
  s.params = { incidentId: id };
  render(<IncidentDetailScreen />);
  await screen.findByText('Đã kiểm tra thực tế');
  expect(screen.queryByText(/PRIVATE-VENDOR|PRIVATE-ACTOR|999999/)).toBeNull();
  expect(
    s.request.mock.calls.some(
      ([path]) =>
        path.includes('/work-orders') ||
        path.endsWith('/expenses') ||
        path.endsWith('/emergency-actions') ||
        path.includes('/history?'),
    ),
  ).toBe(false);
});
it.each(['Owner', 'Tenant'])(
  'preserves the separate incident inbox entry from the %s incident feature',
  async (role) => {
    s.role = role;
    render(<IncidentListScreen />);
    await screen.findByText('Ống nước bị vỡ trong phòng');
    fireEvent.click(screen.getByRole('button', { name: 'Thông báo sự cố và bảo trì' }));
    expect(s.go).toHaveBeenCalledWith('incident-inbox');
    expect(s.request.mock.calls.some(([path]) => path.startsWith('/api/v1/notifications'))).toBe(
      false,
    );
  },
);
it('filters real report list by backend status and retains existing invoice adjustment navigation', async () => {
  s.role = 'Tenant';
  render(<IncidentListScreen />);
  await screen.findByText('Ống nước bị vỡ trong phòng');
  // Nhóm "Đã đóng" mở danh sách đã giải quyết; chip con chọn lý do đóng cụ thể.
  fireEvent.click(screen.getByRole('tab', { name: 'Đã đóng' }));
  await waitFor(() =>
    expect(
      s.request.mock.calls.some(
        ([path]) => path.includes('status=Resolved') && path.includes('pageSize=20'),
      ),
    ).toBe(true),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Đã từ chối' }));
  await waitFor(() =>
    expect(
      s.request.mock.calls.some(
        ([path]) => path.includes('status=Rejected') && path.includes('pageSize=20'),
      ),
    ).toBe(true),
  );
  fireEvent.click(screen.getByText('Báo cáo sự cố mới'));
  expect(s.go).toHaveBeenCalledWith('incidents');
  fireEvent.click(screen.getByText('Yêu cầu điều chỉnh hóa đơn'));
  expect(s.go).toHaveBeenCalledWith('invoice', { focus: 'adjustment' });
});
it('presents Staff incident reports as compact mobile cards with clear location, severity, status and asset metadata', async () => {
  report = { ...report, severity: 'Emergency', status: 'InProgress' };
  s.params = { ...s.params, tab: 'reports' };
  render(<IncidentListScreen />);
  await screen.findByText('Phòng P.101');
  expect(screen.getAllByText('Khẩn cấp')).toHaveLength(2);
  expect(screen.getAllByText('Đang xử lý')).toHaveLength(2);
  expect(screen.getByText('Ống nước bị vỡ trong phòng')).toBeTruthy();
  // Staff làm việc tại một cơ sở: thẻ không lặp lại tên cơ sở.
  expect(screen.queryByText('Cơ sở thử nghiệm')).toBeNull();
  expect(screen.getByText('Bóng đèn')).toBeTruthy();
  expect(screen.queryByText('Thiếu đồ')).toBeNull();
  expect(screen.queryByText('Bàn học')).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: 'Đang xử lý' }));
  await waitFor(() =>
    expect(
      s.request.mock.calls.some(
        ([path]) => path.includes('status=InProgress') && path.includes('pageSize=20'),
      ),
    ).toBe(true),
  );
});
it('opens the new Staff incident report from the compact list action', async () => {
  s.params = { ...s.params, tab: 'reports' };
  render(<IncidentListScreen />);
  await screen.findByText('Ống nước bị vỡ trong phòng');
  fireEvent.click(screen.getByRole('button', { name: 'Báo cáo sự cố mới' }));
  expect(s.go).toHaveBeenCalledWith('report-incident');
  expect(screen.getByText('Báo cáo sự cố mới')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Thông báo sự cố và bảo trì' })).toBeNull();
  const requestCount = s.request.mock.calls.length;
  fireEvent.click(screen.getByRole('button', { name: 'Tải lại danh sách báo cáo' }));
  await waitFor(() => expect(s.request.mock.calls.length).toBeGreaterThan(requestCount));
});
it('registers the Staff report title without a duplicate incident inbox bell', async () => {
  const registered: { current: WorkspaceHeaderAction | null } = { current: null };
  const register = (action: WorkspaceHeaderAction) => {
    registered.current = action;
    return () => {
      registered.current = null;
    };
  };
  s.params = { ...s.params, tab: 'reports' };
  render(
    <WorkspaceHeaderContext.Provider value={register}>
      <IncidentListScreen />
    </WorkspaceHeaderContext.Provider>,
  );
  await screen.findByText('Ống nước bị vỡ trong phòng');
  const header = registered.current as WorkspaceHeaderAction | null;
  expect(header?.title).toBe('Sự cố & bảo trì');
  expect(header?.action).toBeUndefined();
  expect(screen.queryByRole('button', { name: 'Thông báo sự cố và bảo trì' })).toBeNull();
});
it('keeps reports in the Staff report inbox even when no WorkOrder has been created', async () => {
  s.role = 'Staff';
  s.params = { ...s.params, tab: 'reports' };
  render(<IncidentListScreen />);
  await screen.findByText('Ống nước bị vỡ trong phòng');
  expect(s.request.mock.calls.some(([path]) => path.includes('/work-orders'))).toBe(false);
});
it.each([
  ['Normal', 'staff-incidents'],
  ['Emergency', 'staff-emergencies'],
] as const)(
  'returns a %s Staff report to its matching report list',
  async (severity, destination) => {
    report = { ...report, severity };
    s.params = { incidentId: id };
    render(<IncidentDetailScreen />);
    await screen.findByText('Ống nước bị vỡ trong phòng');
    fireEvent.click(screen.getByText('Về danh sách báo cáo'));
    expect(s.go).toHaveBeenCalledWith(destination);
  },
);
it('returns Staff from the submitted-report shortcut to the incident report list', async () => {
  render(<StaffIncidentReportScreen />);
  await screen.findByText(/Cơ sở đang làm việc:/);
  fireEvent.click(screen.getByText('Xem báo cáo đã gửi'));
  expect(s.go).toHaveBeenCalledWith('staff-incidents');
});
it('separates Staff incident context and linked WorkOrders and omits duplicate history', async () => {
  s.params = { incidentId: id };
  render(<IncidentDetailScreen />);
  // Báo cáo gốc và lệnh sửa chữa liên quan hiện cùng trang, trong các mục thu gọn riêng.
  expect((await screen.findAllByText('Ống nước bị vỡ trong phòng')).length).toBeGreaterThan(0);
  expect((await screen.findAllByText('Khắc phục rò nước')).length).toBeGreaterThan(0);
  expect(screen.queryByRole('tab', { name: 'Lệnh sửa chữa' })).toBeNull();
  expect(screen.queryByText('Đã kiểm tra thực tế')).toBeNull();
  expect(screen.queryByRole('tab', { name: 'Lịch sử' })).toBeNull();
  expect(
    s.request.mock.calls.some(([path]) => path.startsWith(`/api/v1/incidents/${id}/history`)),
  ).toBe(false);
});
it('returns from a linked WorkOrder to the exact source Incident report', async () => {
  s.params = { workOrderId: wid, returnTo: 'incident-detail', incidentId: id };
  render(<MaintenanceDetailScreen />);
  await screen.findByText(/Kết quả yêu cầu/);
  fireEvent.click(screen.getByText('Về báo cáo sự cố'));
  expect(s.go).toHaveBeenCalledWith('incident-detail', { incidentId: id, tab: 'work' });
});
it('opens a linked WorkOrder with its exact Incident return context', async () => {
  s.params = { incidentId: id };
  render(<IncidentDetailScreen />);
  await screen.findAllByText(/Khắc phục rò nước/);
  fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết lệnh sửa chữa' }));
  expect(s.go).toHaveBeenCalledWith('maintenance-detail', {
    workOrderId: wid,
    returnTo: 'incident-detail',
    incidentId: id,
  });
});
it('returns from an embedded WorkOrder to the Staff work list', async () => {
  s.params = { workOrderId: wid, returnTo: 'work-orders' };
  render(<MaintenanceDetailScreen />);
  await screen.findByText(/Kết quả yêu cầu/);
  fireEvent.click(screen.getByText('Về danh sách công việc'));
  expect(s.go).toHaveBeenCalledWith('work-orders');
});
it('shows Tenant report photos only even if an unexpected internal evidence kind is returned', async () => {
  s.role = 'Tenant';
  s.params = { incidentId: id };
  s.request.mockImplementation(async (path, init) =>
    path.endsWith('/evidence')
      ? ['Report', 'Inspection', 'Completion'].map((kind, index) => ({
          id: `evidence-${index}`,
          workOrderId: null,
          activityId: null,
          kind,
          contentType: 'image/png',
          length: 8,
        }))
      : respond(path, init),
  );
  render(<IncidentDetailScreen />);
  await screen.findByText('Ảnh báo cáo');
  expect(screen.queryByText('Ảnh kiểm tra')).toBeNull();
  expect(screen.queryByText('Ảnh kết quả')).toBeNull();
  expect(screen.getAllByRole('button', { name: 'Tải ảnh minh chứng' })).toHaveLength(1);
  expect(s.request.mock.calls.some(([path]) => /\/evidence\/evidence-[12]$/.test(path))).toBe(
    false,
  );
});
it.each(['Staff', 'Owner'] as const)(
  '%s Incident detail shows only original Report evidence without a WorkOrder link',
  async (role) => {
    s.role = role;
    s.params = { incidentId: id };
    s.request.mockImplementation(async (path, init) => {
      if (path.endsWith('/evidence'))
        return [
          { id: 'report-evidence', workOrderId: null, kind: 'Report' },
          { id: 'linked-report-evidence', workOrderId: wid, kind: 'Report' },
          { id: 'inspection-evidence', workOrderId: wid, kind: 'Inspection' },
          { id: 'completion-evidence', workOrderId: wid, kind: 'Completion' },
        ].map((item) => ({
          activityId: null,
          contentType: 'image/png',
          length: 8,
          ...item,
        }));
      if (path.includes('/evidence/')) return new Promise(() => {});
      return respond(path, init);
    });
    render(<IncidentDetailScreen />);
    await screen.findByText('Ảnh báo cáo');
    expect(screen.queryByText('Ảnh kiểm tra')).toBeNull();
    expect(screen.queryByText('Ảnh kết quả')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Tải ảnh minh chứng' })).toHaveLength(1);
    expect(
      s.request.mock.calls.some(
        ([path]) =>
          path.includes('linked-report-evidence') ||
          path.includes('inspection-evidence') ||
          path.includes('completion-evidence'),
      ),
    ).toBe(false);
  },
);
it('does not render an empty text node in an evidence View while its thumbnail is loading', () => {
  s.request.mockReturnValue(new Promise(() => {}));
  expect(() =>
    render(
      <EvidenceImage
        incidentId={id}
        evidence={{
          id: eid,
          workOrderId: wid,
          activityId: null,
          kind: 'Completion',
          contentType: 'image/png',
          length: 8,
        }}
      />,
    ),
  ).not.toThrow();
  expect(screen.getByText('Ảnh kết quả')).toBeTruthy();
});
it('uploads Inspection evidence then submits the proposal using the WorkOrder version and exact DTO', async () => {
  render(<IncidentActionPanel report={report} work={work} role="Staff" />);
  choose('Chọn thao tác', 'proposal');
  choose('Kết quả kiểm tra', 'Ống cấp nước bị vỡ');
  choose('Phương án sửa chữa', 'Thay đoạn ống');
  expect(screen.getByLabelText('Dự kiến hoàn thành')).toBeTruthy();
  choose('Chi phí dự kiến (VND, tùy chọn)', '150000');
  expect(screen.queryByLabelText('Sử dụng vật tư')).toBeNull();
  await photo();
  confirm();
  fireEvent.click(screen.getByRole('button', { name: 'Gửi phương án sửa chữa' }));
  confirmDialog();
  await waitFor(() => expect(mutations()).toHaveLength(2));
  expect(mutations()[0][0]).toContain(`/incidents/${id}/evidence?kind=2&workOrderId=${wid}`);
  expect(mutations()[1][0]).toBe(`/api/v1/work-orders/${wid}/proposal`);
  expect(JSON.parse(mutations()[1][1].body)).toEqual({
    version: 7,
    inspectionResult: 'Ống cấp nước bị vỡ',
    solution: 'Thay đoạn ống',
    estimatedCompletionAt: expect.stringMatching(/\+07:00$/),
    estimatedCost: 150000,
    evidenceIds: [eid],
  });
});
it('labels Owner decisions explicitly without mislabeling Staff or unknown actors', () => {
  const actions = [
    'plan_approved',
    'plan_rejected',
    'cost_adjustment_approved',
    'cost_adjustment_rejected',
    'verified',
    'rework',
    'asset_confirmed',
    'assigned',
    'reassigned',
  ];
  const entry = (action: string, actorId: string) => ({
    id: action,
    workOrderId: wid,
    action,
    actorId,
    note: '',
    dataJson: null,
    occurredAt: '2026-12-18T07:09:00Z',
  });
  render(
    <IncidentTimeline
      owner={false}
      actorId={actor}
      assignedStaffId={actor}
      items={[
        ...actions.map((action) => entry(action, 'owner-actor')),
        entry('proposal_submitted', actor),
        entry('progress', 'previous-staff'),
      ]}
    />,
  );
  expect(screen.getAllByText('Owner')).toHaveLength(actions.length);
  expect(screen.getByText('Bạn')).toBeTruthy();
  expect(screen.getByText('Người thực hiện')).toBeTruthy();
});
it('requires completion evidence before making any mutation', async () => {
  work.status = 'InProgress';
  render(<IncidentActionPanel report={report} work={work} role="Staff" />);
  choose('Chọn thao tác', 'submit');
  choose('Kết quả sửa chữa', 'Đã sửa và kiểm tra');
  confirm();
  fireEvent.click(screen.getByRole('button', { name: 'Gửi kết quả nghiệm thu' }));
  confirmDialog();
  await screen.findByText(/Cần ít nhất một ảnh kết quả/);
  expect(mutations()).toHaveLength(0);
});
it('keeps separate Staff action drafts and their photos when switching actions', async () => {
  work.status = 'InProgress';
  render(<IncidentActionPanel report={report} work={work} role="Staff" />);
  choose('Chọn thao tác', 'progress');
  choose('Nội dung cập nhật', 'Đã kiểm tra đường ống');
  await photo();
  fireEvent.click(screen.getByRole('button', { name: 'Quay lại chọn thao tác' }));
  expect(screen.queryByRole('button', { name: 'Báo vướng mắc' })).toBeNull();
  choose('Chọn thao tác', 'submit');
  expect((screen.getByLabelText('Kết quả sửa chữa') as HTMLInputElement).value).toBe('');
  choose('Kết quả sửa chữa', 'Đã sửa đường ống');
  fireEvent.click(screen.getByRole('button', { name: 'Quay lại chọn thao tác' }));
  choose('Chọn thao tác', 'progress');
  expect((screen.getByLabelText('Nội dung cập nhật') as HTMLInputElement).value).toBe(
    'Đã kiểm tra đường ống',
  );
  await screen.findByAltText('Ảnh hiện trường 1');
  confirm();
  fireEvent.click(screen.getByRole('button', { name: 'Cập nhật tiến độ' }));
  confirmDialog();
  await waitFor(() => expect(mutations()).toHaveLength(2));
  expect(JSON.parse(mutations()[1][1].body)).toEqual({
    version: 7,
    note: 'Đã kiểm tra đường ống',
    evidenceIds: [eid],
  });
});
it.each(['progress'])(
  'sends authorized Staff %s using real Completion evidence and version',
  async (action) => {
    work.status = 'InProgress';
    render(<IncidentActionPanel report={report} work={work} role="Staff" />);
    choose('Chọn thao tác', action);
    choose('Nội dung cập nhật', 'Đã kiểm tra đường ống');
    await photo();
    confirm();
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Cập nhật tiến độ',
      }),
    );
    confirmDialog();
    await waitFor(() => expect(mutations()).toHaveLength(2));
    expect(mutations()[1][0]).toBe(`/api/v1/work-orders/${wid}/${action}`);
    expect(JSON.parse(mutations()[1][1].body)).toMatchObject({ version: 7, evidenceIds: [eid] });
  },
);
it.each([150000, 200000])(
  'submits Staff completion at the currently approved estimate (%s) without a variance reason',
  async (approvedCost) => {
    work = {
      ...work,
      status: 'InProgress',
      assignmentMode: 'ProposalRequired',
      planApproved: true,
      estimatedCost: 150000,
      effectiveCostLimit: approvedCost,
    };
    render(<IncidentActionPanel report={report} work={work} role="Staff" />);
    choose('Chọn thao tác', 'submit');
    choose('Kết quả sửa chữa', 'Đã thay gioăng và kiểm tra không còn rò nước');
    choose('Chi phí thực tế (VND)', String(approvedCost - 1));
    expect(screen.getByLabelText('Lý do chênh lệch chi phí so với dự toán')).toBeTruthy();
    choose('Lý do chênh lệch chi phí so với dự toán', 'Lý do của bản nháp');
    choose('Chi phí thực tế (VND)', String(approvedCost));
    expect(screen.queryByLabelText('Lý do chênh lệch chi phí so với dự toán')).toBeNull();
    expect(screen.queryByLabelText('Hiện trạng tài sản sau xử lý')).toBeNull();
    expect(screen.queryByLabelText('Trạng thái tài sản sau xử lý')).toBeNull();
    await photo();
    confirm();
    fireEvent.click(screen.getByRole('button', { name: 'Gửi kết quả nghiệm thu' }));
    confirmDialog();
    await waitFor(() => expect(mutations()).toHaveLength(2));
    expect(mutations()[0][0]).toContain(`/incidents/${id}/evidence?kind=3&workOrderId=${wid}`);
    expect(mutations()[1][0]).toBe(`/api/v1/work-orders/${wid}/submit`);
    expect(JSON.parse(mutations()[1][1].body)).toEqual({
      version: 7,
      result: 'Đã thay gioăng và kiểm tra không còn rò nước',
      actualCost: approvedCost,
      costVarianceReason: null,
      assetCondition: null,
      assetStatus: 0,
      evidenceIds: [eid],
    });
  },
);
it.each([
  { approvedCost: 150000, actualCost: 120000 },
  { approvedCost: 200000, actualCost: 150000 },
])(
  'requires a reason when Staff reports a cost different from the current approved estimate (%j)',
  async ({ approvedCost, actualCost }) => {
    work = {
      ...work,
      status: 'InProgress',
      assignmentMode: 'ProposalRequired',
      planApproved: true,
      estimatedCost: 150000,
      effectiveCostLimit: approvedCost,
    };
    render(<IncidentActionPanel report={report} work={work} role="Staff" />);
    choose('Chọn thao tác', 'submit');
    choose('Kết quả sửa chữa', 'Đã hoàn tất sửa chữa');
    choose('Chi phí thực tế (VND)', String(actualCost));
    expect(screen.getByLabelText('Lý do chênh lệch chi phí so với dự toán')).toBeTruthy();
    await photo();
    confirm();
    fireEvent.click(screen.getByRole('button', { name: 'Gửi kết quả nghiệm thu' }));
    confirmDialog();
    await screen.findByText(/Lý do chênh lệch chi phí: cần nhập nội dung/);
    expect(mutations()).toHaveLength(0);

    choose('Lý do chênh lệch chi phí so với dự toán', 'Dùng linh kiện thay thế có giá thấp hơn');
    confirm();
    fireEvent.click(screen.getByRole('button', { name: 'Gửi kết quả nghiệm thu' }));
    confirmDialog();
    await waitFor(() => expect(mutations()).toHaveLength(2));
    expect(JSON.parse(mutations()[1][1].body)).toMatchObject({
      version: 7,
      actualCost,
      costVarianceReason: 'Dùng linh kiện thay thế có giá thấp hơn',
    });
  },
);
it('requires only a status choice when the WorkOrder has a linked asset', async () => {
  work = {
    ...work,
    status: 'InProgress',
    assetId: eid,
    assignmentMode: 'DirectExecution',
    directCostLimit: 200000,
  };
  render(<IncidentActionPanel report={report} work={work} role="Staff" />);
  choose('Chọn thao tác', 'submit');
  choose('Kết quả sửa chữa', 'Đã thay bóng đèn');
  choose('Chi phí thực tế (VND)', '100000');
  expect(screen.queryByLabelText('Hiện trạng tài sản sau xử lý')).toBeNull();
  expect(screen.getByLabelText('Trạng thái tài sản sau xử lý')).toBeTruthy();
  choose('Trạng thái tài sản sau xử lý', '1');
  await photo();
  confirm();
  fireEvent.click(screen.getByRole('button', { name: 'Gửi kết quả nghiệm thu' }));
  confirmDialog();
  await waitFor(() => expect(mutations()).toHaveLength(2));
  expect(JSON.parse(mutations()[1][1].body)).toEqual({
    version: 7,
    result: 'Đã thay bóng đèn',
    actualCost: 100000,
    costVarianceReason: null,
    assetCondition: null,
    assetStatus: 1,
    evidenceIds: [eid],
  });
});
it.each(['PendingApproval', 'PendingVerification'] as const)(
  'Owner has state-gated mobile quick decisions for %s without Staff execution actions',
  (status) => {
    s.role = 'Owner';
    work.status = status;
    render(
      <IncidentActionPanel
        report={report}
        work={work}
        role="Owner"
        verificationReady={status === 'PendingVerification'}
      />,
    );
    expect(
      screen.getByRole('button', {
        name: status === 'PendingApproval' ? 'Quyết định phương án' : 'Nghiệm thu hoàn thành',
      }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Đổi nhân viên' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Bắt đầu sửa chữa' })).toBeNull();
    expect(mutations()).toHaveLength(0);
  },
);
it('refreshes all Owner maintenance detail sections through the shared pull-to-refresh action', async () => {
  s.role = 'Owner';
  s.params = { workOrderId: wid };
  let action: WorkspaceHeaderAction | undefined;
  const register = (value: WorkspaceHeaderAction) => {
    action = value;
    return () => {};
  };
  render(
    <WorkspaceHeaderContext.Provider value={register}>
      <MaintenanceDetailScreen />
    </WorkspaceHeaderContext.Provider>,
  );
  await screen.findByText('Chi tiết lệnh sửa chữa');
  await waitFor(() => expect(action?.disabled).toBe(false));
  const before = s.request.mock.calls.filter(
    ([path]) => path === `/api/v1/work-orders/${wid}`,
  ).length;
  await act(async () => action?.onRefresh());
  await waitFor(() =>
    expect(
      s.request.mock.calls.filter(([path]) => path === `/api/v1/work-orders/${wid}`).length,
    ).toBe(before + 1),
  );
  expect(
    s.request.mock.calls.filter(([path]) => path.endsWith('/evidence')).length,
  ).toBeGreaterThanOrEqual(2);
});
it('refreshes a fresh cached Owner order after another Staff session resubmits', async () => {
  s.role = 'Owner';
  s.params = { workOrderId: wid };
  report.status = 'InProgress';
  work = { ...work, status: 'InProgress', assignmentMode: 'DirectExecution', directCostLimit: 0 };
  const completionActivityId = '88888888-8888-4888-8888-888888888888';
  s.request.mockImplementation(async (path, init) =>
    path === `/api/v1/work-orders/${wid}/evidence`
      ? work.completionActivityId
        ? [
            {
              id: 'completion-evidence',
              workOrderId: wid,
              activityId: completionActivityId,
              kind: 'Completion',
              contentType: 'image/png',
              length: 8,
            },
          ]
        : []
      : respond(path, init),
  );
  let action: WorkspaceHeaderAction | undefined;
  const register = (value: WorkspaceHeaderAction) => {
    action = value;
    return () => {};
  };
  render(
    <WorkspaceHeaderContext.Provider value={register}>
      <MaintenanceDetailScreen />
    </WorkspaceHeaderContext.Provider>,
  );
  await screen.findByText('Chi tiết lệnh sửa chữa');
  await waitFor(() => expect(action?.disabled).toBe(false));
  expect(screen.queryByRole('button', { name: 'Nghiệm thu hoàn thành' })).toBeNull();
  const detailPath = '/api/v1/work-orders/' + wid;
  const before = s.request.mock.calls.filter(([path]) => path === detailPath).length;
  work = {
    ...work,
    status: 'PendingVerification',
    version: 8,
    result: 'Kết quả gửi lại',
    actualCost: 0,
    completionActivityId,
    completionSubmittedAt: '2026-12-16T08:00:00Z',
  };
  await act(async () => action?.onRefresh());
  await screen.findByRole('button', { name: 'Nghiệm thu hoàn thành' });
  expect(screen.getByText(/Kết quả gửi lại/)).toBeTruthy();
  expect(s.request.mock.calls.filter(([path]) => path === detailPath)).toHaveLength(before + 1);
  expect(mutations()).toHaveLength(0);
});

it('sends one confirmed Owner plan decision with the current version and idempotency key', async () => {
  s.role = 'Owner';
  work.status = 'PendingApproval';
  render(<IncidentActionPanel report={report} work={work} role="Owner" />);
  choose('Chọn thao tác', 'plan-decision');
  choose('Quyết định phê duyệt', 'true');
  confirm();
  fireEvent.click(screen.getByRole('button', { name: 'Quyết định phương án' }));
  confirmDialog();
  expect(mutations()).toHaveLength(0);
  expect(screen.getByRole('dialog')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận gửi' }));
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(mutations()[0][0]).toBe(`/api/v1/work-orders/${wid}/plan-decision`);
  expect(JSON.parse(mutations()[0][1].body)).toEqual({
    version: 7,
    approve: true,
    reason: null,
    vendor: null,
  });
  expect(new Headers(mutations()[0][1].headers).get('Idempotency-Key')).toMatch(/^[a-f\d-]{36}$/i);
  expect(s.success).toHaveBeenCalledOnce();
});

it('sends Owner rework as a reason-only command with the current WorkOrder version', async () => {
  s.role = 'Owner';
  work = {
    ...work,
    status: 'PendingVerification',
    assignmentMode: 'DirectExecution',
    directCostLimit: 110000,
    description: 'Sửa đường ống',
  };
  render(<IncidentActionPanel report={report} work={work} role="Owner" />);
  choose('Chọn thao tác', 'rework');
  choose('Lý do yêu cầu làm lại', 'Còn rò');
  expect(screen.queryByLabelText('Nội dung công việc')).toBeNull();
  expect(screen.queryByLabelText('Chi phí tối đa (VND)')).toBeNull();
  confirm();
  fireEvent.click(screen.getByRole('button', { name: 'Yêu cầu làm lại' }));
  confirmDialog();
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận gửi' }));
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(mutations()[0][0]).toBe(`/api/v1/work-orders/${wid}/rework`);
  expect(JSON.parse(mutations()[0][1].body)).toEqual({
    version: 7,
    note: 'Còn rò',
  });
});

it('Owner verification accepts the Staff submission using only the current version', async () => {
  s.role = 'Owner';
  work = {
    ...work,
    status: 'PendingVerification',
    result: 'Đã thay gioăng',
    actualCost: 100000,
    completionSubmittedAt: '2026-12-16T08:00:00Z',
  };
  render(<IncidentActionPanel report={report} work={work} role="Owner" verificationReady />);
  fireEvent.click(screen.getByRole('button', { name: 'Nghiệm thu hoàn thành' }));
  expect(screen.queryByLabelText('Chi phí thực tế (VND, nhập 0 nếu không có)')).toBeNull();
  expect(screen.queryByLabelText('Kết quả xác nhận')).toBeNull();
  expect(screen.queryByLabelText('Trạng thái tài sản sau xử lý')).toBeNull();
  confirm();
  fireEvent.click(screen.getByRole('button', { name: 'Nghiệm thu hoàn thành' }));
  confirmDialog();
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận gửi' }));
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(mutations()[0][0]).toBe(`/api/v1/work-orders/${wid}/verify`);
  expect(JSON.parse(mutations()[0][1].body)).toEqual({ version: 7 });
});

it.each([
  {
    label: 'approved estimate',
    assignmentMode: 'ProposalRequired' as const,
    estimatedCost: 110000,
    directCostLimit: null,
  },
  {
    label: 'direct execution limit',
    assignmentMode: 'DirectExecution' as const,
    estimatedCost: null,
    directCostLimit: 110000,
  },
])('rejects Staff actual cost above the $label before upload', async (limit) => {
  work = {
    ...work,
    status: 'InProgress',
    assignmentMode: limit.assignmentMode,
    estimatedCost: limit.estimatedCost,
    directCostLimit: limit.directCostLimit,
  };
  render(<IncidentActionPanel report={report} work={work} role="Staff" />);
  choose('Chọn thao tác', 'submit');
  choose('Kết quả sửa chữa', 'Đã sửa xong');
  choose('Chi phí thực tế (VND)', '110001');
  await photo();
  confirm();
  fireEvent.click(screen.getByRole('button', { name: 'Gửi kết quả nghiệm thu' }));
  confirmDialog();
  await screen.findByText(/Chi phí thực tế không được vượt hạn mức đã duyệt/);
  expect(mutations()).toHaveLength(0);
});

it('allows Staff to send an increased cost request from a blocked completion without submitting the result', async () => {
  work = { ...work, status: 'InProgress', estimatedCost: 110000, effectiveCostLimit: 110000 };
  render(<IncidentActionPanel report={report} work={work} role="Staff" />);
  choose('Chọn thao tác', 'submit');
  choose('Kết quả sửa chữa', 'Đã sửa xong');
  choose('Chi phí thực tế (VND)', '160000');
  fireEvent.click(screen.getByRole('button', { name: /chi phí vượt hạn mức — đề nghị bổ sung/i }));
  choose('Tổng chi phí đề xuất mới (VND)', '160000');
  choose('Lý do phát sinh', 'Cần thay linh kiện mới');
  confirm();
  fireEvent.click(screen.getByRole('button', { name: 'Đề nghị bổ sung chi phí' }));
  confirmDialog();
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(mutations()[0][0]).toBe(`/api/v1/work-orders/${wid}/cost-adjustments`);
  expect(JSON.parse(mutations()[0][1].body)).toEqual({
    version: 7,
    requestedCost: 160000,
    reason: 'Cần thay linh kiện mới',
    evidenceIds: [],
  });
});

it.each([true, false])('allows Owner to decide a pending cost adjustment (%s)', async (approve) => {
  s.role = 'Owner';
  work = {
    ...work,
    status: 'InProgress',
    effectiveCostLimit: 110000,
    costAdjustments: [
      {
        id: eid,
        previousCost: 110000,
        requestedCost: 160000,
        reason: 'Cần thay linh kiện mới',
        requestedAt: '2026-12-16T08:00:00Z',
        status: 'Pending',
      },
    ],
  };
  render(<IncidentActionPanel report={report} work={work} role="Owner" />);
  fireEvent.click(screen.getByRole('button', { name: 'Duyệt bổ sung chi phí' }));
  choose('Quyết định bổ sung chi phí', String(approve));
  choose('Ý kiến Owner', 'Đã xem báo giá');
  confirm();
  fireEvent.click(screen.getByRole('button', { name: 'Duyệt bổ sung chi phí' }));
  confirmDialog();
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận gửi' }));
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(mutations()[0][0]).toBe(`/api/v1/work-orders/${wid}/cost-adjustments/${eid}/decision`);
  expect(JSON.parse(mutations()[0][1].body)).toEqual({
    version: 7,
    approve,
    reason: 'Đã xem báo giá',
  });
});

it('shows the Staff submission details and both Owner verification decisions on WorkOrder detail', async () => {
  s.role = 'Owner';
  s.params = { workOrderId: wid };
  work = {
    ...work,
    status: 'PendingVerification',
    assetId: eid,
    result: 'Đã thay gioăng và kiểm tra không còn rò',
    actualCost: 120000,
    costVarianceReason: 'Dùng linh kiện thay thế có giá thấp hơn',
    assetConditionAfter: 'Đã thay mới, hoạt động bình thường',
    assetStatusAfter: 'Active',
    completionActivityId: '77777777-7777-4777-8777-777777777777',
    completionSubmittedAt: '2026-12-16T08:00:00Z',
  };
  s.request.mockImplementation(async (path, init) =>
    path === `/api/v1/work-orders/${wid}/evidence`
      ? [
          {
            id: 'completion-evidence',
            workOrderId: wid,
            activityId: work.completionActivityId,
            kind: 'Completion',
            contentType: 'image/png',
            length: 8,
          },
        ]
      : respond(path, init),
  );
  render(<MaintenanceDetailScreen />);
  await screen.findByText('Chi tiết lệnh sửa chữa');
  expect(screen.getByText(/Kết quả Staff đã gửi: Đã thay gioăng/)).toBeTruthy();
  expect(screen.getByText(/Chi phí thực tế Staff gửi: 120\.000/)).toBeTruthy();
  expect(screen.getByText(/Lý do chênh lệch chi phí: Dùng linh kiện/)).toBeTruthy();
  expect(screen.getByText(/Hiện trạng tài sản sau xử lý: Đã thay mới/)).toBeTruthy();
  expect(screen.getByText(/Trạng thái tài sản sau xử lý: Hoạt động/)).toBeTruthy();
  expect(screen.getByText(/Staff gửi kết quả lúc:/)).toBeTruthy();
  await screen.findByRole('button', { name: 'Nghiệm thu hoàn thành' });
  expect(screen.getByRole('button', { name: 'Yêu cầu làm lại' })).toBeTruthy();
  expect(screen.queryByLabelText('Chi phí thực tế (VND, nhập 0 nếu không có)')).toBeNull();
  expect(screen.queryByLabelText('Kết quả xác nhận')).toBeNull();
});

it('shows the Staff completion submission summary in the Staff WorkOrder overview', async () => {
  s.role = 'Staff';
  s.params = { workOrderId: wid };
  work = {
    ...work,
    status: 'PendingVerification',
    assetId: eid,
    result: 'Đã thay vòi nước và thử áp lực',
    actualCost: 95000,
    costVarianceReason: 'Vật tư thực tế thấp hơn dự toán',
    assetConditionAfter: 'Vòi mới, không rò rỉ',
    assetStatusAfter: 'Active',
    completionActivityId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    completionSubmittedAt: '2026-12-16T08:30:00Z',
  };
  render(<MaintenanceDetailScreen />);
  await screen.findByText('Kết quả sửa chữa');
  expect(screen.getByText('Kết quả Staff đã gửi')).toBeTruthy();
  expect(screen.getByText('Đã thay vòi nước và thử áp lực')).toBeTruthy();
  expect(screen.getByText('Chi phí thực tế')).toBeTruthy();
  expect(screen.getByText(/95\.000/)).toBeTruthy();
  expect(screen.getByText('Lý do chênh lệch chi phí')).toBeTruthy();
  expect(screen.getByText('Vật tư thực tế thấp hơn dự toán')).toBeTruthy();
  expect(screen.getByText('Hiện trạng tài sản sau xử lý')).toBeTruthy();
  expect(screen.getByText('Vòi mới, không rò rỉ')).toBeTruthy();
  expect(screen.getByText('Trạng thái tài sản sau xử lý')).toBeTruthy();
  expect(screen.getByText('Hoạt động')).toBeTruthy();
  expect(screen.getByText('Staff gửi kết quả lúc')).toBeTruthy();
});

it('keeps legacy PendingVerification rework available and hides Verify until the new submission fields exist', async () => {
  s.role = 'Owner';
  s.params = { workOrderId: wid };
  const completionActivityId = '99999999-9999-4999-8999-999999999999';
  work = {
    ...work,
    status: 'PendingVerification',
    assetId: eid,
    result: 'Kết quả sửa chữa cũ',
    actualCost: null,
    completionActivityId,
    completionSubmittedAt: null,
    assetConditionAfter: null,
    assetStatusAfter: null,
  };
  s.request.mockImplementation(async (path, init) =>
    path === `/api/v1/work-orders/${wid}/evidence`
      ? [
          {
            id: 'legacy-completion-evidence',
            workOrderId: wid,
            activityId: completionActivityId,
            kind: 'Completion',
            contentType: 'image/png',
            length: 8,
          },
        ]
      : respond(path, init),
  );
  render(<MaintenanceDetailScreen />);
  await screen.findByText(/Bản gửi nghiệm thu chưa đủ dữ liệu để nghiệm thu/);
  expect(screen.getByText(/chi phí thực tế, thời điểm gửi kết quả/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Yêu cầu làm lại' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Nghiệm thu hoàn thành' })).toBeNull();
  choose('Chọn thao tác', 'rework');
  choose('Lý do yêu cầu làm lại', 'Bản gửi cũ thiếu chi phí thực tế');
  confirm();
  fireEvent.click(screen.getByRole('button', { name: 'Yêu cầu làm lại' }));
  confirmDialog();
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận gửi' }));
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(JSON.parse(mutations()[0][1].body)).toEqual({
    version: 7,
    note: 'Bản gửi cũ thiếu chi phí thực tế',
  });
});

it('hides Owner Verify when the Completion photo is not linked to the submit activity', async () => {
  s.role = 'Owner';
  s.params = { workOrderId: wid };
  work = {
    ...work,
    status: 'PendingVerification',
    result: 'Đã hoàn tất sửa chữa',
    actualCost: 100000,
    completionActivityId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    completionSubmittedAt: '2026-12-16T09:00:00Z',
    assetId: null,
    assetConditionAfter: null,
    assetStatusAfter: null,
  };
  s.request.mockImplementation(async (path, init) =>
    path === `/api/v1/work-orders/${wid}/evidence` ? [] : respond(path, init),
  );
  render(<MaintenanceDetailScreen />);
  await screen.findByText(/Còn thiếu: ảnh kết quả/);
  expect(screen.getByRole('button', { name: 'Yêu cầu làm lại' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Nghiệm thu hoàn thành' })).toBeNull();
});

it.each(['Assigned', 'InProgress', 'Verified', 'Cancelled'] as const)(
  'does not expose an Owner quick decision for %s',
  (status) => {
    s.role = 'Owner';
    work.status = status;
    render(<IncidentActionPanel report={report} work={work} role="Owner" />);
    expect(screen.queryByRole('button', { name: 'Quyết định phương án' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Nghiệm thu hoàn thành' })).toBeNull();
    expect(mutations()).toHaveLength(0);
  },
);
it('refreshes the Incident version after uploading Emergency evidence before sending the action', async () => {
  s.role = 'Staff';
  report.severity = 'Emergency';
  report.acknowledgedAt = '2026-11-11T00:00:00Z';
  s.request.mockImplementation(async (path, init) =>
    path === `/api/v1/incidents/${id}` && !init?.method
      ? { ...report, version: 5 }
      : respond(path, init),
  );
  render(<IncidentActionPanel report={report} role="Staff" />);
  choose('Chọn thao tác', 'emergency-actions');
  choose(
    'Biện pháp an toàn đã thực hiện và khó khăn còn gặp phải',
    'Đã khóa van và cô lập khu vực',
  );
  choose('Chi phí đề nghị (VND, tùy chọn)', '50000');
  await photo();
  confirm();
  fireEvent.click(screen.getByRole('button', { name: 'Ghi hành động khẩn cấp' }));
  confirmDialog();
  await waitFor(() => expect(mutations()).toHaveLength(2));
  expect(JSON.parse(mutations()[1][1].body)).toMatchObject({
    version: 5,
    evidenceIds: [eid],
    requestedCost: 50000,
  });
});
it('Staff submits a separate emergency response result with safety state, repair decision and evidence', async () => {
  s.role = 'Staff';
  report.severity = 'Emergency';
  report.status = 'InProgress';
  report.acknowledgedAt = '2026-11-11T00:00:00Z';
  report.emergencyResponseStatus = 'Responding';
  s.request.mockImplementation(async (path, init) =>
    path === `/api/v1/incidents/${id}` && !init?.method
      ? { ...report, version: 5 }
      : respond(path, init),
  );
  render(<IncidentActionPanel report={report} role="Staff" />);
  choose('Chọn thao tác', 'emergency-response/submit');
  choose('Kết quả ứng phó đã thực hiện', 'Đã ngắt');
  choose('Tình trạng an toàn hiện tại', 'TemporarilyContained');
  choose(
    'Nguy cơ còn tồn tại và biện pháp kiểm soát',
    'Đường ống vẫn hỏng, khu vực đang được cô lập.',
  );
  choose('Có cần sửa chữa sau ứng phó không?', 'true');
  await photo();
  confirm();
  fireEvent.click(screen.getByRole('button', { name: 'Gửi kết quả ứng phó khẩn cấp' }));
  confirmDialog();
  await waitFor(() => expect(mutations()).toHaveLength(2));
  expect(mutations()[0][0]).toBe(`/api/v1/incidents/${id}/evidence?kind=5`);
  expect(mutations()[1][0]).toBe(`/api/v1/incidents/${id}/emergency-response/submit`);
  expect(JSON.parse(mutations()[1][1].body)).toMatchObject({
    version: 5,
    result: 'Đã ngắt',
    safetyStatus: 'TemporarilyContained',
    remainingRisk: 'Đường ống vẫn hỏng, khu vực đang được cô lập.',
    repairRequired: true,
    evidenceIds: [eid],
  });
});
it('retains input and shows backend concurrency diagnostics without reporting success', async () => {
  s.role = 'Staff';
  report.severity = 'Emergency';
  report.acknowledgedAt = '2026-11-11T00:00:00Z';
  s.request.mockImplementation(async (path, init) =>
    path.includes('/evidence?') && init?.method === 'POST'
      ? respond(path, init)
      : init?.method === 'POST'
        ? Promise.reject(
            new MobileApiError(409, 'stale_version', path, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
          )
        : respond(path, init),
  );
  render(<IncidentActionPanel report={report} role="Staff" />);
  choose('Chọn thao tác', 'emergency-actions');
  choose('Biện pháp an toàn đã thực hiện và khó khăn còn gặp phải', 'Đã khóa van');
  await photo();
  confirm();
  fireEvent.click(screen.getByRole('button', { name: 'Ghi hành động khẩn cấp' }));
  confirmDialog();
  await screen.findByText(/Dữ liệu đã thay đổi.*aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/);
  expect(s.success).not.toHaveBeenCalled();
  expect(
    screen.getByLabelText('Biện pháp an toàn đã thực hiện và khó khăn còn gặp phải'),
  ).toHaveProperty('value', 'Đã khóa van');
});
it('loads authorized evidence automatically, retries on demand and supports fullscreen preview', async () => {
  s.platform = 'web';
  s.request.mockImplementation(async () => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
  const revoke = vi.spyOn(URL, 'revokeObjectURL');
  const view = render(
    <EvidenceImage
      incidentId={id}
      evidence={{
        id: eid,
        workOrderId: null,
        activityId: null,
        kind: 'Report',
        contentType: 'image/png',
        length: 8,
      }}
    />,
  );
  const first = (await screen.findByAltText('Ảnh minh chứng đã tải từ máy chủ')).getAttribute(
    'src',
  );
  expect(first).toMatch(/^blob:/);
  expect(s.request).toHaveBeenCalledTimes(1);
  expect(s.request).toHaveBeenCalledWith(
    `/api/v1/incidents/${id}/evidence/${eid}?variant=thumbnail`,
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
    'bytes',
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Tải lại ảnh' }));
  await waitFor(() => expect(s.request).toHaveBeenCalledTimes(2));
  const second = (await screen.findByAltText('Ảnh minh chứng đã tải từ máy chủ')).getAttribute(
    'src',
  );
  expect(second).not.toBe(first);
  expect(revoke).toHaveBeenCalledWith(first);
  fireEvent.click(screen.getByRole('button', { name: 'Xem ảnh toàn màn hình' }));
  await waitFor(() =>
    expect(s.request.mock.calls[2][0]).toBe(
      `/api/v1/incidents/${id}/evidence/${eid}?variant=preview`,
    ),
  );
  await waitFor(() =>
    expect(screen.getByAltText('Ảnh minh chứng toàn màn hình').getAttribute('src')).not.toBe(
      second,
    ),
  );
  const preview = screen.getByAltText('Ảnh minh chứng toàn màn hình').getAttribute('src');
  expect(preview).toMatch(/^blob:/);
  fireEvent.click(screen.getByText('Đóng ảnh'));
  expect(revoke).toHaveBeenCalledWith(preview);
  view.unmount();
  expect(revoke).toHaveBeenCalledWith(second);
  revoke.mockRestore();
});
it('handles gallery size and permission errors without discarding the already chosen valid photo', async () => {
  s.gallery.mockResolvedValue({
    canceled: false,
    assets: [{ base64: 'iVBORw0KGgo=', fileSize: 8 }],
  });
  render(<IncidentEvidencePicker />);
  fireEvent.click(screen.getByText('Chọn ảnh từ thư viện'));
  await screen.findByAltText('Ảnh hiện trường 1');
  s.gallery.mockResolvedValue({
    canceled: false,
    assets: [{ base64: 'iVBORw0KGgo=', fileSize: 5_000_001 }],
  });
  fireEvent.click(screen.getByText('Chọn ảnh từ thư viện'));
  await screen.findByText('Ảnh vượt quá 5.000.000 byte.');
  s.gallery.mockRejectedValue(new Error('denied'));
  fireEvent.click(screen.getByText('Chọn ảnh từ thư viện'));
  await screen.findByText(/Không mở được thư viện ảnh/);
  expect(screen.getAllByRole('img')).toHaveLength(1);
});
it('owns the selected camera bytes after CameraCapture clears its temporary buffer', async () => {
  const onChange = vi.fn();
  render(<IncidentEvidencePicker onChange={onChange} />);
  fireEvent.click(screen.getByText('Chụp ảnh hiện trường'));
  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
  await act(async () => {});
  expect(Array.from(onChange.mock.calls[0][0][0].bytes)).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
});
it('does not call live APIs or submit while previewing', () => {
  s.preview = true;
  render(<StaffIncidentReportScreen />);
  expect(s.request).not.toHaveBeenCalled();
  expect((screen.getByText('Gửi báo cáo sự cố') as HTMLButtonElement).disabled).toBe(true);
});
it.each(['Owner', 'Tenant'])('blocks %s at all Staff component boundaries', (role) => {
  s.role = role;
  for (const Component of [
    StaffIncidentReportScreen,
    StaffMaintenanceScreen,
    StaffEmergencyScreen,
  ]) {
    render(<Component />);
    expect(screen.getByText(/không có quyền truy cập chức năng Staff/)).toBeTruthy();
    cleanup();
  }
  expect(s.request).not.toHaveBeenCalled();
});
it('does not offer execution controls for a WorkOrder assigned to another Staff member', async () => {
  s.params = { workOrderId: wid };
  work.assignedStaffId = 'other-staff';
  render(<MaintenanceDetailScreen />);
  await screen.findByText(/Khắc phục rò nước/);
  expect(await screen.findByText(/Lệnh này được phân công cho nhân viên khác/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Gửi phương án sửa chữa' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Bắt đầu sửa chữa' })).toBeNull();
});
it('maps known owner event fields and guards emergency acknowledgements against state/role', () => {
  expect(
    eventFacts('{"input":{"Solution":"Thay ống","EstimatedMinutes":30},"Secret":"hidden"}'),
  ).toEqual([
    { label: 'Phương án', value: 'Thay ống' },
    { label: 'Thời gian dự kiến (phút)', value: '30' },
  ]);
  expect(eventFacts('broken')).toEqual([]);
  expect(incidentActions(report, 'Staff')).toEqual([]);
  expect(incidentActions({ ...report, severity: 'Emergency' }, 'Staff')).toEqual(['acknowledge']);
  expect(
    incidentActions(
      {
        ...report,
        severity: 'Emergency',
        acknowledgedAt: '2026-11-11T00:00:00Z',
        emergencyResponseStatus: null,
      },
      'Staff',
    ),
  ).toEqual(['emergency-actions']);
  expect(
    incidentActions(
      {
        ...report,
        severity: 'Emergency',
        acknowledgedAt: '2026-11-11T00:00:00Z',
        emergencyResponseStatus: 'Responding',
      },
      'Staff',
    ),
  ).toEqual(['emergency-response/submit', 'emergency-actions']);
  expect(
    incidentActions(
      { ...report, severity: 'Emergency', emergencyResponseStatus: 'PendingOwnerConfirmation' },
      'Staff',
    ),
  ).toEqual([]);
  expect(
    incidentActions(
      { ...report, severity: 'Emergency', emergencyResponseStatus: 'Contained' },
      'Staff',
    ),
  ).toEqual([]);
  expect(
    incidentActions(
      { ...report, severity: 'Emergency', emergencyResponseStatus: 'ReworkRequired' },
      'Staff',
    ),
  ).toEqual(['emergency-response/submit', 'emergency-actions']);
  expect(incidentActions({ ...report, status: 'Resolved' }, 'Owner')).toEqual([]);
});

it('re-fetches WorkOrder detail after start instead of applying a local completion state', async () => {
  work.status = 'PendingApproval';
  work.planApproved = true;
  work.canStart = true;
  s.params = { workOrderId: wid };
  s.request.mockImplementation(async (path, init) => {
    if (path === `/api/v1/work-orders/${wid}/start` && init?.method === 'POST') {
      work = { ...work, status: 'InProgress', canStart: false, version: 8 };
      return { incidentId: id, workOrderId: wid, resourceId: null };
    }
    return respond(path, init);
  });
  render(<MaintenanceDetailScreen />);
  await screen.findByRole('button', { name: 'Bắt đầu sửa chữa' });
  expect(screen.queryByRole('checkbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Bắt đầu sửa chữa' }));
  await screen.findByRole('button', { name: 'Gửi kết quả nghiệm thu' });
  expect(
    s.request.mock.calls.filter(([path]) => path === `/api/v1/work-orders/${wid}`).length,
  ).toBeGreaterThanOrEqual(2);
  expect(screen.queryByRole('button', { name: 'Bắt đầu sửa chữa' })).toBeNull();
  expect(mutations()).toHaveLength(1);
  expect(JSON.parse(mutations()[0][1].body)).toEqual({ version: 7 });
});
it('allows direct execution to start without a proposal and displays the authorized cost limit', async () => {
  work = { ...work, assignmentMode: 'DirectExecution', directCostLimit: 50000, canStart: true };
  s.params = { workOrderId: wid };
  render(<MaintenanceDetailScreen />);
  await screen.findByText('Thực hiện trực tiếp');
  expect(screen.queryByRole('tab', { name: 'Phương án' })).toBeNull();
  await screen.findByRole('button', { name: 'Bắt đầu sửa chữa' });
  expect(screen.queryByRole('button', { name: 'Gửi phương án sửa chữa' })).toBeNull();
});
it('locks single-tap Staff start while pending and retries with the same key after failure', async () => {
  work.status = 'PendingApproval';
  work.planApproved = true;
  work.canStart = true;
  let rejectStart: (reason: Error) => void = () => {};
  const pending = new Promise((_, reject) => {
    rejectStart = reject;
  });
  s.request.mockImplementation(async (path, init) => {
    if (path === `/api/v1/work-orders/${wid}/start` && init?.method === 'POST') return pending;
    return respond(path, init);
  });
  render(<IncidentActionPanel report={report} work={work} role="Staff" />);
  const start = screen.getByRole('button', { name: 'Bắt đầu sửa chữa' });
  expect(screen.queryByRole('checkbox')).toBeNull();
  fireEvent.click(start);
  fireEvent.click(start);
  expect(mutations()).toHaveLength(1);
  await act(async () => rejectStart(new Error('Connection failed')));
  await waitFor(() => expect((start as HTMLButtonElement).disabled).toBe(false));
  expect(s.success).not.toHaveBeenCalled();
  s.request.mockImplementation(respond);
  fireEvent.click(start);
  await waitFor(() => expect(mutations()).toHaveLength(2));
  expect(JSON.parse(mutations()[1][1].body)).toEqual({ version: 7 });
  expect(mutations()[1][1].headers['Idempotency-Key']).toBeTruthy();
  expect(mutations()[1][1].headers['Idempotency-Key']).toBe(
    mutations()[0][1].headers['Idempotency-Key'],
  );
});

it.each(['Submitted', 'InProgress'] as const)(
  'Owner receives state-gated emergency actions while status is %s',
  (status) => {
    s.role = 'Owner';
    report.status = status;
    report.severity = 'Emergency';
    render(
      <IncidentActionPanel
        report={report}
        role="Owner"
        emergencyActions={[{ id: eid, activityId: wid, requestedCost: 50000, costApproved: null }]}
        ownerContext={{
          noOpenWork: true,
          emergencyLoaded: true,
          evidenceLoaded: true,
          hasWork: false,
          fetching: false,
        }}
      />,
    );
    expect(screen.queryByText('Thực hiện trên Owner Web')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Phân loại sự cố' })).toBeNull();
    choose('Chọn thao tác', 'cost-decision');
    expect(screen.getByRole('button', { name: 'Quyết định chi phí khẩn cấp' })).toBeTruthy();
    expect(mutations()).toHaveLength(0);
    expect(s.success).not.toHaveBeenCalled();
  },
);
it.each(['true', 'false'])(
  'Owner decides the selected emergency cost (%s) even when another request has the same amount',
  async (approve) => {
    s.role = 'Owner';
    report.severity = 'Emergency';
    const entries = [
      { id: eid, activityId: wid, requestedCost: 50000, costApproved: null },
      { id: rid, activityId: id, requestedCost: 50000, costApproved: null },
      { id: lid, activityId: actor, requestedCost: 50000, costApproved: true },
    ];
    render(
      <IncidentActionPanel
        report={report}
        role="Owner"
        emergencyActions={entries}
        emergencyHistory={[
          {
            id: wid,
            workOrderId: null,
            action: 'emergency_action',
            note: 'Mua van nước',
            occurredAt: report.createdAt,
            actorId: actor,
            dataJson: null,
          },
          {
            id,
            workOrderId: null,
            action: 'emergency_action',
            note: 'Mua ống nước',
            occurredAt: report.createdAt,
            actorId: actor,
            dataJson: null,
          },
        ]}
        ownerContext={{
          noOpenWork: false,
          emergencyLoaded: true,
          evidenceLoaded: true,
          hasWork: true,
          fetching: false,
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Quyết định chi phí khẩn cấp' }));
    expect(screen.getByText(/Khoản 1 .*Mua van nước/)).toBeTruthy();
    expect(screen.getByText(/Khoản 2 .*Mua ống nước/)).toBeTruthy();
    expect(screen.queryByText(/Khoản 3/)).toBeNull();
    choose('Khoản chi phí chờ duyệt', rid);
    choose('Quyết định phê duyệt', approve);
    choose('Lý do quyết định', 'Đã đối chiếu chứng từ của khoản thứ hai');
    confirm();
    fireEvent.click(screen.getByRole('button', { name: 'Quyết định chi phí khẩn cấp' }));
    confirmDialog();
    expect(screen.getByRole('dialog').textContent).toContain('Mua ống nước');
    expect(mutations()).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận gửi' }));
    await waitFor(() => expect(mutations()).toHaveLength(1));
    expect(mutations()[0][0]).toBe(
      `/api/v1/incidents/${id}/emergency-actions/${rid}/cost-decision`,
    );
    expect(JSON.parse(mutations()[0][1].body)).toEqual({
      version: 4,
      approve: approve === 'true',
      reason: 'Đã đối chiếu chứng từ của khoản thứ hai',
    });
    expect(mutations()[0][1].headers['Idempotency-Key']).toMatch(/^[\da-f-]{36}$/i);
    await waitFor(() => expect(s.success).toHaveBeenCalledTimes(1));
  },
);
it('does not offer Owner mutations after an Incident is resolved', () => {
  s.role = 'Owner';
  report.status = 'Resolved';
  render(<IncidentActionPanel report={report} role="Owner" />);
  expect(screen.queryByRole('button', { name: 'Quyết định phương án' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Nghiệm thu hoàn thành' })).toBeNull();
  expect(mutations()).toHaveLength(0);
});
it('Staff emergency acknowledgement uses its authorized endpoint and current report version', async () => {
  report.severity = 'Emergency';
  render(<IncidentActionPanel report={report} role="Staff" />);
  choose('Chọn thao tác', 'acknowledge');
  confirm();
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp nhận khẩn cấp' }));
  confirmDialog();
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(mutations()[0][0]).toBe(`/api/v1/incidents/${id}/acknowledge`);
  expect(JSON.parse(mutations()[0][1].body)).toEqual({ version: 4 });
});

it('Owner edits the global fast repair policy only after confirmation and sends the exact current version', async () => {
  s.role = 'Owner';
  s.request.mockImplementation(async (path, init) => {
    if (path === '/api/v1/work-orders/fast-repair-policy' && !init?.method)
      return {
        version: 3,
        activeCategories: ['Kiểm tra thiết bị'],
        maximumCost: 0,
        materialsAllowed: false,
      };
    return respond(path, init);
  });
  render(<MaintenanceListScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Chính sách sửa nhanh' }));
  await screen.findByText('Phiên bản 3');
  choose('Nhóm sửa nhanh (mỗi dòng một nhóm)', 'Kiểm tra thiết bị\nKhởi động lại');
  expect(
    (screen.getByRole('button', { name: 'Lưu chính sách sửa nhanh' }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  fireEvent.click(
    screen.getByRole('checkbox', { name: 'Tôi xác nhận cập nhật chính sách toàn hệ thống' }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Lưu chính sách sửa nhanh' }));
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(mutations()[0][0]).toBe('/api/v1/work-orders/fast-repair-policy');
  expect(JSON.parse(mutations()[0][1].body)).toEqual({
    version: 3,
    activeCategories: ['Kiểm tra thiết bị', 'Khởi động lại'],
  });
  await waitFor(() => expect(screen.queryByText('Phiên bản 3')).toBeNull());
});

it('Staff cannot open the global policy editor', async () => {
  render(<MaintenanceListScreen />);
  await screen.findByRole('tab', { name: 'Công việc sửa chữa' });
  expect(screen.queryByRole('button', { name: 'Chính sách sửa nhanh' })).toBeNull();
  expect(
    s.request.mock.calls.some(([path]) => path === '/api/v1/work-orders/fast-repair-policy'),
  ).toBe(false);
});

it('Owner reads compensation with exact money and history; invoice and deduction writes remain on Web', async () => {
  s.role = 'Owner';
  s.params = { workOrderId: wid };
  work = { ...work, status: 'Verified', actualCost: 100000, roomId: rid };
  const compensation = {
    id: eid,
    workOrderId: wid,
    contractId: id,
    collectionMethod: 'Deposit',
    status: 'DepositPending',
    amount: '90000',
    actualRepairCost: '100000',
    reason: 'Hư hỏng có bằng chứng',
    invoiceId: null,
    decidedAt: '2026-11-06T01:00:00Z',
    deductedAt: null,
    decidedById: actor,
    version: 2,
  };
  s.request.mockImplementation(async (path, init) => {
    if (path === '/api/v1/work-orders/' + wid + '/compensation') return compensation;
    if (path === '/api/v1/work-orders/' + wid + '/compensation/history')
      return [{ ...compensation, version: 1, reason: 'Quyết định trước đó' }];
    return respond(path, init);
  });
  render(<MaintenanceDetailScreen />);
  await screen.findByText('Chờ khấu trừ khi quyết toán trả phòng');
  expect(screen.getByText(/Mức bồi thường: 90[.\s,]000/)).toBeTruthy();
  expect(screen.getByText('Thực hiện trên Owner Web')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Xem lịch sử quyết định bồi thường' }));
  await screen.findByText('Lý do: Quyết định trước đó');
  expect(screen.queryByRole('button', { name: 'Khấu trừ khi quyết toán' })).toBeNull();
  expect(mutations()).toHaveLength(0);
});

it('does not fetch compensation for Staff even on a verified paid-cost room work order', async () => {
  s.params = { workOrderId: wid };
  work = { ...work, status: 'Verified', actualCost: 100000 };
  render(<MaintenanceDetailScreen />);
  await screen.findByText('Thông tin công việc');
  expect(screen.queryByText('Bồi thường thiệt hại phòng')).toBeNull();
  expect(s.request.mock.calls.some(([path]) => path.includes('/compensation'))).toBe(false);
});

it('filters reassign to active employment and current location assignments and sends exact version', async () => {
  s.role = 'Owner';
  const eligible = {
    userId: eid,
    fullName: 'Staff hợp lệ',
    email: '',
    isActive: true,
    employment: { status: 'Active', startDate: '2020-01-01', endDate: null },
  };
  const inactive = {
    ...eligible,
    userId: rid,
    fullName: 'Staff đã nghỉ',
    employment: { ...eligible.employment, status: 'Terminated' },
  };
  const outside = { ...eligible, userId: lid, fullName: 'Staff khác cơ sở' };
  s.request.mockImplementation(async (path, init) => {
    if (path === '/api/v1/staff?page=1&pageSize=100') return page([eligible, inactive, outside]);
    if (path === '/api/v1/staff-location-assignments?locationId=' + lid)
      return [eid, rid].map((staffUserId) => ({
        staffUserId,
        startDate: '2020-01-01',
        endDate: '2099-01-01',
      }));
    return respond(path, init);
  });
  render(<IncidentActionPanel report={report} work={work} role="Owner" />);
  fireEvent.click(screen.getByRole('button', { name: 'Đổi nhân viên' }));
  await screen.findByRole('option', { name: 'Staff hợp lệ' });
  expect(screen.queryByRole('option', { name: 'Staff đã nghỉ' })).toBeNull();
  expect(screen.queryByRole('option', { name: 'Staff khác cơ sở' })).toBeNull();
  choose('Nhân viên tại cơ sở', eid);
  choose('Lý do quyết định', 'Điều phối lại cho nhân viên hợp lệ');
  confirm();
  fireEvent.click(screen.getByRole('button', { name: 'Đổi nhân viên' }));
  confirmDialog();
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận gửi' }));
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(mutations()[0][0]).toBe('/api/v1/work-orders/' + wid + '/reassign');
  expect(JSON.parse(mutations()[0][1].body)).toEqual({
    version: 7,
    staffId: eid,
    reason: 'Điều phối lại cho nhân viên hợp lệ',
  });
});

it('assigns one eligible responsible Staff with Web-compatible exact decimal limit', async () => {
  s.role = 'Owner';
  s.request.mockImplementation(async (path, init) => {
    if (path === '/api/v1/work-orders/assignment?locationId=' + lid)
      return { staffId: eid, available: true };
    return respond(path, init);
  });
  render(
    <IncidentActionPanel
      report={report}
      role="Owner"
      ownerContext={{
        noOpenWork: true,
        emergencyLoaded: true,
        evidenceLoaded: true,
        hasWork: false,
        fetching: false,
      }}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Giao lệnh sửa chữa' }));
  choose('Nội dung công việc', 'Kiểm tra và sửa đường ống');
  choose('Kết quả yêu cầu', 'Đường ống không còn rò');
  choose('Hạn hoàn thành (dd/MM/yyyy HH:mm)', '01/01/2099 09:30');
  choose('Cách giao việc', 'DirectExecution');
  choose('Hạn mức chi phí được duyệt (VND)', '999999999999999999');
  confirm();
  fireEvent.click(screen.getByRole('button', { name: 'Giao lệnh sửa chữa' }));
  confirmDialog();
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận gửi' }));
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(mutations()[0][0]).toBe('/api/v1/incidents/' + id + '/work-orders');
  expect(JSON.parse(mutations()[0][1].body)).toEqual({
    version: 4,
    description: 'Kiểm tra và sửa đường ống',
    expectedOutcome: 'Đường ống không còn rò',
    targetCompletionAt: '2099-01-01T09:30:00+07:00',
    assignmentMode: 'DirectExecution',
    directCostLimit: '999999999999999999',
  });
});

it('Owner can close a safe contained emergency after its repair order has stopped, using only incident version and reason', async () => {
  s.role = 'Owner';
  report = {
    ...report,
    status: 'InProgress',
    severity: 'Emergency',
    emergencyResponseStatus: 'Contained',
    emergencyResponseDecision: 'ConfirmAndRepair',
    emergencySafetyStatus: 'Safe',
  };
  render(
    <IncidentActionPanel
      report={report}
      role="Owner"
      ownerContext={{
        noOpenWork: true,
        emergencyLoaded: true,
        evidenceLoaded: true,
        hasWork: true,
        fetching: false,
      }}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Thao tác khác' }));
  fireEvent.click(screen.getByRole('button', { name: 'Đóng sự cố' }));
  choose('Lý do quyết định', 'Đã an toàn và không cần tiếp tục sửa chữa');
  confirm();
  fireEvent.click(screen.getByRole('button', { name: 'Đóng sự cố' }));
  confirmDialog();
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận gửi' }));
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(mutations()[0][0]).toBe('/api/v1/incidents/' + id + '/resolve');
  expect(JSON.parse(mutations()[0][1].body)).toEqual({
    version: 4,
    reason: 'Đã an toàn và không cần tiếp tục sửa chữa',
  });
});

it('does not allow rejection, duplicate marking or ordinary close when verified work exists', () => {
  s.role = 'Owner';
  render(
    <IncidentActionPanel
      report={report}
      role="Owner"
      ownerContext={{
        noOpenWork: true,
        emergencyLoaded: true,
        evidenceLoaded: true,
        hasWork: true,
        hasVerifiedWork: true,
        fetching: false,
      }}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Thao tác khác' }));
  expect(screen.queryByRole('button', { name: 'Từ chối báo cáo' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Đánh dấu báo cáo trùng' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Đóng sự cố' })).toBeNull();
});
