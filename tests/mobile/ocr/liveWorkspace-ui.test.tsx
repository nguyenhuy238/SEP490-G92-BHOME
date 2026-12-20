vi.mock('../../../src/mobile/src/features/incidents/IncidentDateTimePicker', () => ({
  IncidentDateTimePicker: () => null,
}));
vi.mock('../../../src/mobile/src/components/IncidentEvidencePicker', () => ({
  IncidentEvidencePicker: () => null,
  incidentPhotoUri: () => '',
}));
vi.mock('../../../src/mobile/src/components/ContextPortal', () => ({
  ContextPortal: ({ children }: { children: unknown }) => children,
}));
vi.mock('../../../src/mobile/src/components/ToastHost', () => ({ ToastHost: () => null }));
vi.mock('../../../src/mobile/src/components/IdentityDateField', () => ({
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
// @vitest-environment jsdom
import React, { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MobileApi, MobileApiError } from '../../../src/mobile/src/lib/api';
import { getToastSnapshot } from '../../../src/mobile/src/lib/toast';
import * as demoCapture from '../../../src/mobile/src/lib/localSamplePhoto';
import type { OperationalTask } from '../../../src/mobile/src/services/operationalTasks';

const mocks = vi.hoisted(() => ({
  role: 'Staff',
  platform: 'ios',
  actor: 'staff',
  api: null as MobileApi | null,
  go: vi.fn(),
  logout: vi.fn(),
  replace: vi.fn(),
  onStateChange: null as ((state: string) => void) | null,
  taskId: '00000000-0000-0000-0000-000000000001',
  invoiceId: undefined as string | undefined,
  historyTab: undefined as string | undefined,
  returnTo: undefined as string | undefined,
  contractId: undefined as string | undefined,
  residentId: undefined as string | undefined,
  setParams: vi.fn(),
  canGoBack: vi.fn(() => false),
  back: vi.fn(),
  copy: vi.fn(),
}));
type Children = { children?: React.ReactNode };
type Button = Children & { onPress: () => void; disabled?: boolean };
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock('../../../src/mobile/node_modules/react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock('expo-router', () => ({
  router: {
    push: vi.fn(),
    replace: mocks.replace,
    setParams: mocks.setParams,
    canGoBack: mocks.canGoBack,
    back: mocks.back,
  },
  useFocusEffect: (callback: () => void) => useEffect(callback, [callback]),
  usePreventRemove: () => () => {},
  useLocalSearchParams: () => ({
    taskId: mocks.taskId,
    invoiceId: mocks.invoiceId,
    historyTab: mocks.historyTab,
    returnTo: mocks.returnTo,
    contractId: mocks.contractId,
    residentId: mocks.residentId,
  }),
}));
vi.mock('expo-crypto', () => ({ randomUUID: () => crypto.randomUUID() }));
vi.mock('expo-clipboard', () => ({ setStringAsync: (...args: unknown[]) => mocks.copy(...args) }));
vi.mock('react-native', () => ({
  useWindowDimensions: () => ({ width: 390, height: 844 }),
  StyleSheet: { create: (s: unknown) => s },
  Platform: {
    get OS() {
      return mocks.platform;
    },
  },
  View: ({ children }: Children) => <div>{children}</div>,
  KeyboardAvoidingView: ({ children }: Children) => <div>{children}</div>,
  ScrollView: ({ children }: Children) => <div>{children}</div>,
  RefreshControl: () => null,
  FlatList: ({
    data,
    renderItem,
    keyExtractor,
    ListHeaderComponent,
    ListEmptyComponent,
    ListFooterComponent,
  }: {
    data: { id: string }[];
    renderItem: (info: { item: { id: string } }) => React.ReactNode;
    keyExtractor: (item: { id: string }) => string;
    ListHeaderComponent: React.ReactNode;
    ListEmptyComponent: React.ReactNode;
    ListFooterComponent: React.ReactNode;
  }) => (
    <div>
      {ListHeaderComponent}
      {data.length
        ? data.map((item) => <div key={keyExtractor(item)}>{renderItem({ item })}</div>)
        : ListEmptyComponent}
      {ListFooterComponent}
    </div>
  ),
  Modal: ({ visible, children }: Children & { visible: boolean }) =>
    visible ? <div role="dialog">{children}</div> : null,
  Image: ({
    source,
    accessibilityLabel,
  }: {
    source?: { uri: string };
    accessibilityLabel?: string;
  }) => <img src={source?.uri} alt={accessibilityLabel ?? 'Ảnh kết quả'} />,
  AppState: {
    addEventListener: (_event: string, listener: (state: string) => void) => {
      mocks.onStateChange = listener;
      return { remove: vi.fn() };
    },
  },
}));
vi.mock('react-native-paper', () => ({
  Portal: Object.assign(({ children }: Children) => <>{children}</>, {
    Host: ({ children }: Children) => <>{children}</>,
  }),
  Dialog: Object.assign(
    ({ visible, children }: Children & { visible: boolean }) =>
      visible ? <div role="dialog">{children}</div> : null,
    {
      Title: ({ children }: Children) => <h2>{children}</h2>,
      Content: ({ children }: Children) => <div>{children}</div>,
      Actions: ({ children }: Children) => <div>{children}</div>,
    },
  ),
  MD3LightTheme: { colors: {} },
  configureFonts: () => ({}),
  Icon: () => null,
  Avatar: { Text: ({ label }: { label: string }) => <span>{label}</span> },
  IconButton: ({
    onPress,
    accessibilityLabel,
    disabled,
    icon,
  }: {
    onPress: () => void;
    accessibilityLabel: string;
    disabled?: boolean;
    icon?: string | (() => React.ReactNode);
  }) => (
    <button onClick={onPress} aria-label={accessibilityLabel} disabled={disabled}>
      {typeof icon === 'function' ? icon() : null}
    </button>
  ),
  ProgressBar: () => null,
  Menu: Object.assign(
    ({ anchor, visible, children }: Children & { anchor: React.ReactNode; visible: boolean }) => (
      <>
        {anchor}
        {visible && children}
      </>
    ),
    {
      Item: ({ title, onPress }: { title: string; onPress: () => void }) => (
        <button onClick={onPress}>{title}</button>
      ),
    },
  ),
  useTheme: () => ({ colors: { surface: '#fff', onSurfaceVariant: '#64748b' } }),
  Button: ({
    children,
    onPress,
    disabled,
  }: {
    children?: React.ReactNode;
    onPress?: () => void;
    disabled?: boolean;
  }) => (
    <button onClick={onPress} disabled={disabled}>
      {children}
    </button>
  ),
  TouchableRipple: ({
    children,
    onPress,
    accessibilityLabel,
    accessibilityState,
    accessibilityRole,
  }: {
    children?: React.ReactNode;
    onPress: () => void;
    accessibilityLabel?: string;
    accessibilityState?: { expanded?: boolean; selected?: boolean };
    accessibilityRole?: string;
  }) => (
    <button
      onClick={onPress}
      aria-label={accessibilityLabel}
      role={accessibilityRole}
      aria-expanded={accessibilityState?.expanded}
      aria-selected={accessibilityState?.selected}
    >
      {children}
    </button>
  ),
  Text: ({
    children,
    accessibilityRole,
    numberOfLines,
  }: Children & { accessibilityRole?: string; numberOfLines?: number }) => (
    <span role={accessibilityRole} data-lines={numberOfLines}>
      {children}
    </span>
  ),
  ActivityIndicator: () => <span>Đang tải dữ liệu</span>,
  TextInput: Object.assign(
    ({
      label,
      value,
      onChangeText,
      disabled,
      secureTextEntry,
      right,
    }: {
      label: string;
      value: string;
      onChangeText: (value: string) => void;
      disabled?: boolean;
      secureTextEntry?: boolean;
      right?: React.ReactNode;
    }) => (
      <div>
        <label>
          {label}
          <input
            type={secureTextEntry ? 'password' : 'text'}
            value={value}
            disabled={disabled}
            onChange={(event) => onChangeText(event.target.value)}
          />
        </label>
        {right}
      </div>
    ),
    {
      Icon: ({
        onPress,
        accessibilityLabel,
        disabled,
      }: {
        onPress: () => void;
        accessibilityLabel: string;
        disabled?: boolean;
      }) => <button aria-label={accessibilityLabel} onClick={onPress} disabled={disabled} />,
    },
  ),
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
}));
vi.mock('../../../src/mobile/src/components/WorkspaceKit', () => ({
  Action: ({ children, onPress, disabled }: Button) => (
    <button onClick={onPress} disabled={disabled}>
      {children}
    </button>
  ),
  Box: ({ children }: Children) => <div>{children}</div>,
  Row: ({ children }: Children) => <div>{children}</div>,
  Heading: ({
    title,
    detail,
    action,
    onPress,
  }: {
    title: string;
    detail?: string;
    action?: string;
    onPress?: () => void;
  }) => (
    <div>
      <h1>{title}</h1>
      {detail && <span>{detail}</span>}
      {action && <button onClick={onPress}>{action}</button>}
    </div>
  ),
  Pill: ({ children }: Children) => <span>{children}</span>,
  Metric: ({ label, value }: { label: string; value: string }) => (
    <span>
      {label}: {value}
    </span>
  ),
  QuickActions: ({ items }: { items: { label: string; onPress: () => void }[] }) => (
    <div>
      {items.map((item) => (
        <button key={item.label} onClick={item.onPress}>
          {item.label}
        </button>
      ))}
    </div>
  ),
  InfoRow: ({ title, onPress }: { title: string; onPress: () => void }) => (
    <button onClick={onPress}>{title}</button>
  ),
  ui: {},
}));
vi.mock('../../../src/mobile/src/components/WorkflowControls', () => ({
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
      <select value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled}>
        <option value="">Chọn</option>
        {options
          .filter((option) => option.id)
          .map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
      </select>
    </label>
  ),
  Input: ({
    label,
    value,
    onChange,
    disabled,
  }: {
    label: string;
    value: string;
    onChange: (value: string) => void;
    disabled?: boolean;
  }) => (
    <label>
      {label}
      <input value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled} />
    </label>
  ),
}));
vi.mock('../../../src/mobile/src/components/CameraCapture', () => ({
  CameraCapture: ({
    label,
    disabled,
    onCapture,
  }: {
    label: string;
    disabled: boolean;
    onCapture: (bytes: Uint8Array<ArrayBuffer>) => Promise<void>;
  }) =>
    [
      'Chụp ảnh',
      'Thêm ảnh minh chứng',
      'Chụp ảnh bằng chứng điều chỉnh',
      'Chụp ảnh minh chứng',
    ].includes(label) ? (
      <button
        disabled={disabled}
        onClick={() => void onCapture(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]))}
      >
        {label}
      </button>
    ) : (
      <span>Camera</span>
    ),
}));
vi.mock('../../../src/mobile/src/lib/SessionProvider', () => ({
  useSession: () => ({
    api: mocks.api,
    logout: mocks.logout,
    session: { roles: [mocks.role], userId: mocks.actor },
  }),
}));
vi.mock('../../../src/mobile/src/features/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({
    role: mocks.role,
    go: mocks.go,
    resetScroll: vi.fn(),
    staffLocationId: id,
    staffLocations: [{ id, label: 'Cơ sở tổng hợp' }],
    staffLocationsLoading: false,
    staffLocationsError: '',
    selectStaffLocation: vi.fn(),
    reloadStaffLocations: vi.fn(),
  }),
}));
import {
  OperationalTaskDetail,
  OperationalTasksScreen,
  TaskWorkForm,
} from '../../../src/mobile/src/screens/OperationalTaskScreens';
import {
  TaskNotificationsScreen,
  TenantHomeScreen,
  MeterTasksScreen,
} from '../../../src/mobile/src/screens/LiveWorkspaceScreens';
import { NotificationsScreen } from '../../../src/mobile/src/screens/NotificationsScreen';
import { TenantDashboard } from '../../../src/mobile/src/features/tenant/dashboard/TenantDashboard';
import { TenantCurrentRentalContext } from '../../../src/mobile/src/features/tenant/room/TenantCurrentRentalContext';
import { TenantFeaturesScreen } from '../../../src/mobile/src/features/tenant/dashboard/TenantFeaturesScreen';
import {
  TenantFeatureDirectory,
  tenantFeatureGroups,
} from '../../../src/mobile/src/components/TenantFeatureDirectory';
import { AccountSecurityScreen } from '../../../src/mobile/src/screens/AccountSecurityScreen';
import { TenantInvoicesScreen } from '../../../src/mobile/src/features/tenant/billing/TenantInvoicesScreen';
import { TenantPaymentPanel } from '../../../src/mobile/src/features/tenant/billing/TenantPaymentPanel';
import { TenantPaymentHistoryScreen } from '../../../src/mobile/src/features/tenant/billing/TenantPaymentHistoryScreen';
import { TenantRoomScreen } from '../../../src/mobile/src/features/tenant/room/TenantRoomScreen';
import { TenantMeterHistoryScreen } from '../../../src/mobile/src/features/tenant/room/TenantMeterHistoryScreen';
import {
  TenantIncidentScreen,
  TenantRequestsScreen,
  TenantResidenceScreen,
} from '../../../src/mobile/src/features/tenant/TenantServiceScreens';
import { ProfileScreen } from '../../../src/mobile/src/screens/ProfileScreen';
import { StaffDebtNoticeScreen } from '../../../src/mobile/src/screens/StaffDebtNoticeScreen';
import { validateIncidentPhoto } from '../../../src/mobile/src/services/incidents';
import {
  positiveAmount,
  sameAmount,
} from '../../../src/mobile/src/features/tenant/billing/paymentPresentation';
import { TenantAdjustmentPanel } from '../../../src/mobile/src/features/tenant/billing/TenantAdjustmentPanel';
import type { Invoice } from '../../../packages/client-core/src/invoices';
import { businessToday } from '../../../packages/client-core/src/contracts';

const id = '00000000-0000-0000-0000-000000000001';
const fileId = '00000000-0000-0000-0000-000000000002';
const page = <T,>(items: T[], totalCount = items.length, pageNumber = 1) => ({
  items,
  page: pageNumber,
  pageSize: 20,
  totalCount,
});
const task: OperationalTask = {
  id,
  locationId: id,
  kind: 'AdHoc',
  title: 'Kiểm tra hành lang',
  requirements: 'Đối chiếu checklist',
  priority: 'Normal',
  dueAt: '2026-11-02T02:00:00Z',
  evidenceRequired: true,
  status: 'InProgress',
  isOverdue: false,
  currentResponsibleStaffUserId: 'staff',
  responsibilityAvailable: true,
  result: null,
  version: 7,
  verifiedAt: null,
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
beforeEach(() => {
  mocks.role = 'Staff';
  mocks.platform = 'ios';
  mocks.actor = 'staff';
  mocks.taskId = id;
  mocks.invoiceId = undefined;
  mocks.historyTab = undefined;
  mocks.returnTo = undefined;
  mocks.contractId = undefined;
  mocks.residentId = undefined;
  mocks.setParams.mockReset();
  mocks.canGoBack.mockReset().mockReturnValue(false);
  mocks.back.mockReset();
  mocks.go.mockClear();
  mocks.logout.mockReset().mockResolvedValue(undefined);
  mocks.replace.mockClear();
  mocks.copy.mockReset().mockResolvedValue(true);
});
afterEach(cleanup);
it('opens a Tenant invoice only after authorized target resolution and read persistence', async () => {
  mocks.role = 'Tenant';
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
    if (String(url).endsWith('/target')) return json({ objectType: 'Invoice', objectId: id });
    if (String(url).endsWith('/unread-count')) return json({ unreadCount: 1 });
    if (init?.method === 'POST') return new Response(null, { status: 204 });
    return json(
      page([
        {
          id,
          category: 'Invoice',
          title: 'Hóa đơn tự động tổng hợp',
          summary: 'Đã phát hành',
          createdAt: '2026-11-02T00:00:00Z',
          readAt: null,
          relatedObjectType: 'Invoice',
          relatedObjectId: id,
          deliveryState: 'Unconfigured',
        },
      ]),
    );
  });
  setApi(fetcher);
  render(<NotificationsScreen />);
  await screen.findByText('Hóa đơn tự động tổng hợp');
  fireEvent.click(screen.getByRole('button', { name: 'Hóa đơn tự động tổng hợp' }));
  await waitFor(() => expect(mocks.go).toHaveBeenCalledWith('invoice', { invoiceId: id }));
  expect(
    fetcher.mock.calls.some(
      ([url, init]) => String(url).endsWith('/read') && init?.method === 'POST',
    ),
  ).toBe(true);
});
it('keeps a notification readable without opening a revoked target', async () => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) =>
    init?.method === 'POST'
      ? new Response(null, { status: 204 })
      : String(url).endsWith('/unread-count')
        ? json({ unreadCount: 1 })
        : String(url).endsWith('/target')
          ? json({}, 404)
          : json(
              page([
                {
                  id,
                  category: 'Task',
                  title: 'Tác vụ tổng hợp',
                  summary: 'Được giao',
                  createdAt: '2026-11-02T00:00:00Z',
                  readAt: null,
                  relatedObjectType: 'OperationalTask',
                  relatedObjectId: id,
                  deliveryState: 'Unconfigured',
                },
              ]),
            ),
  );
  setApi(fetcher);
  render(<NotificationsScreen />);
  await screen.findByText('Tác vụ tổng hợp');
  fireEvent.click(screen.getByRole('button', { name: 'Tác vụ tổng hợp' }));
  await waitFor(() =>
    expect(getToastSnapshot().toast?.message).toMatch(/Hồ sơ không còn khả dụng/),
  );
  expect(mocks.go).not.toHaveBeenCalled();
  expect(fetcher.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true);
});
it('requests periodic tasks scoped to the selected header location without legacy filters', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementation(async (url) =>
      json(String(url).includes('/meter-tasks') ? [] : { items: [], totalCount: 0 }),
    );
  setApi(fetcher);
  render(<MeterTasksScreen />);
  await screen.findByText('Chưa có tác vụ ghi chỉ số được giao');
  expect(screen.queryByLabelText('Cơ sở')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Bộ lọc' })).toBeNull();
  expect(
    fetcher.mock.calls.some(([url]) =>
      String(url).includes(`/api/v1/capture/meter-tasks?page=1&locationId=${id}`),
    ),
  ).toBe(true);
});

it('collects all pages before selecting the latest period and can switch to an earlier one', async () => {
  const sample = {
    meterId: id,
    roomId: id,
    locationId: id,
    location: 'Cơ sở tổng hợp',
    room: '101',
    meterCode: 'E101',
    utilityType: 0,
    decimalPlaces: 2,
    purpose: 1,
    automationPlanId: id,
    readingDate: '2026-11-03',
    billingPeriod: '2026-10-01',
    status: 0,
    previousValue: '100',
  };
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    const path = String(url);
    if (!path.includes('/meter-tasks')) return json({ items: [], totalCount: 0 });
    if (path.includes('page=2'))
      return json([
        {
          ...sample,
          id: 'water-next-page',
          room: '201',
          utilityType: 1,
          meterCode: 'W201',
          billingPeriod: '2026-11-01',
        },
      ]);
    return json(Array.from({ length: 100 }, () => ({ ...sample, id: 'electric' })));
  });
  setApi(fetcher);
  render(<MeterTasksScreen />);
  await screen.findByText('Phòng 201');
  expect(screen.queryByText('Phòng 101')).toBeNull();
  fireEvent.change(screen.getByLabelText('Kỳ ghi chỉ số'), { target: { value: '2026-10-01' } });
  expect(screen.getByText('Phòng 101')).toBeTruthy();
  expect(screen.queryByText('Phòng 201')).toBeNull();
});

it('shows one compact room tile even with mixed utility statuses and hides initial and final tasks', async () => {
  const task = {
    id: 'electric',
    meterId: 'meter-electric',
    roomId: id,
    locationId: id,
    location: 'Cơ sở tổng hợp',
    room: '101',
    meterCode: 'E101',
    utilityType: 0,
    decimalPlaces: 2,
    purpose: 1,
    automationPlanId: id,
    readingDate: '2026-11-04',
    billingPeriod: '2026-11-01',
    status: 0,
    previousValue: '100',
  };
  setApi(
    vi.fn<typeof fetch>().mockImplementation(async (url) =>
      json(
        String(url).includes('/meter-tasks')
          ? [
              task,
              {
                ...task,
                id: 'water',
                utilityType: 1,
                status: 2,
                confirmedReadingId: 'reading-water',
              },
              { ...task, id: 'initial', purpose: 0, room: '102' },
              { ...task, id: 'final', purpose: 2, room: '103' },
            ]
          : { items: [], totalCount: 0 },
      ),
    ),
  );
  render(<MeterTasksScreen />);
  await screen.findByText('Phòng 101');
  expect(screen.getAllByRole('button', { name: /^Phòng / })).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Phòng 101, Chưa ghi' })).toBeTruthy();
  expect(screen.queryByText('Điện')).toBeNull();
  expect(screen.queryByText('Nước')).toBeNull();
  expect(screen.queryByText('Phòng 102')).toBeNull();
  expect(screen.queryByText('Phòng 103')).toBeNull();
});

it('shows real transfer instructions, copies exact amount and removes QR when the shared invoice becomes Paid', async () => {
  mocks.role = 'Tenant';
  mocks.invoiceId = id;
  let settled = false;
  const instructions = {
    invoiceId: id,
    availability: 'Available',
    accountNumber: '000000000000',
    bankIdentifier: '970415',
    accountHolder: 'BHOME SYNTHETIC DEMO',
    outstandingAmount: '100000',
    transferDescription: 'BH00000001',
    qrImageDataUri: 'data:image/png;base64,AA==',
    isDevelopmentDemo: true,
  };
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) =>
    String(url).endsWith('/invoices/' + id)
      ? json({ ...adjustmentInvoice, id })
      : String(url).includes('adjustments')
        ? json(page([]))
        : json(
            String(url).endsWith('/payment')
              ? {
                  invoiceId: id,
                  payableAmount: '100000',
                  paymentStatus: settled ? 'Paid' : 'Unpaid',
                  outstandingAmount: settled ? '0' : '100000',
                  paidAmount: settled ? '100000' : '0',
                  dueDate: '2026-11-01',
                  overdueDays: 0,
                  pendingReview: false,
                  history: settled
                    ? [
                        {
                          id: 'allocation',
                          amount: '100000',
                          paidAt: '2026-11-01T01:00:00Z',
                          paidBy: 'Khách thuê khác trong hóa đơn',
                          verifiedAt: '2026-11-01T02:00:00Z',
                        },
                      ]
                    : [],
                }
              : instructions,
          ),
  );
  setApi(fetcher);
  const { rerender } = render(<TenantPaymentPanel invoiceId={id} />);
  await screen.findByLabelText('Sao chép số tiền');
  expect(screen.queryByText('SePay Test')).toBeNull();
  expect(screen.queryByText('QR thử nghiệm – Không chuyển tiền thật.')).toBeNull();
  fireEvent.click(screen.getByLabelText('Sao chép số tiền'));
  await screen.findByText('Đã sao chép.');
  expect(mocks.copy).toHaveBeenCalledWith('100000', { android: { isSensitive: true } });
  settled = true;
  fireEvent.click(screen.getByRole('button', { name: 'Cập nhật trạng thái' }));
  await screen.findAllByText('Đã thanh toán');
  expect(screen.queryByAltText('QR chuyển khoản hóa đơn')).toBeNull();
  rerender(<TenantInvoicesScreen />);
  fireEvent.click(await screen.findByText('Chi tiết thanh toán'));
  fireEvent.click(await screen.findByText('Khoản thanh toán đã xác minh (1)'));
  await screen.findByText(/Xác minh lúc/);
  expect(screen.queryByText(/Người trả:/)).toBeNull();
  expect(screen.queryByText('Sao chép số tiền')).toBeNull();
  expect(fetcher.mock.calls.every((call) => !call[1]?.method || call[1].method === 'GET')).toBe(
    true,
  );
});

it('Tenant reads persisted invoice consumption and amount without a fake payment state', async () => {
  mocks.role = 'Tenant';
  mocks.actor = 'tenant';
  const invoice = {
    ...adjustmentInvoice,
    id: 'bill',
    roomNumber: 'P101',
    locationName: 'Synthetic',
    billingPeriod: '2026-10-01',
    status: 'Final',
    total: '3119250',
    missingInputs: [],
    dueDate: '2026-11-10',
    lines: [
      {
        id: 'line',
        name: 'Điện tổng hợp',
        category: 'Electricity',
        rateDate: '2026-10-01',
        rate: '3500',
        quantity: '25.5',
        amount: '89250',
        occupiedDays: 0,
        periodDays: 0,
        meterReadingId: 'reading',
        previousReading: '100',
        confirmedReading: '125.5',
      },
    ],
  };
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    const route = String(url);
    if (route.endsWith('/payment'))
      return json({
        invoiceId: 'bill',
        paymentStatus: 'Unpaid',
        payableAmount: '3119250',
        outstandingAmount: '3119250',
        paidAmount: '0',
        dueDate: '2026-11-10',
        overdueDays: 0,
        pendingReview: false,
        history: [],
      });
    if (route.endsWith('/transfer-instructions'))
      return json({ availability: 'ReceivingAccountUnavailable' });
    if (route.includes('/payment-invoices'))
      return json(
        page([
          {
            invoiceId: 'bill',
            paymentStatus: 'Unpaid',
            outstandingAmount: '3119250',
            paidAmount: '0',
            dueDate: '2026-11-10',
            overdueDays: 0,
          },
        ]),
      );
    if (route.includes('/invoice-adjustments') || route.includes('/adjustments?'))
      return json(page([]));
    return json(route.includes('/invoices/bill') ? invoice : page([invoice]));
  });
  setApi(fetcher);
  const view = render(<TenantInvoicesScreen />);
  // The dedicated invoice list displays historical invoices directly.
  fireEvent.click(
    await screen.findByRole('button', { name: 'Xem hóa đơn phòng P101, Kỳ 10/2026' }),
  );
  expect(mocks.go).toHaveBeenCalledWith('invoice', { invoiceId: 'bill' });
  mocks.invoiceId = 'bill';
  view.rerender(<TenantInvoicesScreen />);
  await screen.findByText('Điện tổng hợp');
  expect(screen.queryByText('Chỉ số cũ')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Điện tổng hợp, xem chi tiết' }));
  expect(screen.getByText('25,5 kWh')).toBeTruthy();
  expect(screen.getByText('100 kWh')).toBeTruthy();
  // The server's zero paidAmount may be displayed, but must not imply Paid.
  expect(await screen.findByText('Còn phải thanh toán')).toBeTruthy();
  expect(screen.queryByText(/^Đã thanh toán$/)).toBeNull();
  expect(screen.queryByText('Thanh toán thành công')).toBeNull();
  expect(fetcher.mock.calls.some((call) => String(call[0]).endsWith('/api/v1/invoices/bill'))).toBe(
    true,
  );
});
it('Tenant invoice detail failure removes prior data and offers reload', async () => {
  mocks.role = 'Tenant';
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) =>
    String(url).includes('/invoices?')
      ? json(
          page([
            {
              id: 'bill',
              roomNumber: 'P101',
              locationName: 'Synthetic',
              billingPeriod: '2026-10-01',
              status: 'Draft',
              total: '3000000',
              missingInputs: [],
            },
          ]),
        )
      : String(url).includes('/tenant/settlement-receivables?')
        ? json({ items: [], total: 0 })
        : json({}, 404),
  );
  setApi(fetcher);
  const view = render(<TenantInvoicesScreen />);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Xem hóa đơn phòng P101, Kỳ 10/2026' }),
  );
  expect(mocks.go).toHaveBeenCalledWith('invoice', { invoiceId: 'bill' });
  mocks.invoiceId = 'bill';
  view.rerender(<TenantInvoicesScreen />);
  await screen.findByText(/Tài nguyên không khả dụng/);
  expect(screen.queryByText('Tổng hóa đơn')).toBeNull();
  expect(screen.getByLabelText('Quay lại danh sách hóa đơn')).toBeTruthy();
});
function setApi(fetcher: typeof fetch) {
  mocks.api = new MobileApi(
    'https://api.example.invalid',
    () => 'synthetic-access',
    async () => undefined,
    vi.fn(),
    fetcher,
  );
}
const adjustmentInvoice: Invoice = {
  id: 'bill',
  locationId: id,
  roomId: id,
  locationName: 'Synthetic',
  roomNumber: 'P101',
  billingPeriod: '2026-10-01',
  status: 'Final',
  version: 2,
  total: '100000',
  missingInputs: [],
  dueDate: '2026-11-30',
  scheduledFinalDate: '2026-11-01',
  finalizedAt: '2026-11-01T00:00:00Z',
  representativeTenantUserId: 'tenant',
  lines: [],
};
it.each([false, true])(
  'Tenant uploads private evidence and retries the same adjustment command without inventing success (compact=%s)',
  async (compact) => {
    mocks.role = 'Tenant';
    mocks.actor = 'tenant';
    mocks.platform = 'web';
    let attempts = 0;
    const request = {
      id: 'request',
      invoiceId: 'bill',
      status: 'Pending',
      chargeCode: null,
      submittedAt: '2026-11-01T00:00:00Z',
      reason: 'Sai khoản thuê',
      currentAmount: '100000',
      proposedAmount: '90000',
      decision: null,
      evidence: [],
      financials: null,
    };
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
      const route = String(url);
      if (init?.method === 'PUT') return json({ id: fileId, contentType: 'image/jpeg', length: 4 });
      if (init?.method === 'POST') {
        attempts++;
        return attempts === 1 ? json({}, 503) : json(request);
      }
      if (route.endsWith('/invoice-adjustments/request')) return json(request);
      if (route.includes('/invoice-adjustments?') && attempts === 2) return json(page([request]));
      return json(page([]));
    });
    setApi(fetcher);
    render(<TenantAdjustmentPanel invoice={adjustmentInvoice} compact={compact} />);
    fireEvent.click(screen.getByText('Gửi yêu cầu điều chỉnh'));
    if (compact) expect(screen.getByRole('dialog')).toBeTruthy();
    expect((screen.getByText('Gửi yêu cầu cho Owner') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Lý do yêu cầu điều chỉnh'), {
      target: { value: 'Sai khoản thuê' },
    });
    fireEvent.change(screen.getByLabelText('Giá trị đề xuất (VND, tùy chọn)'), {
      target: { value: '90000' },
    });
    fireEvent.click(screen.getByLabelText('Tôi đã kiểm tra ảnh bằng chứng'));
    fireEvent.click(screen.getByText('Chụp ảnh'));
    await screen.findByText('Đã tải 1/5 ảnh.');
    const preview = screen.getByAltText('Ảnh bằng chứng 1').getAttribute('src');
    expect(preview).toMatch(/^blob:/);
    fireEvent.click(screen.getByText('Gửi yêu cầu cho Owner'));
    fireEvent.click(screen.getByText('Gửi yêu cầu cho Owner'));
    await screen.findByText('Chưa xác nhận thành công. Hãy tải lại và thử lại.');
    expect(attempts).toBe(1);
    expect(screen.queryByText('Lý do: Sai khoản thuê')).toBeNull();
    fireEvent.click(screen.getByText('Gửi yêu cầu cho Owner'));
    if (compact) {
      await screen.findByText('1 yêu cầu');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(mocks.go).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Xem yêu cầu' }));
      fireEvent.click(await screen.findByRole('button', { name: /Xem yêu cầu ngày/ }));
    }
    await screen.findByText('Lý do: Sai khoản thuê');
    expect(screen.getAllByText('Chờ Owner xem xét').length).toBeGreaterThanOrEqual(2);
    const posts = fetcher.mock.calls.filter(([, init]) => init?.method === 'POST');
    expect(posts).toHaveLength(2);
    expect(new Headers(posts[0]![1]!.headers).get('Idempotency-Key')).toBe(
      new Headers(posts[1]![1]!.headers).get('Idempotency-Key'),
    );
    expect(JSON.parse(posts[1]![1]!.body as string)).toEqual({
      invoiceLineId: null,
      proposedAmount: '90000',
      reason: 'Sai khoản thuê',
      evidenceIds: [fileId],
      expectedInvoiceVersion: 2,
    });
  },
);
it('previews floating DEV samples and excludes deleted photos from the submitted request', async () => {
  mocks.role = 'Tenant';
  mocks.actor = 'tenant';
  mocks.platform = 'web';
  const allowDemo = vi.spyOn(demoCapture, 'useLocalSamplePhoto').mockReturnValue(true);
  const fillText = vi.fn();
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    fillRect: vi.fn(),
    fillText,
  } as unknown as CanvasRenderingContext2D);
  const jpeg = vi
    .spyOn(HTMLCanvasElement.prototype, 'toDataURL')
    .mockReturnValue('data:image/jpeg;base64,' + btoa(String.fromCharCode(255, 216, 255, 217)));
  try {
    const remainingId = '00000000-0000-0000-0000-000000000003';
    let uploads = 0;
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) =>
      init?.method === 'PUT'
        ? json({
            id: ++uploads === 1 ? fileId : remainingId,
            contentType: 'image/jpeg',
            length: 4,
          })
        : init?.method === 'POST'
          ? json({ id: 'request' })
          : json(page([])),
    );
    setApi(fetcher);
    render(<TenantAdjustmentPanel invoice={adjustmentInvoice} compact />);
    fireEvent.click(screen.getByText('Gửi yêu cầu điều chỉnh'));
    expect(screen.queryByText(/Ảnh bằng chứng liên quan khoản tranh chấp/)).toBeNull();
    expect(screen.queryByLabelText('Chọn ảnh bằng chứng điều chỉnh')).toBeNull();
    expect(screen.getByText('Chụp ảnh')).toBeTruthy();
    const floating = screen.getByRole('group', { name: 'Công cụ ảnh mẫu DEV' });
    expect(within(floating).getByText('Tạo ảnh mẫu')).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByLabelText('Ẩn công cụ ảnh mẫu DEV'));
    fireEvent.click(within(floating).getByText('DEV'));
    fireEvent.click(screen.getByLabelText('Tôi đã kiểm tra ảnh bằng chứng'));
    fireEvent.click(within(floating).getByText('Tạo ảnh mẫu'));
    await screen.findByText('Đã tải 1/5 ảnh.');
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1);
    expect(fetcher.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    const removedUri = screen.getByAltText('Ảnh bằng chứng 1').getAttribute('src');
    expect(removedUri).toMatch(/^blob:/);
    fireEvent.click(within(floating).getByText('Tạo ảnh mẫu'));
    await screen.findByText('Đã tải 2/5 ảnh.');
    expect(screen.getByAltText('Ảnh bằng chứng 2')).toBeTruthy();
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const remainingUri = screen.getByAltText('Ảnh bằng chứng 2').getAttribute('src');
    fireEvent.click(screen.getByLabelText('Xóa ảnh bằng chứng 1'));
    expect(revoke).toHaveBeenCalledWith(removedUri);
    expect(screen.queryByAltText('Ảnh bằng chứng 2')).toBeNull();
    expect(screen.getByText('Đã tải 1/5 ảnh.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Lý do yêu cầu điều chỉnh'), {
      target: { value: 'Sai khoản thuê' },
    });
    fireEvent.click(screen.getByText('Gửi yêu cầu cho Owner'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const post = fetcher.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(JSON.parse(post![1]!.body as string).evidenceIds).toEqual([remainingId]);
    expect(screen.queryByRole('group', { name: 'Công cụ ảnh mẫu DEV' })).toBeNull();
    await waitFor(() => expect(revoke).toHaveBeenCalledWith(remainingUri));
    revoke.mockRestore();
  } finally {
    allowDemo.mockRestore();
    canvas.mockRestore();
    jpeg.mockRestore();
  }
});
it('Tenant sees the Owner rejection and no approval control', async () => {
  mocks.role = 'Tenant';
  mocks.actor = 'tenant';
  const request = {
    id: 'request',
    status: 'Rejected',
    chargeCode: null,
    submittedAt: '2026-11-01T00:00:00Z',
    reason: 'Sai khoản thuê',
    currentAmount: '100000',
    proposedAmount: '90000',
    evidence: [],
    decision: {
      reason: 'Không có sai lệch sau kiểm tra',
      delta: '0',
      decidedAt: '2026-11-01T01:00:00Z',
    },
    financials: null,
  };
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementation(async (url) =>
      json(
        String(url).endsWith('/invoice-adjustments/request')
          ? request
          : String(url).includes('/invoice-adjustments?')
            ? page([request])
            : page([]),
      ),
    );
  setApi(fetcher);
  render(<TenantAdjustmentPanel invoice={adjustmentInvoice} />);
  fireEvent.click(await screen.findByRole('button', { name: /Xem yêu cầu ngày/ }));
  await screen.findByText('Quyết định Owner: Không có sai lệch sau kiểm tra');
  expect(screen.queryByText('Phê duyệt điều chỉnh')).toBeNull();
});
it('Tenant retains visible excess after a downward paid adjustment without a refund success', async () => {
  mocks.role = 'Tenant';
  mocks.invoiceId = 'bill';
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) =>
    json(
      String(url).endsWith('/payment')
        ? {
            invoiceId: 'bill',
            paymentStatus: 'Paid',
            outstandingAmount: '0',
            paidAmount: '100000',
            payableAmount: '90000',
            originalIssuedAmount: '100000',
            approvedAdjustmentTotal: '-10000',
            potentialExcessAmount: '10000',
            reviewStatus: 'PendingReview',
            history: [],
            dueDate: '2026-11-30',
            overdueDays: 0,
            pendingReview: true,
          }
        : String(url).endsWith('/invoices/bill')
          ? { ...adjustmentInvoice, id: 'bill' }
          : page([]),
    ),
  );
  setApi(fetcher);
  render(<TenantInvoicesScreen />);
  fireEvent.click(await screen.findByText('Chi tiết thanh toán'));
  await screen.findByText('Tiền thừa cần xem xét');
  expect(screen.getByText('10.000 ₫')).toBeTruthy();
  expect(screen.queryByText('Sao chép số tiền')).toBeNull();
  expect(screen.queryByText(/Hoàn tiền thành công/)).toBeNull();
});

it('uses server list, pagination and role navigation instead of preview work orders', async () => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    if (String(url).endsWith('/locations/assigned-to-me'))
      return json([{ id, name: 'Cơ sở kiểm thử' }]);
    if (String(url).includes('/work-orders?')) return json(page([]));
    if (String(url).includes('page=2'))
      return json(page([{ ...task, id: 'page-two', title: 'Trang hai', dueAt: null }], 21, 2));
    return json(
      page(
        [
          task,
          ...Array.from({ length: 19 }, (_, i) => ({
            ...task,
            id: 'task-' + i,
            title: 'Công việc ' + i,
          })),
        ],
        21,
      ),
    );
  });
  setApi(fetcher);
  render(<OperationalTasksScreen />);
  await screen.findByText(task.title);
  expect(await screen.findAllByText('Cơ sở: Cơ sở kiểm thử')).toHaveLength(20);
  expect(screen.queryByText(/CV-1042/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: `Xem chi tiết: ${task.title}` }));
  expect(mocks.go).toHaveBeenCalledWith('task-detail', { taskId: id });
  fireEvent.click(screen.getByRole('button', { name: 'Trang công việc sau' }));
  await screen.findByText('Trang hai');
  const listCalls = fetcher.mock.calls.filter(([url]) =>
    String(url).includes('/operational-tasks?'),
  );
  expect(listCalls).toHaveLength(2);
  expect(listCalls[1]![0]).toContain('page=2');
});
it('does not show stale records after a forbidden reload or failed filter', async () => {
  let listRequests = 0;
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    if (String(url).endsWith('/locations/assigned-to-me'))
      return json([{ id, name: 'Cơ sở kiểm thử' }]);
    if (String(url).includes('/work-orders?')) return json(page([]));
    if (!String(url).includes('/operational-tasks?')) return json({});
    listRequests += 1;
    return listRequests === 1 ? json(page([task])) : json({}, 403);
  });
  setApi(fetcher);
  render(<OperationalTasksScreen />);
  await screen.findByText(task.title);
  fireEvent.click(screen.getByRole('button', { name: 'Tải lại công việc' }));
  await screen.findByText(/Tài khoản không được phép/);
  expect(listRequests).toBe(2);
  expect(screen.queryByRole('button', { name: `Xem chi tiết: ${task.title}` })).toBeNull();
});
it('keeps the Staff list compact and shows evidence and the server overdue flag in Vietnam time', async () => {
  const result = 'Đã kiểm tra, chờ Owner đối chiếu';
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementation(async (url) =>
      String(url).includes('/work-orders?')
        ? json(page([]))
        : json(page([{ ...task, isOverdue: true, dueAt: '2026-11-03T09:21:00Z', result }])),
    );
  setApi(fetcher);
  render(<OperationalTasksScreen />);
  await screen.findByText(task.title);
  expect(screen.queryByText(task.requirements)).toBeNull();
  expect(screen.queryByText(result)).toBeNull();
  expect(screen.queryByText(/Kết quả gần nhất:/)).toBeNull();
  expect(screen.getByText(/Quá hạn · 16:21.*03\/11\/2026/)).toBeTruthy();
  expect(screen.getByText('Cần ảnh minh chứng')).toBeTruthy();
  expect(screen.queryByText('1 quá hạn')).toBeNull();
  expect(screen.queryByText(/currentResponsibleStaffUserId|version|AdHoc/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: `Xem chi tiết: ${task.title}` }));
  expect(mocks.go).toHaveBeenCalledWith('task-detail', { taskId: id });
});
it('hides absent result and optional evidence metadata and routes meter tasks without a mutation', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementation(async (url) =>
      String(url).includes('/work-orders?')
        ? json(page([]))
        : json(page([{ ...task, kind: 'MeterReading', evidenceRequired: false }])),
    );
  setApi(fetcher);
  render(<OperationalTasksScreen />);
  await screen.findByText(task.title);
  expect(screen.queryByText(/Kết quả gần nhất/)).toBeNull();
  expect(screen.queryByText('Cần ảnh minh chứng')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: `Xem chi tiết: ${task.title}` }));
  expect(mocks.go).toHaveBeenCalledWith('meter-reading');
  expect(fetcher.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
});
it('shows loading then an empty list without fabricating summary counts', async () => {
  let finish!: (response: Response) => void;
  setApi(
    vi.fn<typeof fetch>().mockImplementation((url) =>
      String(url).includes('/work-orders?')
        ? Promise.resolve(json(page([])))
        : new Promise((resolve) => {
            finish = resolve;
          }),
    ),
  );
  render(<OperationalTasksScreen />);
  expect(screen.getByText('Đang tải công việc…')).toBeTruthy();
  expect(screen.queryByText('0 công việc')).toBeNull();
  await waitFor(() => expect(finish).toBeTypeOf('function'));
  finish(json(page([])));
  await screen.findByText('Chưa có công việc được giao');
  expect(screen.queryByText('0 công việc')).toBeNull();
});
it('filters on the server, resets pagination and clears the filter from an empty state', async () => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    if (String(url).endsWith('/locations/assigned-to-me'))
      return json([{ id, name: 'Cơ sở kiểm thử' }]);
    if (String(url).includes('/work-orders?')) return json(page([]));
    if (String(url).includes('status=Assigned')) return json(page([]));
    if (String(url).includes('page=2'))
      return json(page([{ ...task, id: 'page-two', title: 'Trang hai', dueAt: null }], 21, 2));
    return json(
      page(
        [
          task,
          ...Array.from({ length: 19 }, (_, i) => ({
            ...task,
            id: 'task-' + i,
            title: 'Công việc ' + i,
          })),
        ],
        21,
      ),
    );
  });
  const listCalls = () =>
    fetcher.mock.calls.filter(([url]) => String(url).includes('/operational-tasks?'));
  setApi(fetcher);
  render(<OperationalTasksScreen />);
  await screen.findByText(task.title);
  fireEvent.click(screen.getByRole('button', { name: 'Trang công việc sau' }));
  await waitFor(() => expect(listCalls()).toHaveLength(2));
  fireEvent.click(screen.getByRole('tab', { name: 'Cần làm' }));
  await screen.findByText('Không có công việc phù hợp');
  expect(listCalls()).toHaveLength(3);
  expect(String(listCalls()[2]![0])).toContain(
    `page=1&pageSize=100&locationId=${id}&category=Operational&status=Assigned`,
  );
  expect(screen.queryByText(task.title)).toBeNull();
  expect(screen.getByRole('tab', { name: 'Cần làm' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(screen.getByText('Xem tất cả'));
  await screen.findByText(task.title);
  expect(screen.getByRole('tab', { name: 'Tất cả' }).getAttribute('aria-selected')).toBe('true');
});
it('keeps loaded tasks during refresh, reports a transient failure and permits retry', async () => {
  let finish!: (response: Response) => void;
  let listRequests = 0;
  const fetcher = vi.fn<typeof fetch>().mockImplementation((url) => {
    if (String(url).endsWith('/locations/assigned-to-me'))
      return Promise.resolve(json([{ id, name: 'Cơ sở kiểm thử' }]));
    if (String(url).includes('/work-orders?')) return Promise.resolve(json(page([])));
    if (!String(url).includes('/operational-tasks?')) return Promise.resolve(json({}));
    listRequests += 1;
    if (listRequests === 1) return Promise.resolve(json(page([task])));
    if (listRequests === 2)
      return new Promise<Response>((resolve) => {
        finish = resolve;
      });
    return Promise.resolve(json(page([{ ...task, title: 'Danh sách đã cập nhật' }])));
  });
  setApi(fetcher);
  render(<OperationalTasksScreen />);
  await screen.findByText(task.title);
  fireEvent.click(screen.getByRole('button', { name: 'Tải lại công việc' }));
  expect(screen.getByText(task.title)).toBeTruthy();
  const refresh = screen.getByRole('button', { name: 'Tải lại công việc' });
  expect(refresh).toHaveProperty('disabled', true);
  expect(screen.getByText('Đang tải công việc…')).toBeTruthy();
  await waitFor(() => expect(finish).toBeTypeOf('function'));
  finish(json({}, 503));
  await screen.findByText(/Không tải được công việc vận hành/);
  expect(screen.getByText(task.title)).toBeTruthy();
  fireEvent.click(screen.getByText('Thử lại vận hành'));
  await screen.findByText('Danh sách đã cập nhật');
  expect(listRequests).toBe(3);
  expect(screen.queryByText(/Không tải được công việc vận hành/)).toBeNull();
});
it('requires result and evidence before Staff submits, blocks duplicates, and uses the current version', async () => {
  let resolveMutation!: (response: Response) => void;
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
    if (init?.method === 'POST')
      return new Promise((resolve) => {
        resolveMutation = resolve;
      });
    if (String(url).includes('/history')) return json(page([]));
    if (String(url).endsWith('/evidence'))
      return json([{ id: fileId, createdAt: '2026-11-01T00:00:00Z' }]);
    return json(task);
  });
  setApi(fetcher);
  render(<OperationalTaskDetail />);
  await screen.findByText(task.title);
  fireEvent.click(screen.getByRole('button', { name: 'Cập nhật công việc' }));
  fireEvent.click(screen.getByRole('button', { name: 'Gửi kết quả' }));
  expect(
    (screen.getByRole('button', { name: 'Gửi Owner kiểm tra' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  fireEvent.change(screen.getByLabelText('Kết quả thực hiện'), {
    target: { value: 'Đã kiểm tra' },
  });
  expect(
    (screen.getByRole('button', { name: 'Gửi Owner kiểm tra' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByLabelText('Dùng ảnh 1'));
  fireEvent.click(screen.getByRole('button', { name: 'Gửi Owner kiểm tra' }));
  fireEvent.click(screen.getByRole('button', { name: 'Gửi Owner kiểm tra' }));
  const posts = fetcher.mock.calls.filter(([, init]) => init?.method === 'POST');
  expect(posts).toHaveLength(1);
  expect(JSON.parse(posts[0]![1]!.body as string)).toEqual({
    version: 7,
    note: 'Đã kiểm tra',
    evidenceIds: [fileId],
  });
  expect(new Headers(posts[0]![1]?.headers).get('Idempotency-Key')).toMatch(/^[a-f0-9-]{36}$/);
  expect(screen.queryByText('Máy chủ đã ghi nhận thao tác.')).toBeNull();
  await act(async () =>
    resolveMutation(
      json({ ...task, status: 'PendingVerification', version: 8, result: 'Đã kiểm tra' }),
    ),
  );
  await screen.findByText('Kết quả đã gửi');
  expect(getToastSnapshot().toast?.message).toBe('Đã gửi kết quả. Chờ Owner kiểm tra.');
  expect(screen.queryByRole('button', { name: 'Cập nhật công việc' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Chụp ảnh minh chứng' })).toBeNull();
});
it('retains the idempotency key after an uncertain mutation response and never claims success', async () => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
    if (init?.method === 'POST') throw new MobileApiError(0, 'request_timeout');
    if (String(url).includes('/history')) return json(page([]));
    if (String(url).endsWith('/evidence')) return json([]);
    return json({ ...task, status: 'Assigned' });
  });
  setApi(fetcher);
  render(<OperationalTaskDetail />);
  await screen.findByText(task.title);
  fireEvent.click(screen.getByRole('button', { name: 'Bắt đầu công việc' }));
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: 'Bắt đầu công việc' }),
  );
  await screen.findByText(/Kết quả lần gửi trước chưa được xác nhận/);
  await waitFor(() =>
    expect((screen.getByText('Thử lại thao tác') as HTMLButtonElement).disabled).toBe(false),
  );
  fireEvent.click(screen.getByText('Thử lại thao tác'));
  await waitFor(() =>
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(2),
  );
  const posts = fetcher.mock.calls.filter(([, init]) => init?.method === 'POST');
  expect(new Headers(posts[0]![1]?.headers).get('Idempotency-Key')).toBe(
    new Headers(posts[1]![1]?.headers).get('Idempotency-Key'),
  );
  expect(screen.queryByText('Máy chủ đã ghi nhận thao tác.')).toBeNull();
});
it('starts an Assigned Staff task using the returned TaskView and hides upload until started', async () => {
  let current = {
    ...task,
    status: 'Assigned' as OperationalTask['status'],
    evidenceRequired: false,
  };
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
    if (String(url).includes('/history')) return json(page([]));
    if (String(url).endsWith('/evidence')) return json([]);
    if (init?.method === 'POST') {
      current = { ...current, status: 'InProgress', version: 8 };
      return json(current);
    }
    return json(current);
  });
  setApi(fetcher);
  render(<OperationalTaskDetail />);
  await screen.findByText(task.title);
  expect(screen.queryByRole('button', { name: 'Chụp ảnh minh chứng' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Bắt đầu công việc' }));
  fireEvent.change(screen.getByLabelText('Ghi chú (không bắt buộc)'), {
    target: { value: 'Bắt đầu kiểm tra' },
  });
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: 'Bắt đầu công việc' }),
  );
  await screen.findByText('Đang thực hiện');
  expect(screen.getByRole('button', { name: 'Cập nhật công việc' })).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: 'Minh chứng' }));
  expect(screen.getByRole('button', { name: 'Chụp ảnh minh chứng' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Chọn ảnh từ thư viện' })).toBeTruthy();
  const post = fetcher.mock.calls.find(([, init]) => init?.method === 'POST')!;
  expect(String(post[0])).toContain('/start');
  expect(JSON.parse(post[1]!.body as string)).toEqual({
    version: 7,
    note: 'Bắt đầu kiểm tra',
    evidenceIds: [],
  });
});
it.each([
  ['progress', 'Cập nhật tiến độ', 'Nội dung cập nhật', 'Lưu tiến độ'],
  ['blockers', 'Báo vướng mắc', 'Mô tả khó khăn đang gặp', 'Gửi báo cáo'],
])(
  'saves %s in real history while preserving the backend result and status',
  async (action, label, field, button) => {
    let current = { ...task, result: 'Kết quả trước đó' };
    let changed = false;
    const note = 'Nội dung cập nhật thử nghiệm';
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
      if (String(url).includes('/history'))
        return json(
          page(changed ? [{ id: fileId, action, note, occurredAt: '2026-11-08T10:00:00Z' }] : []),
        );
      if (String(url).endsWith('/evidence')) return json([]);
      if (init?.method === 'POST') {
        changed = true;
        current = { ...current, version: 8 };
        return json(current);
      }
      return json(current);
    });
    setApi(fetcher);
    render(<OperationalTaskDetail />);
    await screen.findByText(task.title);
    fireEvent.click(screen.getByRole('button', { name: 'Cập nhật công việc' }));
    fireEvent.click(screen.getByRole('button', { name: label }));
    fireEvent.change(screen.getByLabelText(field), { target: { value: note } });
    fireEvent.click(screen.getByRole('button', { name: button }));
    fireEvent.click(screen.getByRole('tab', { name: 'Lịch sử' }));
    await screen.findByText(note);
    expect(screen.getByText('Đang thực hiện')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Tổng quan' }));
    expect(screen.getByText('Kết quả trước đó')).toBeTruthy();
    const post = fetcher.mock.calls.find(([, init]) => init?.method === 'POST')!;
    expect(String(post[0])).toContain('/' + action);
  },
);
it('retains notes on 409, reloads version and requires explicit review before retry', async () => {
  let current = task;
  let attempts = 0;
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
    if (String(url).includes('/history')) return json(page([]));
    if (String(url).endsWith('/evidence')) return json([]);
    if (init?.method === 'POST') {
      attempts++;
      if (attempts === 1) {
        current = { ...current, version: 9 };
        return json({ code: 'stale_version' }, 409);
      }
      current = { ...current, version: 10 };
      return json(current);
    }
    return json(current);
  });
  setApi(fetcher);
  render(<OperationalTaskDetail />);
  await screen.findByText(task.title);
  fireEvent.click(screen.getByRole('button', { name: 'Cập nhật công việc' }));
  fireEvent.click(screen.getByRole('button', { name: 'Cập nhật tiến độ' }));
  fireEvent.change(screen.getByLabelText('Nội dung cập nhật'), {
    target: { value: 'Giữ nội dung này' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu tiến độ' }));
  await screen.findByText(/Công việc đã thay đổi/);
  expect((screen.getByLabelText('Nội dung cập nhật') as HTMLInputElement).value).toBe(
    'Giữ nội dung này',
  );
  expect(
    (screen.getByRole('button', { name: 'Xác nhận gửi lại' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByLabelText('Tôi đã kiểm tra dữ liệu mới'));
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: 'Xác nhận gửi lại' }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận gửi lại' }));
  await waitFor(() => expect(attempts).toBe(2));
  const posts = fetcher.mock.calls.filter(([, init]) => init?.method === 'POST');
  expect(JSON.parse(posts[1]![1]!.body as string)).toEqual({
    version: 9,
    note: 'Giữ nội dung này',
    evidenceIds: [],
  });
  expect(new Headers(posts[0]![1]?.headers).get('Idempotency-Key')).not.toBe(
    new Headers(posts[1]![1]?.headers).get('Idempotency-Key'),
  );
});
it('uploads raw bytes, reads the incremented version and attaches the returned ID to submit', async () => {
  let current = task;
  let uploaded = false;
  const file = {
    id: fileId,
    contentType: 'image/png',
    createdAt: '2026-11-08T10:00:00Z',
    submissionId: null,
  };
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
    if (init?.method === 'PUT') {
      uploaded = true;
      current = { ...current, version: 8 };
      return json(file);
    }
    if (String(url).includes('/history')) return json(page([]));
    if (String(url).endsWith('/evidence')) return json(uploaded ? [file] : []);
    if (String(url).includes('/evidence/')) return new Response(new Uint8Array([137, 80, 78, 71]));
    if (init?.method === 'POST') {
      current = { ...current, status: 'PendingVerification', version: 9, result: 'Đã hoàn thành' };
      return json(current);
    }
    return json(current);
  });
  setApi(fetcher);
  render(<OperationalTaskDetail />);
  await screen.findByText(task.title);
  fireEvent.click(screen.getByRole('tab', { name: 'Minh chứng' }));
  fireEvent.click(screen.getByRole('button', { name: 'Chụp ảnh minh chứng' }));
  await waitFor(() => expect(getToastSnapshot().toast?.message).toBe('Đã tải ảnh minh chứng.'));
  const put = fetcher.mock.calls.find(([, init]) => init?.method === 'PUT')!;
  expect(put[1]!.body).toBeInstanceOf(Uint8Array);
  expect(new Headers(put[1]!.headers).get('Content-Type')).toBe('image/png');
  fireEvent.click(screen.getByRole('button', { name: 'Cập nhật công việc' }));
  fireEvent.click(screen.getByRole('button', { name: 'Gửi kết quả' }));
  fireEvent.change(screen.getByLabelText('Kết quả thực hiện'), {
    target: { value: 'Đã hoàn thành' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi Owner kiểm tra' }));
  fireEvent.click(screen.getByRole('tab', { name: 'Tổng quan' }));
  await screen.findByText('Đã gửi kết quả. Đang chờ Chủ trọ xác nhận.');
  const post = fetcher.mock.calls.find(([, init]) => init?.method === 'POST')!;
  expect(JSON.parse(post[1]!.body as string)).toEqual({
    version: 8,
    note: 'Đã hoàn thành',
    evidenceIds: [fileId],
  });
});
it('does not upload twice when refreshing TaskView fails after upload success', async () => {
  let uploaded = false;
  let readFailed = false;
  const file = { id: fileId, contentType: 'image/jpeg', createdAt: '2026-11-08T10:00:00Z' };
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
    if (init?.method === 'PUT') {
      uploaded = true;
      return json(file);
    }
    if (String(url).includes('/history')) return json(page([]));
    if (String(url).endsWith('/evidence')) return json(uploaded ? [file] : []);
    if (String(url).includes('/evidence/')) return new Response(new Uint8Array([1]));
    if (uploaded && !readFailed) {
      readFailed = true;
      return json({}, 503);
    }
    return json({ ...task, version: uploaded ? 8 : 7 });
  });
  setApi(fetcher);
  render(<OperationalTaskDetail />);
  await screen.findByText(task.title);
  fireEvent.click(screen.getByRole('tab', { name: 'Minh chứng' }));
  fireEvent.click(screen.getByRole('button', { name: 'Chụp ảnh minh chứng' }));
  await screen.findByRole('button', { name: 'Thử lại tải ảnh' });
  expect(screen.queryByRole('button', { name: 'Cập nhật công việc' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Thử lại tải ảnh' }));
  await waitFor(() => expect(getToastSnapshot().toast?.message).toBe('Đã tải ảnh minh chứng.'));
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1);
});
it.each(['PendingVerification', 'Completed', 'Cancelled', 'FutureStatus'])(
  'renders %s read-only without exposing enums or Staff mutation controls',
  async (status) => {
    setApi(
      vi
        .fn<typeof fetch>()
        .mockImplementation(async (url) =>
          json(
            String(url).includes('/history')
              ? page([])
              : String(url).endsWith('/evidence')
                ? []
                : { ...task, status, isOverdue: true, result: 'Kết quả Backend' },
          ),
        ),
    );
    render(<OperationalTaskDetail />);
    await screen.findByText(task.title);
    expect(screen.queryByRole('button', { name: 'Bắt đầu công việc' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cập nhật công việc' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Chụp ảnh minh chứng' })).toBeNull();
    expect(screen.queryByText('FutureStatus')).toBeNull();
    if (status === 'PendingVerification') expect(screen.queryByText(/Quá hạn ·/)).toBeNull();
  },
);
it.each([{ responsibilityAvailable: false }, { currentResponsibleStaffUserId: 'other-staff' }])(
  'does not offer writes without current Staff responsibility: %j',
  async (patch) => {
    setApi(
      vi
        .fn<typeof fetch>()
        .mockImplementation(async (url) =>
          json(
            String(url).includes('/history')
              ? page([])
              : String(url).endsWith('/evidence')
                ? []
                : { ...task, ...patch },
          ),
        ),
    );
    render(<OperationalTaskDetail />);
    await screen.findByText(task.title);
    expect(screen.queryByRole('button', { name: 'Cập nhật công việc' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Chụp ảnh minh chứng' })).toBeNull();
  },
);
it('retries an uncertain upload with the original bytes and idempotency key', async () => {
  const uploads: { key: string | null; bytes: number[] }[] = [];
  let uploaded = false;
  const file = { id: fileId, contentType: 'image/png', createdAt: '2026-11-08T10:00:00Z' };
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
    if (init?.method === 'PUT') {
      uploads.push({
        key: new Headers(init.headers).get('Idempotency-Key'),
        bytes: Array.from(init.body as Uint8Array),
      });
      if (uploads.length === 1) throw new MobileApiError(0, 'request_timeout');
      uploaded = true;
      return json(file);
    }
    if (String(url).includes('/history')) return json(page([]));
    if (String(url).endsWith('/evidence')) return json(uploaded ? [file] : []);
    if (String(url).includes('/evidence/')) return new Response(new Uint8Array([1]));
    return json({ ...task, version: uploaded ? 8 : 7 });
  });
  setApi(fetcher);
  render(<OperationalTaskDetail />);
  await screen.findByText(task.title);
  fireEvent.click(screen.getByRole('tab', { name: 'Minh chứng' }));
  fireEvent.click(screen.getByRole('button', { name: 'Chụp ảnh minh chứng' }));
  await screen.findByRole('button', { name: 'Thử lại tải ảnh' });
  fireEvent.click(screen.getByRole('button', { name: 'Thử lại tải ảnh' }));
  await waitFor(() => expect(getToastSnapshot().toast?.message).toBe('Đã tải ảnh minh chứng.'));
  expect(uploads).toHaveLength(2);
  expect(uploads[0]).toEqual(uploads[1]);
  expect(uploads[0]!.bytes).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
});
it('shows Owner verification only after server data loads and sends the matching version', async () => {
  mocks.role = 'Owner';
  mocks.actor = 'owner';
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
    if (String(url).includes('/history')) return json(page([]));
    if (String(url).endsWith('/evidence'))
      return json([
        {
          id: fileId,
          contentType: 'image/png',
          length: 8,
          createdAt: '2026-11-08T10:00:00Z',
          submissionId: id,
        },
      ]);
    if (String(url).includes('/capture/')) return json([]);
    return json({ ...task, status: init?.method === 'POST' ? 'Completed' : 'PendingVerification' });
  });
  setApi(fetcher);
  render(<OperationalTaskDetail />);
  await screen.findByText(task.title);
  fireEvent.change(screen.getByLabelText('Thao tác'), { target: { value: 'verify' } });
  expect((screen.getByText('Xác nhận thao tác') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Đã kiểm tra kết quả và bằng chứng' }));
  fireEvent.click(screen.getByText('Xác nhận thao tác'));
  expect(screen.getByRole('dialog')).toBeTruthy();
  fireEvent.click(screen.getByText('Xác nhận gửi'));
  await screen.findByText('Máy chủ đã ghi nhận thao tác.');
  const post = fetcher.mock.calls.find(([, init]) => init?.method === 'POST')!;
  expect(post[0]).toContain('/verify');
  expect(JSON.parse(post[1]!.body as string).version).toBe(7);
});
it('rejects invalid task deep links before loading private data', () => {
  const fetcher = vi.fn<typeof fetch>();
  setApi(fetcher);
  mocks.taskId = '../other';
  render(<OperationalTaskDetail />);
  expect(screen.getByText(/Mã công việc không hợp lệ/)).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
});
it('does not verify a task from progress photos alone', async () => {
  mocks.role = 'Owner';
  mocks.actor = 'owner';
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    if (String(url).includes('/history')) return json(page([]));
    if (String(url).endsWith('/evidence'))
      return json([
        {
          id: fileId,
          contentType: 'image/png',
          length: 8,
          createdAt: '2026-11-08T10:00:00Z',
          submissionId: null,
        },
      ]);
    if (String(url).includes('/capture/')) return json([]);
    return json({ ...task, status: 'PendingVerification', evidenceRequired: true });
  });
  setApi(fetcher);
  render(<OperationalTaskDetail />);
  await screen.findByText('Ảnh tiến độ / chưa nộp');
  fireEvent.change(screen.getByLabelText('Thao tác'), { target: { value: 'verify' } });
  expect(
    (
      screen.getByRole('checkbox', {
        name: 'Đã kiểm tra kết quả và bằng chứng',
      }) as HTMLInputElement
    ).disabled,
  ).toBe(true);
  expect((screen.getByText('Xác nhận thao tác') as HTMLButtonElement).disabled).toBe(true);
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
});

it('keeps an Owner verification pending until the server responds and prevents duplicate submissions', async () => {
  mocks.role = 'Owner';
  mocks.actor = 'owner';
  let finish!: (value: Response) => void;
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
    if (init?.method === 'POST')
      return new Promise<Response>((resolve) => {
        finish = resolve;
      });
    if (String(url).includes('/history')) return json(page([]));
    if (String(url).endsWith('/evidence'))
      return json([
        {
          id: fileId,
          contentType: 'image/png',
          length: 8,
          createdAt: '2026-11-08T10:00:00Z',
          submissionId: id,
        },
      ]);
    if (String(url).includes('/capture/')) return json([]);
    return json({ ...task, status: 'PendingVerification' });
  });
  setApi(fetcher);
  render(<OperationalTaskDetail />);
  await screen.findByText(task.title);
  expect(screen.queryByRole('option', { name: 'Đồng bộ phân công' })).toBeNull();
  expect(screen.queryByText('Sửa yêu cầu & thời hạn')).toBeNull();
  fireEvent.change(screen.getByLabelText('Thao tác'), { target: { value: 'verify' } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Đã kiểm tra kết quả và bằng chứng' }));
  fireEvent.click(screen.getByText('Xác nhận thao tác'));
  const send = screen.getByRole('button', { name: 'Xác nhận gửi' });
  fireEvent.click(send);
  fireEvent.click(send);
  await waitFor(() =>
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1),
  );
  expect((screen.getByText('Xác nhận thao tác') as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByText('Máy chủ đã ghi nhận thao tác.')).toBeNull();
  await act(async () => finish(json({ code: 'task_version_conflict' }, 409)));
  await waitFor(() =>
    expect(
      (
        screen.getByRole('checkbox', {
          name: 'Đã kiểm tra kết quả và bằng chứng',
        }) as HTMLInputElement
      ).checked,
    ).toBe(false),
  );
  expect((screen.getByText('Xác nhận thao tác') as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByText('Máy chủ đã ghi nhận thao tác.')).toBeNull();
  expect(screen.queryByText('task_version_conflict')).toBeNull();
});
it('renders Tenant contracts from the scoped endpoint without fetching Owner or Staff records', async () => {
  mocks.role = 'Tenant';
  mocks.actor = 'tenant';
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) =>
    json(
      String(url).includes('/contracts?')
        ? page([
            {
              id,
              roomNumber: 'T.101',
              locationName: 'Cơ sở kiểm thử',
              status: 'Active',
              kind: 'Main',
              startDate: '2026-11-01',
              endDate: '2027-10-31',
              monthlyRent: '3000000',
              roomId: id,
            },
          ])
        : page([]),
    ),
  );
  setApi(fetcher);
  render(
    <TenantCurrentRentalContext.Provider
      value={{ ...tenantContract, locationName: 'Cơ sở kiểm thử' }}
    >
      <TenantHomeScreen />
    </TenantCurrentRentalContext.Provider>,
  );
  await screen.findByText('Phòng T.101');
  expect(screen.getByText('Cơ sở kiểm thử')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Xem phòng và hợp đồng' }));
  expect(mocks.go).toHaveBeenCalledWith('tenant-room');
  await waitFor(() =>
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(
      expect.arrayContaining([
        'https://api.example.invalid/api/v1/contracts?page=1&pageSize=100&status=Active',
        `https://api.example.invalid/api/v1/invoices?page=1&pageSize=20&billingPeriod=${businessToday().slice(0, 7)}-01&roomId=${id}`,
        `https://api.example.invalid/api/v1/tenant/meter-readings?page=1&pageSize=20&roomId=${id}`,
      ]),
    ),
  );
  expect(
    fetcher.mock.calls.every(
      ([url]) => !String(url).includes('/capture/') && !String(url).includes('/operational-tasks'),
    ),
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Bàn giao / Chấm dứt hợp đồng' }));
  expect(mocks.go).toHaveBeenLastCalledWith('tenant-handovers');
  expect(screen.queryByRole('button', { name: 'Thanh toán' })).toBeNull();
  cleanup();
  render(<TenantFeaturesScreen />);
  fireEvent.click(screen.getByRole('button', { name: 'Hợp đồng' }));
  expect(mocks.go).toHaveBeenLastCalledWith('contract');
  fireEvent.click(screen.getByRole('button', { name: 'Thanh toán' }));
  expect(mocks.go).toHaveBeenLastCalledWith('invoice', { focus: 'payment' });
  fireEvent.click(screen.getByRole('button', { name: 'Theo dõi tạm trú' }));
  expect(mocks.go).toHaveBeenLastCalledWith('residence');
  expect(screen.queryByRole('button', { name: 'Phê duyệt' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Tiếp nhận người thuê' })).toBeNull();
});

it('shows an empty Tenant dashboard without preview contract or payment values', async () => {
  mocks.role = 'Tenant';
  mocks.actor = 'tenant';
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => json(page([])));
  setApi(fetcher);
  render(<TenantHomeScreen />);
  await screen.findByText('Chưa có hợp đồng đang hiệu lực');
  expect(screen.queryByText(/5.420.000|Hoàng Tuấn Anh|Phòng 301/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Báo cáo sự cố' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Bàn giao / Chấm dứt hợp đồng' })).toBeNull();
  expect(mocks.go).not.toHaveBeenCalled();
});
it('shows current invoice, backend payment status and confirmed utility quantities without initiating payment', async () => {
  mocks.role = 'Tenant';
  mocks.actor = 'tenant';
  const month = businessToday().slice(0, 7);
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    const path = String(url);
    if (path.endsWith('/payment')) return json({ paymentStatus: 'Paid', outstandingAmount: '0' });
    if (path.includes('/invoices?'))
      return json(
        page([
          {
            id,
            roomId: id,
            billingPeriod: month + '-01',
            status: 'Final',
            total: '4000000',
            lines: [
              { category: 'Electricity', meterReadingId: 'confirmed-electric', quantity: '42.5' },
              { category: 'Water', meterReadingId: 'confirmed-water', quantity: '3' },
            ],
          },
        ]),
      );
    if (path.includes('/notifications?'))
      return json(
        page([
          { id, title: 'Thông báo kiểm thử', summary: 'Không đưa nội dung dài lên dashboard' },
        ]),
      );
    if (path.includes('/contracts?'))
      return json(
        page([
          {
            id,
            roomId: id,
            roomNumber: 'T.101',
            locationName: 'Cơ sở kiểm thử',
            status: 'Active',
            kind: 'Main',
            startDate: '2026-11-01',
            endDate: '2027-10-31',
            monthlyRent: '3000000',
          },
        ]),
      );
    return json(page([]));
  });
  setApi(fetcher);
  render(<TenantHomeScreen />);
  await screen.findByText('Đã thanh toán');
  expect(screen.getByText((_, node) => node?.textContent === '42,5 kWh')).toBeTruthy();
  expect(screen.getByText((_, node) => node?.textContent === '3 m³')).toBeTruthy();
  expect(screen.queryByText('Thông báo kiểm thử')).toBeNull();
  expect(
    fetcher.mock.calls.some(
      ([url]) => String(url).includes('/notifications?') && String(url).includes('unread=true'),
    ),
  ).toBe(false);
  expect(screen.queryByText('Không đưa nội dung dài lên dashboard')).toBeNull();
  expect(screen.getByText((_, node) => node?.textContent === '4.000.000 ₫')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Xem chi tiết hóa đơn' }));
  expect(mocks.go).toHaveBeenLastCalledWith('invoice', { invoiceId: id });
  expect(fetcher.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
});
it('does not show an old invoice as this month or fabricate consumption', async () => {
  mocks.role = 'Tenant';
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) =>
    json(
      page(
        String(url).includes('/invoices?')
          ? [
              {
                id,
                roomId: id,
                billingPeriod: '2024-10-01',
                total: '5420000',
                status: 'Final',
                lines: [],
              },
            ]
          : String(url).includes('/contracts?')
            ? [tenantContract]
            : [],
      ),
    ),
  );
  setApi(fetcher);
  render(<TenantHomeScreen />);
  await waitFor(() =>
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('/invoices?'))).toBe(true),
  );
  expect(await screen.findByText('Chưa có hóa đơn kỳ này')).toBeTruthy();
  expect(screen.queryByText(/5.420.000/)).toBeNull();
  expect(screen.queryByText('— kWh')).toBeNull();
  expect(screen.queryByText('— m³')).toBeNull();
  expect(screen.getAllByText('Chưa ghi số')).toHaveLength(2);
});
it('keeps Tenant preview free of fixture finance and preserves all feature destinations', () => {
  mocks.role = 'Tenant';
  render(<TenantDashboard />);
  expect(screen.queryByRole('button', { name: 'Tất cả tiện ích' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Lịch sử hóa đơn' })).toBeNull();
  expect(mocks.go).not.toHaveBeenCalled();
  cleanup();
  render(<TenantFeaturesScreen />);
  const destinations = [
    ['Báo sự cố', 'incidents'],
    ['Phòng của tôi', 'tenant-room'],
    ['Hợp đồng', 'contract'],
    ['Theo dõi tạm trú', 'residence'],
    ['Lịch sử thanh toán', 'billing-history'],
    ['Yêu cầu của tôi', 'tenant-requests'],
    ['Bàn giao / Chấm dứt hợp đồng', 'checklist'],
    ['Điện nước', 'tenant-meters'],
  ];
  for (const [label, destination] of destinations) {
    fireEvent.click(screen.getByRole('button', { name: label }));
    expect(mocks.go).toHaveBeenLastCalledWith(destination);
  }
  expect(screen.queryByText(/Hoàng Tuấn Anh|CCCD|5.420.000|105 kWh/)).toBeNull();
  expect(screen.queryByText('SỰ CỐ & HỖ TRỢ')).toBeNull();
  expect(screen.queryByText('THÔNG BÁO')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Xem yêu cầu hỗ trợ' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Liên hệ Ban quản lý' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Tài khoản và cài đặt' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Tất cả hợp đồng' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Điều chỉnh hóa đơn' }));
  expect(mocks.go).toHaveBeenLastCalledWith('invoice', { focus: 'adjustment' });
});
it('keeps notifications unread and shows rejection when the server refuses marking read', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementation(async (_url, init) =>
      init?.method === 'POST'
        ? json({}, 403)
        : json(
            page([
              { id, taskId: id, event: 'rework', readAt: null, createdAt: '2026-11-01T00:00:00Z' },
            ]),
          ),
    );
  setApi(fetcher);
  render(<TaskNotificationsScreen />);
  await screen.findByText('Yêu cầu làm lại');
  fireEvent.click(screen.getByText('Đánh dấu đã đọc'));
  await screen.findByText(/Tài khoản không được phép/);
  expect(screen.getByText('Chưa đọc')).toBeTruthy();
  expect(mocks.go).not.toHaveBeenCalled();
});
it('creates a real task with Vietnam offset and rejects impossible calendar dates before mutation', async () => {
  mocks.role = 'Owner';
  const saved = vi.fn();
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementation(async (_url, init) =>
      json(init?.method === 'POST' ? task : [{ id, label: 'Cơ sở mẫu kiểm thử' }]),
    );
  setApi(fetcher);
  render(<TaskWorkForm onCancel={vi.fn()} onSaved={saved} />);
  await screen.findByText('Cơ sở mẫu kiểm thử');
  fireEvent.change(screen.getByLabelText('Cơ sở'), { target: { value: id } });
  fireEvent.change(screen.getByLabelText('Tên công việc'), { target: { value: 'Kiểm tra' } });
  fireEvent.change(screen.getByLabelText('Yêu cầu & kết quả cần đạt'), {
    target: { value: 'Theo checklist' },
  });
  const date = screen.getByLabelText('Thời hạn (dd/MM/yyyy HH:mm, giờ Việt Nam)');
  fireEvent.change(date, { target: { value: '30/02/2027 09:00' } });
  fireEvent.click(screen.getByText('Lưu công việc'));
  expect(screen.getByText(/Nhập thời hạn/)).toBeTruthy();
  expect(saved).not.toHaveBeenCalled();
  fireEvent.change(date, { target: { value: '28/02/2027 09:00' } });
  fireEvent.click(screen.getByText('Lưu công việc'));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  const post = fetcher.mock.calls.find(([, init]) => init?.method === 'POST')!;
  expect(JSON.parse(post[1]!.body as string).work.dueAt).toBe('2027-02-28T09:00:00+07:00');
});
it('creates a task with a scoped room and asset and clears the target when location changes', async () => {
  mocks.role = 'Owner';
  const saved = vi.fn();
  const anotherLocation = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
    if (init?.method === 'POST') return json(task);
    const path = String(url);
    if (path.includes('/targets/assets')) return json(page([{ id: fileId, name: 'Quạt' }]));
    if (path.endsWith('/rooms')) return json([{ id: fileId, label: 'Phòng 101' }]);
    return json([
      { id, label: 'Cơ sở A' },
      { id: anotherLocation, label: 'Cơ sở B' },
    ]);
  });
  setApi(fetcher);
  render(<TaskWorkForm onCancel={vi.fn()} onSaved={saved} />);
  await screen.findByText('Cơ sở A');
  fireEvent.change(screen.getByLabelText('Cơ sở'), { target: { value: anotherLocation } });
  fireEvent.change(screen.getByLabelText('Phạm vi công việc'), { target: { value: 'room' } });
  await screen.findByText('Phòng 101');
  fireEvent.change(screen.getByLabelText('Phòng'), { target: { value: fileId } });
  await screen.findByText('Quạt');
  fireEvent.change(screen.getByLabelText('Tài sản (tùy chọn)'), { target: { value: fileId } });
  fireEvent.change(screen.getByLabelText('Cơ sở'), { target: { value: id } });
  expect(screen.queryByLabelText('Phòng')).toBeNull();
  fireEvent.change(screen.getByLabelText('Phạm vi công việc'), { target: { value: 'room' } });
  await screen.findByText('Phòng 101');
  fireEvent.change(screen.getByLabelText('Phòng'), { target: { value: fileId } });
  await screen.findByText('Quạt');
  fireEvent.change(screen.getByLabelText('Tài sản (tùy chọn)'), { target: { value: fileId } });
  fireEvent.change(screen.getByLabelText('Tên công việc'), { target: { value: 'Kiểm tra' } });
  fireEvent.change(screen.getByLabelText('Yêu cầu & kết quả cần đạt'), {
    target: { value: 'Theo checklist' },
  });
  fireEvent.change(screen.getByLabelText('Thời hạn (dd/MM/yyyy HH:mm, giờ Việt Nam)'), {
    target: { value: '28/02/2027 09:00' },
  });
  fireEvent.click(screen.getByText('Lưu công việc'));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  const post = fetcher.mock.calls.find(([, init]) => init?.method === 'POST')!;
  expect(JSON.parse(post[1]!.body as string)).toMatchObject({
    locationId: id,
    work: { target: { roomId: fileId, assetId: fileId } },
  });
});

it('validates password confirmation and keeps the session when the server rejects the change', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json({}, 400));
  setApi(fetcher);
  render(<AccountSecurityScreen />);
  fireEvent.change(screen.getByLabelText('Mật khẩu hiện tại'), {
    target: { value: 'Synthetic-Old!2026' },
  });
  fireEvent.change(screen.getByLabelText('Mật khẩu mới'), {
    target: { value: 'Synthetic-New!2026' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Đổi mật khẩu' }));
  expect(fetcher).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Xác nhận mật khẩu mới'), {
    target: { value: 'Synthetic-New!2026' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Đổi mật khẩu' }));
  await screen.findByText(/Mật khẩu hiện tại không đúng hoặc mật khẩu mới chưa đáp ứng yêu cầu/);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(mocks.logout).not.toHaveBeenCalled();
  expect(mocks.replace).not.toHaveBeenCalled();
});
it('toggles each password independently and validates length before sending', async () => {
  const fetcher = vi.fn<typeof fetch>();
  setApi(fetcher);
  render(<AccountSecurityScreen />);
  const current = screen.getByLabelText('Mật khẩu hiện tại');
  const password = screen.getByLabelText('Mật khẩu mới');
  const confirm = screen.getByLabelText('Xác nhận mật khẩu mới');
  for (const [field, label] of [
    [current, 'mật khẩu hiện tại'],
    [password, 'mật khẩu mới'],
    [confirm, 'xác nhận mật khẩu mới'],
  ] as const) {
    expect(field.getAttribute('type')).toBe('password');
    fireEvent.click(screen.getByLabelText(`Hiện ${label}`));
    expect(field.getAttribute('type')).toBe('text');
    fireEvent.click(screen.getByLabelText(`Ẩn ${label}`));
    expect(field.getAttribute('type')).toBe('password');
  }
  fireEvent.change(current, { target: { value: 'Synthetic-Old!2026' } });
  for (const [value, message] of [
    ['Short!1', 'ít nhất 12 ký tự'],
    ['A'.repeat(1025), 'vượt quá độ dài cho phép'],
  ] as const) {
    fireEvent.change(password, { target: { value } });
    fireEvent.change(confirm, { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'Đổi mật khẩu' }));
    expect(screen.getByRole('alert').textContent).toContain(message);
    expect(fetcher).not.toHaveBeenCalled();
  }
  fireEvent.click(screen.getByLabelText('Hiện mật khẩu hiện tại'));
  await act(async () => mocks.onStateChange?.('background'));
  expect(current.getAttribute('type')).toBe('password');
});
it('clears password fields in the background and logs out only after a successful server change', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
  setApi(fetcher);
  render(<AccountSecurityScreen />);
  fireEvent.change(screen.getByLabelText('Mật khẩu hiện tại'), {
    target: { value: 'Synthetic-Old!2026' },
  });
  await act(async () => mocks.onStateChange?.('background'));
  expect((screen.getByLabelText('Mật khẩu hiện tại') as HTMLInputElement).value).toBe('');
  fireEvent.change(screen.getByLabelText('Mật khẩu hiện tại'), {
    target: { value: 'Synthetic-Old!2026' },
  });
  fireEvent.change(screen.getByLabelText('Mật khẩu mới'), {
    target: { value: 'Synthetic-New!2026' },
  });
  fireEvent.change(screen.getByLabelText('Xác nhận mật khẩu mới'), {
    target: { value: 'Synthetic-New!2026' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Đổi mật khẩu' }));
  fireEvent.click(screen.getByRole('button', { name: 'Đổi mật khẩu' }));
  await waitFor(() => expect(mocks.logout).toHaveBeenCalledTimes(1));
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(JSON.parse(fetcher.mock.calls[0]![1]!.body as string)).toEqual({
    currentPassword: 'Synthetic-Old!2026',
    newPassword: 'Synthetic-New!2026',
  });
  expect(mocks.replace).toHaveBeenCalledWith('/');
  expect((screen.getByLabelText('Mật khẩu mới') as HTMLInputElement).value).toBe('');
});

const tenantContract = {
  id,
  roomId: id,
  roomNumber: 'T.101',
  locationName: 'Cơ sở của tôi',
  status: 'Active',
  kind: 'Main',
  startDate: '2026-11-01',
  endDate: '2027-11-01',
  monthlyRent: '3000000',
};
const tenantRoomDetail = { ...tenantContract, requiredDeposit: '6000000', occupants: [] };
const tenantHandover = {
  status: 'Confirmed',
  tenantConfirmedAt: null,
  snapshot: {
    date: '2026-11-01',
    roomCondition: 'Hiện trạng đã ghi nhận',
    keysAndAccess: 'Hai chìa khóa',
    electricity: { value: '125.5' },
    water: { value: '32' },
    assets: [{ id: 'asset', name: 'Điều hòa', observedCondition: 'Hoạt động' }],
  },
};
it('loads My Room through authorized contracts without requesting handover or Staff capture data', async () => {
  mocks.role = 'Tenant';
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    const path = String(url);
    if (path.includes('/contracts?')) return json(page([tenantContract]));
    if (path.endsWith('/handover')) return json(tenantHandover);
    return json({
      ...tenantRoomDetail,
      occupants: [{ id: 'occupant', label: 'Người cùng ở được cấp quyền', representative: false }],
      citizenIdentityNumber: 'PRIVATE-ID-MUST-NOT-RENDER',
    });
  });
  setApi(fetcher);
  render(<TenantRoomScreen />);
  await screen.findByText('Phòng T.101');
  expect(screen.queryByText('Điều hòa: Hoạt động')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Thành viên trong phòng' }));
  expect(screen.getByText('Người cùng ở được cấp quyền')).toBeTruthy();
  expect(screen.queryByText('PRIVATE-ID-MUST-NOT-RENDER')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Thông tin bàn giao' })).toBeNull();
  expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/handover'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Xem hợp đồng và quyền lợi' }));
  expect(mocks.go).toHaveBeenLastCalledWith('contract', { contractId: id, section: 'overview' });
  expect(fetcher.mock.calls.every(([url]) => !String(url).includes('/capture/'))).toBe(true);
});
it('renders the complete compact room summary without a selector or pagination for one contract', async () => {
  mocks.role = 'Tenant';
  setApi(
    vi
      .fn<typeof fetch>()
      .mockImplementation(async (url) =>
        String(url).includes('/contracts?')
          ? json(page([tenantContract]))
          : String(url).endsWith('/handover')
            ? json(tenantHandover)
            : json(tenantRoomDetail),
      ),
  );
  render(<TenantRoomScreen />);
  await screen.findByText('Phòng T.101');
  expect(screen.queryByText('125.5 kWh')).toBeNull();
  expect(screen.queryByText('Hai chìa khóa')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Thông tin bàn giao' })).toBeNull();
  expect(screen.queryByText('32 m³')).toBeNull();
  expect(screen.getByText(/^3\.000\.000\s₫$/)).toBeTruthy();
  expect(screen.getByText(/^6\.000\.000\s₫$/)).toBeTruthy();
  expect(screen.getAllByText('01/11/2026').length).toBeGreaterThan(0);
  expect(screen.queryByText('Chưa có thông tin thành viên.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Thành viên trong phòng' }));
  expect(screen.getByText('Chưa có thông tin thành viên.')).toBeTruthy();
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.queryByText('Tải lại dữ liệu')).toBeNull();
  expect(screen.queryByLabelText('Trang hợp đồng sau')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Xem hợp đồng và quyền lợi' }));
  expect(mocks.go).toHaveBeenLastCalledWith('contract', { contractId: id, section: 'overview' });
});
it('waits for the selected contract and never requests the removed handover preview', async () => {
  mocks.role = 'Tenant';
  let resolveDetail!: (response: Response) => void;
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    if (String(url).includes('/contracts?')) return json(page([tenantContract]));
    if (String(url).endsWith('/handover'))
      return json({ code: 'contract_resource_not_found' }, 404);
    return new Promise<Response>((resolve) => {
      resolveDetail = resolve;
    });
  });
  setApi(fetcher);
  render(<TenantRoomScreen />);
  await waitFor(() => expect(resolveDetail).toBeDefined());
  expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/handover'))).toBe(false);
  await act(async () => resolveDetail(json(tenantRoomDetail)));
  await screen.findByRole('button', { name: 'Thành viên trong phòng' });
  expect(screen.queryByRole('button', { name: 'Thông tin bàn giao' })).toBeNull();
  expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/handover'))).toBe(false);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByText('Chưa có biên bản bàn giao')).toBeNull();
});
it.each([403, 404, 401])(
  'keeps contract lookup errors (%s) as errors and never reads handover',
  async (status) => {
    mocks.role = 'Tenant';
    const fetcher = vi
      .fn<typeof fetch>()
      .mockImplementation(async (url) =>
        String(url).includes('/contracts?')
          ? json(page([tenantContract]))
          : json({ secret: 'PRIVATE' }, status),
      );
    setApi(fetcher);
    render(<TenantRoomScreen />);
    await screen.findByRole('alert');
    expect(screen.queryByText('Chưa có biên bản bàn giao')).toBeNull();
    expect(screen.queryByText('PRIVATE')).toBeNull();
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/handover'))).toBe(false);
  },
);
it('requires an explicit choice for multiple contracts and never silently switches after removal', async () => {
  mocks.role = 'Tenant';
  const secondId = '00000000-0000-0000-0000-000000000002';
  const second = { ...tenantContract, id: secondId, startDate: '2026-10-01' };
  let items = [tenantContract, second];
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    if (String(url).includes('/contracts?')) return json(page(items));
    if (String(url).endsWith('/handover')) return json(tenantHandover);
    const contractId = String(url).split('/').pop();
    return json({
      ...tenantRoomDetail,
      id: contractId,
      occupants: [
        {
          id: 'person',
          label: contractId === id ? 'Người hợp đồng A' : 'Người hợp đồng B',
          representative: true,
        },
      ],
    });
  });
  setApi(fetcher);
  render(<TenantRoomScreen />);
  const selector = await screen.findByLabelText('Chọn hợp đồng đang thuê');
  expect(fetcher.mock.calls.every(([url]) => String(url).includes('/contracts?'))).toBe(true);
  expect(screen.getByRole('option', { name: /01\/10\/2026/ })).toBeTruthy();
  fireEvent.change(selector, { target: { value: secondId } });
  await screen.findByText('Phòng T.101');
  fireEvent.click(screen.getByRole('button', { name: 'Thành viên trong phòng' }));
  await screen.findByText('Người hợp đồng B');
  fireEvent.click(screen.getByRole('button', { name: 'Xem hợp đồng và quyền lợi' }));
  expect(mocks.go).toHaveBeenLastCalledWith('contract', {
    contractId: secondId,
    section: 'overview',
  });
  fireEvent.change(selector, { target: { value: id } });
  expect(screen.queryByText('Người hợp đồng B')).toBeNull();
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Thành viên trong phòng' }).getAttribute('aria-expanded'),
    ).toBe('false'),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Thành viên trong phòng' }));
  await screen.findByText('Người hợp đồng A');
  items = [second];
  await waitFor(() => expect(screen.queryByText('Đang tải bàn giao…')).toBeNull());
  fireEvent.click(screen.getByLabelText('Tải lại phòng của tôi'));
  await screen.findByText(/Hợp đồng đã chọn không còn trên trang này/);
  expect(screen.queryByText('Người hợp đồng B')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Xem hợp đồng và quyền lợi' })).toBeNull();
  fireEvent.change(screen.getByLabelText('Chọn hợp đồng đang thuê'), {
    target: { value: secondId },
  });
  await screen.findByRole('button', { name: 'Thành viên trong phòng' });
  fireEvent.click(screen.getByRole('button', { name: 'Thành viên trong phòng' }));
  await screen.findByText('Người hợp đồng B');
});
it.each([null, {}, { items: null }, page([{ ...tenantContract, id: '../invalid' }])])(
  'rejects an invalid list response without requesting a contract (%j)',
  async (payload) => {
    mocks.role = 'Tenant';
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => json(payload));
    setApi(fetcher);
    render(<TenantRoomScreen />);
    await screen.findByRole('alert');
    expect(screen.queryByText('Chưa có hợp đồng đang hiệu lực trên trang này.')).toBeNull();
    expect(fetcher.mock.calls.every(([url]) => String(url).includes('/contracts?'))).toBe(true);
  },
);
it.each([
  null,
  { ...tenantRoomDetail, id: '00000000-0000-0000-0000-000000000002' },
  { ...tenantRoomDetail, occupants: {} },
])('rejects malformed or mismatched detail (%j) before handover', async (payload) => {
  mocks.role = 'Tenant';
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementation(async (url) =>
      String(url).includes('/contracts?') ? json(page([tenantContract])) : json(payload),
    );
  setApi(fetcher);
  render(<TenantRoomScreen />);
  await screen.findByRole('alert');
  expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/handover'))).toBe(false);
});
it('shows a retry for contract detail server errors and recovers without inventing data', async () => {
  mocks.role = 'Tenant';
  let failed = true;
  setApi(
    vi
      .fn<typeof fetch>()
      .mockImplementation(async (url) =>
        String(url).includes('/contracts?')
          ? json(page([tenantContract]))
          : failed
            ? json({}, 503)
            : json(tenantRoomDetail),
      ),
  );
  render(<TenantRoomScreen />);
  await screen.findByRole('alert');
  expect(screen.queryByText('Phòng T.101')).toBeNull();
  failed = false;
  fireEvent.click(screen.getByText('Thử lại'));
  await screen.findByText('Phòng T.101');
});
it('renders nullable occupants without inventing people or showing removed asset previews', async () => {
  mocks.role = 'Tenant';
  const assets = Array.from({ length: 8 }, (_, index) => ({
    id: String(index),
    name: `Tài sản ${index}`,
    observedCondition: 'Tốt',
  }));
  setApi(
    vi
      .fn<typeof fetch>()
      .mockImplementation(async (url) =>
        String(url).includes('/contracts?')
          ? json(page([tenantContract]))
          : String(url).endsWith('/handover')
            ? json({ ...tenantHandover, snapshot: { ...tenantHandover.snapshot, assets } })
            : json({ ...tenantRoomDetail, occupants: null }),
      ),
  );
  render(<TenantRoomScreen />);
  await screen.findByRole('button', { name: 'Thành viên trong phòng' });
  expect(screen.queryByText('Tài sản 2: Tốt')).toBeNull();
  expect(screen.queryByText('Tài sản 3: Tốt')).toBeNull();
  expect(screen.queryByText('Xem thêm 5 tài sản trong biên bản.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Thành viên trong phòng' }));
  expect(screen.getByText('Chưa có thông tin thành viên.')).toBeTruthy();
});
it('does not load private room details when no active rental contract exists', async () => {
  mocks.role = 'Tenant';
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementation(async () => json(page([{ ...tenantContract, kind: 'Holding' }])));
  setApi(fetcher);
  render(<TenantRoomScreen />);
  await screen.findByText('Chưa có hợp đồng đang hiệu lực trên trang này.');
  expect(fetcher.mock.calls.every(([url]) => String(url).includes('/contracts?'))).toBe(true);
});
it('shows a real empty Active page without requesting detail or handover', async () => {
  mocks.role = 'Tenant';
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => json(page([])));
  setApi(fetcher);
  render(<TenantRoomScreen />);
  await screen.findByText('Chưa có hợp đồng đang hiệu lực trên trang này.');
  expect(fetcher.mock.calls.every(([url]) => String(url).includes('/contracts?'))).toBe(true);
});
it('shows a compact network error and reloads all room queries from the header', async () => {
  mocks.role = 'Tenant';
  let offline = true;
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    if (offline) throw new TypeError('SYNTHETIC-NETWORK-DETAIL');
    return String(url).includes('/contracts?')
      ? json(page([tenantContract]))
      : String(url).endsWith('/handover')
        ? json(tenantHandover)
        : json(tenantRoomDetail);
  });
  setApi(fetcher);
  render(<TenantRoomScreen />);
  await screen.findByRole('alert', {}, { timeout: 3000 });
  expect(screen.queryByText('SYNTHETIC-NETWORK-DETAIL')).toBeNull();
  offline = false;
  fireEvent.click(screen.getByLabelText('Tải lại phòng của tôi'));
  await screen.findByText('Phòng T.101');
  expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/handover'))).toBe(false);
  expect(screen.queryByRole('alert')).toBeNull();
});
it('uses compact pagination for larger results and keeps selection explicit on the next page', async () => {
  mocks.role = 'Tenant';
  const secondId = '00000000-0000-0000-0000-000000000002';
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    if (String(url).includes('/contracts?'))
      return json({
        ...page([
          String(url).includes('page=2') ? { ...tenantContract, id: secondId } : tenantContract,
        ]),
        page: String(url).includes('page=2') ? 2 : 1,
        totalCount: 21,
      });
    if (String(url).endsWith('/handover')) return json(tenantHandover);
    return json(tenantRoomDetail);
  });
  setApi(fetcher);
  render(<TenantRoomScreen />);
  fireEvent.change(await screen.findByLabelText('Chọn hợp đồng đang thuê'), {
    target: { value: id },
  });
  await screen.findByRole('button', { name: 'Thành viên trong phòng' });
  fireEvent.click(screen.getByLabelText('Trang hợp đồng sau'));
  await screen.findByText(/Hợp đồng đã chọn không còn trên trang này/);
  expect(screen.getByText('Trang 2 / 2')).toBeTruthy();
  expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/' + secondId))).toBe(false);
});
it('shows room authorization errors without exposing rejected private data', async () => {
  mocks.role = 'Tenant';
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementation(async (url) =>
      String(url).includes('/contracts?')
        ? json(page([tenantContract]))
        : json({ privateName: 'OTHER-TENANT-SECRET' }, 403),
    );
  setApi(fetcher);
  render(<TenantRoomScreen />);
  await screen.findAllByText(/Tài khoản không được phép/);
  expect(screen.queryByText('OTHER-TENANT-SECRET')).toBeNull();
});
it('shows confirmed readings and requests evidence only through Tenant-authorized private bytes', async () => {
  mocks.role = 'Tenant';
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) =>
    String(url).endsWith(`/tenant/meter-readings/${id}/evidence?variant=preview`)
      ? json({ privatePhotoUrl: 'MUST-NOT-LEAK' }, 403)
      : json(
          page([
            {
              id,
              roomId: id,
              roomNumber: 'T.101',
              locationName: 'Cơ sở của tôi',
              billingPeriod: '2026-11-01',
              status: 'Confirmed',
              utilityType: 'Electricity',
              purpose: 'Periodic',
              meterCode: 'SYNTHETIC-METER',
              readingDate: '2026-11-01',
              previousValue: '100',
              confirmedValue: '125.5',
              consumption: '25.5',
              confirmedAt: '2026-11-01T03:00:00Z',
            },
          ]),
        ),
  );
  setApi(fetcher);
  render(<TenantMeterHistoryScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Tháng 11/2026' }));
  await screen.findByText('125,5 kWh');
  expect(screen.getByText('Tiêu thụ: 25,5 kWh')).toBeTruthy();
  expect(screen.queryByText(/999999/)).toBeNull();
  expect(fetcher.mock.calls.every(([url]) => String(url).includes('/tenant/meter-readings?'))).toBe(
    true,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Xem ảnh bằng chứng' }));
  await screen.findByRole('alert');
  expect(fetcher.mock.calls.map(([url]) => String(url))).toContain(
    `https://api.example.invalid/api/v1/tenant/meter-readings/${id}/evidence?variant=preview`,
  );
  expect(fetcher.mock.calls.every(([url]) => !String(url).includes('/capture/'))).toBe(true);
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.queryByText('MUST-NOT-LEAK')).toBeNull();
});
it('uses reporting lookups and submits the actual Tenant incident API', async () => {
  mocks.role = 'Tenant';
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
    if (init?.method === 'POST')
      return json({ incidentId: fileId, workOrderId: null, resourceId: null }, 201);
    if (String(url).includes('reporting-rooms'))
      return json(
        page([
          {
            roomId: id,
            roomNumber: 'T.101',
            locationId: id,
            locationName: 'Cơ sở của tôi',
          },
        ]),
      );
    return json(page([]));
  });
  setApi(fetcher);
  render(<TenantIncidentScreen />);
  await screen.findByText('Phòng T.101');
  fireEvent.change(screen.getByLabelText('Mô tả sự cố'), {
    target: { value: 'Ống nước bị vỡ trong phòng' },
  });
  fireEvent.click(screen.getByText('Gửi báo cáo'));
  await waitFor(() =>
    expect(mocks.go).toHaveBeenCalledWith('incident-detail', { incidentId: fileId }),
  );
  expect(
    fetcher.mock.calls.some(
      ([url, init]) => String(url).endsWith('/api/v1/incidents') && init?.method === 'POST',
    ),
  ).toBe(true);
});
it('loads real incident requests and preserves the adjustment destination', async () => {
  mocks.role = 'Tenant';
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json(page([])));
  setApi(fetcher);
  render(<TenantRequestsScreen />);
  await screen.findByText('Không có báo cáo phù hợp');
  fireEvent.click(screen.getByText('Yêu cầu điều chỉnh hóa đơn'));
  expect(mocks.go).toHaveBeenLastCalledWith('invoice', { focus: 'adjustment' });
  expect(fetcher.mock.calls.some(([url]) => String(url).includes('/api/v1/incidents?'))).toBe(true);
});
it('uses the residence API empty state without unsupported draft fields', async () => {
  mocks.role = 'Tenant';
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => json(page([])));
  setApi(fetcher);
  render(<TenantResidenceScreen />);
  await screen.findByText('Chưa có hồ sơ theo dõi tạm trú.');
  expect(screen.queryByLabelText('Thông tin kết quả (bản nháp)')).toBeNull();
  expect(fetcher.mock.calls.some(([url]) => String(url).includes('/api/v1/residence-tasks?'))).toBe(
    true,
  );
  expect(fetcher.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
});
it('opens the notified Staff debt through the location-scoped API without exposing financial details', async () => {
  mocks.invoiceId = fileId;
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
    json(
      page([
        {
          invoiceId: fileId,
          locationId: id,
          roomId: id,
          locationName: 'Synthetic location',
          roomNumber: 'D-101',
          billingPeriod: '2026-12-01',
          dueDate: '2026-12-05',
          outstandingAmount: '120000',
          overdueDays: 8,
          paidAmount: 'PRIVATE-FINANCE',
        },
        {
          invoiceId: fileId,
          locationId: fileId,
          roomNumber: 'WRONG-LOCATION',
          outstandingAmount: '999999',
        },
      ]),
    ),
  );
  setApi(fetcher);
  render(<StaffDebtNoticeScreen />);
  await screen.findByText('Phòng D-101', { exact: false });
  expect(screen.queryByText(/PRIVATE-FINANCE|WRONG-LOCATION/)).toBeNull();
  expect(
    fetcher.mock.calls.some(([url]) => {
      const u = new URL(String(url));
      return (
        u.pathname === '/api/v1/debts' &&
        u.searchParams.get('locationId') === id &&
        u.searchParams.get('invoiceIds') === fileId
      );
    }),
  ).toBe(true);
  expect(fetcher.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
});
it('opens a notification residence member outside the first queue page without selecting another member', async () => {
  mocks.role = 'Tenant';
  mocks.contractId = id;
  mocks.residentId = fileId;
  const target = {
    contractId: id,
    residentId: fileId,
    locationId: id,
    roomId: id,
    roomNumber: 'TARGET-101',
    residentLabel: 'Synthetic target member',
    residentRole: 'Representative',
    tenantUserId: 'synthetic-tenant',
    residenceFrom: '2026-11-01',
    actualResidenceFrom: '2026-11-01',
    status: 'Pending',
    hasEvidence: false,
    evidence: [],
    resultAt: null,
    ownerConfirmed: false,
    ownerConfirmedAt: null,
    history: [],
    reference: 'test-v1',
  };
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    const path = new URL(String(url)).pathname;
    if (path === `/api/v1/residence-tasks/${id}/${fileId}`) return json(target);
    return json(page([]));
  });
  setApi(fetcher);
  render(<TenantResidenceScreen />);
  await screen.findByText('TARGET-101', { exact: false });
  expect(
    fetcher.mock.calls.some(([url]) => String(url).endsWith(`/residence-tasks/${id}/${fileId}`)),
  ).toBe(true);
  expect(screen.queryByText('Chưa có hồ sơ theo dõi tạm trú.')).toBeNull();
  expect(fetcher.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
});
it('does not fall back to the first residence when a notification member is no longer accessible', async () => {
  mocks.role = 'Tenant';
  mocks.contractId = id;
  mocks.residentId = fileId;
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementation(async (url) =>
      new URL(String(url)).pathname.endsWith(`/${fileId}`) ? json({}, 404) : json(page([])),
    );
  setApi(fetcher);
  render(<TenantResidenceScreen />);
  await screen.findByRole('alert');
  expect(screen.queryByText('Cập nhật kết quả đăng ký')).toBeNull();
});
it('uses the account profile endpoint without exposing identifiers and confirms logout', async () => {
  mocks.role = 'Tenant';
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    const { pathname } = new URL(String(url));
    if (pathname === '/api/v1/contracts') return json(page([]));
    if (pathname !== '/api/v1/account/profile') return json({}, 404);
    return json({
      roles: ['Tenant'],
      userId: 'PRIVATE-USER',
      fullName: 'Synthetic Tenant',
      phone: null,
      email: null,
      isActive: true,
      version: 'PRIVATE-VERSION',
      sessionId: 'PRIVATE-SESSION',
    });
  });
  setApi(fetcher);
  render(<ProfileScreen />);
  await screen.findByText('Tài khoản đang hoạt động');
  expect(fetcher.mock.calls[0][0]).toBe('https://api.example.invalid/api/v1/account/profile');
  expect(screen.queryByText(/PRIVATE-USER|PRIVATE-SESSION|PRIVATE-VERSION/)).toBeNull();
  fireEvent.click(screen.getByText('Đăng xuất'));
  fireEvent.click(screen.getByText('Ở lại'));
  expect(mocks.logout).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Đăng xuất'));
  fireEvent.click(screen.getAllByText('Đăng xuất').at(-1)!);
  await waitFor(() => expect(mocks.logout).toHaveBeenCalledOnce());
  expect(mocks.replace).toHaveBeenCalledWith('/');
});
it('consolidates verified payment references and outstanding invoices without synthesizing payment', async () => {
  mocks.role = 'Tenant';
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) =>
    String(url).includes('/payment-history?')
      ? json(
          page([
            {
              id,
              invoiceId: id,
              roomNumber: 'T.101',
              locationId: id,
              roomId: id,
              verificationSource: 'OwnerBankStatement',
              locationName: 'Cơ sở của tôi',
              billingPeriod: '2026-11-01',
              amount: '100000',
              paidAt: '2026-11-01T01:00:00Z',
              paidBy: 'Người trả được cấp quyền',
              bankReference: 'BANK-VERIFIED-REF',
            },
          ]),
        )
      : json(
          page([
            {
              invoiceId: fileId,
              roomNumber: 'T.101',
              locationId: id,
              roomId: id,
              payableAmount: '300000',
              paymentStatus: 'Unpaid',
              locationName: 'Cơ sở của tôi',
              billingPeriod: '2026-11-01',
              outstandingAmount: '200000',
              paidAmount: '100000',
              dueDate: '2026-11-03',
              overdueDays: 1,
            },
          ]),
        ),
  );
  setApi(fetcher);
  render(<TenantPaymentHistoryScreen />);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Khoản thanh toán phòng T.101, xem chi tiết' }),
  );
  expect(screen.getByText('Owner đối soát sao kê')).toBeTruthy();
  expect(screen.queryByText(/BANK-VERIFIED-REF/)).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: 'Công nợ' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Công nợ phòng T.101, xem chi tiết' }));
  expect(screen.getAllByText('200.000 ₫', { exact: false }).length).toBeGreaterThan(0);
  fireEvent.click(screen.getByText('Xem hóa đơn'));
  expect(mocks.go).toHaveBeenLastCalledWith('invoice', {
    invoiceId: fileId,
    returnTo: 'billing-history',
    historyTab: 'outstanding',
  });
  expect(fetcher.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
});
it('suppresses stale transfer instructions when the outstanding amount has changed', async () => {
  mocks.role = 'Tenant';
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) =>
    json(
      String(url).endsWith('/payment')
        ? {
            invoiceId: id,
            paymentStatus: 'Unpaid',
            payableAmount: '100000',
            outstandingAmount: '50000',
            paidAmount: '50000',
            dueDate: '2026-11-05',
            overdueDays: 0,
            history: [],
          }
        : {
            invoiceId: id,
            outstandingAmount: '100000',
            accountNumber: '123',
            accountHolder: 'Synthetic',
            bankIdentifier: 'TEST',
            transferDescription: 'Synthetic',
            availability: 'Available',
            qrImageDataUri: 'data:image/png;base64,old',
          },
    ),
  );
  setApi(fetcher);
  render(<TenantPaymentPanel invoiceId={id} />);
  await screen.findByText('Đã thanh toán một phần');
  await screen.findByText(/Thông tin chuyển khoản đang thay đổi/);
  expect(screen.getByText(/Thông tin chuyển khoản đang thay đổi/)).toBeTruthy();
  expect(screen.queryByText('Sao chép số tiền')).toBeNull();
});
it('automatically replaces a stale QR with the current outstanding amount', async () => {
  mocks.role = 'Tenant';
  let instructionsRequests = 0;
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) =>
    json(
      String(url).endsWith('/payment')
        ? {
            invoiceId: id,
            paymentStatus: 'Unpaid',
            payableAmount: '100000',
            outstandingAmount: '50000',
            paidAmount: '50000',
            dueDate: '2026-11-05',
            overdueDays: 0,
            history: [],
          }
        : {
            invoiceId: id,
            outstandingAmount: ++instructionsRequests === 1 ? '100000' : '50000',
            accountNumber: '123456789',
            accountHolder: 'Synthetic',
            bankIdentifier: 'TEST',
            transferDescription: 'BH12345678',
            availability: 'Available',
            qrImageDataUri:
              instructionsRequests === 1
                ? 'data:image/png;base64,old'
                : 'data:image/png;base64,new',
          },
    ),
  );
  setApi(fetcher);
  render(<TenantPaymentPanel invoiceId={id} />);
  const qr = await screen.findByAltText('QR chuyển khoản hóa đơn');
  expect(qr.getAttribute('src')).toBe('data:image/png;base64,new');
  expect(instructionsRequests).toBe(2);
  fireEvent.click(screen.getByLabelText('Sao chép số tiền'));
  await waitFor(() =>
    expect(mocks.copy).toHaveBeenCalledWith('50000', { android: { isSensitive: true } }),
  );
});
it('checks image content and size locally and preserves large monetary amounts exactly', () => {
  expect(validateIncidentPhoto(new Uint8Array([1, 2, 3]))).toMatch(/PNG hoặc JPEG/);
  expect(validateIncidentPhoto(new Uint8Array(5_000_001))).toMatch(/5\.000\.000/);
  expect(validateIncidentPhoto(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]))).toBe('');
  expect(validateIncidentPhoto(new Uint8Array([255, 216, 255]))).toBe('');
  expect(validateIncidentPhoto(new Uint8Array())).not.toBe('');
  expect(positiveAmount('0.00')).toBe(false);
  expect(sameAmount('9007199254740993.00', '9007199254740993')).toBe(true);
  expect(sameAmount('9007199254740993', '9007199254740992')).toBe(false);
});
it('clears earlier tenancy details immediately when the authenticated API changes', async () => {
  mocks.role = 'Tenant';
  const first = vi.fn<typeof fetch>().mockImplementation(async (url) =>
    String(url).includes('/contracts?')
      ? json(page([tenantContract]))
      : String(url).endsWith('/handover')
        ? json(null)
        : json({
            ...tenantRoomDetail,
            occupants: [
              { id: 'private', label: 'Earlier account occupant', representative: false },
            ],
          }),
  );
  setApi(first);
  const view = render(<TenantRoomScreen />);
  await screen.findByRole('button', { name: 'Thành viên trong phòng' });
  fireEvent.click(screen.getByRole('button', { name: 'Thành viên trong phòng' }));
  await screen.findByText('Earlier account occupant');
  mocks.actor = 'new-tenant';
  setApi(vi.fn<typeof fetch>(() => new Promise(() => {})));
  view.rerender(<TenantRoomScreen />);
  expect(screen.queryByText('Earlier account occupant')).toBeNull();
  expect(screen.queryByText('Phòng T.101')).toBeNull();
});
it('keeps this month honest and routes older obligations to the dedicated invoice list', async () => {
  mocks.role = 'Tenant';
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    const path = String(url);
    if (path.includes('/debts?'))
      return json(page([{ invoiceId: id, outstandingAmount: '75000', overdueDays: 4 }]));
    if (path.endsWith('/payment'))
      return json({
        paymentStatus: 'Unpaid',
        paidAmount: '25000',
        outstandingAmount: '75000',
        overdueDays: 4,
      });
    if (path.endsWith('/invoices/' + id))
      return json({
        id,
        billingPeriod: '2026-10-01',
        dueDate: '2026-10-31',
        total: '100000',
        status: 'Final',
        lines: [],
      });
    if (path.includes('/contracts?')) return json(page([tenantContract]));
    if (path.endsWith('/expiry-reminders')) return json([]);
    return json(page([]));
  });
  setApi(fetcher);
  render(
    <TenantCurrentRentalContext.Provider value={tenantContract}>
      <TenantHomeScreen />
    </TenantCurrentRentalContext.Provider>,
  );
  await waitFor(() =>
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('/invoices?'))).toBe(true),
  );
  expect(await screen.findByText('Chưa có hóa đơn kỳ này')).toBeTruthy();
  expect(screen.queryByText('Còn hóa đơn kỳ khác cần thanh toán')).toBeNull();
  expect(fetcher.mock.calls.some(([url]) => String(url).includes('/debts?'))).toBe(false);
  // The October debt must not masquerade as the current month's invoice or payment.
  expect(screen.queryByText('Hóa đơn · Kỳ 10/2026')).toBeNull();
  expect(screen.queryByText('Đã thanh toán một phần')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Lịch sử hóa đơn' }));
  expect(mocks.go).toHaveBeenLastCalledWith('invoice', { view: 'history' });
});
it('does not send a Tenant notification into a Staff-only operational task screen', async () => {
  mocks.role = 'Tenant';
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url, init) =>
    init?.method === 'POST'
      ? new Response(null, { status: 204 })
      : String(url).endsWith('/unread-count')
        ? json({ unreadCount: 1 })
        : String(url).endsWith('/target')
          ? json({ objectType: 'OperationalTask', objectId: id })
          : json(
              page([
                {
                  id,
                  category: 'Task',
                  title: 'Thông báo được cấp quyền',
                  relatedObjectType: 'OperationalTask',
                  relatedObjectId: id,
                  deliveryState: 'Unconfigured',
                  summary: 'Thông tin tối thiểu',
                  createdAt: '2026-11-01T01:00:00Z',
                  readAt: null,
                },
              ]),
            ),
  );
  setApi(fetcher);
  render(<NotificationsScreen />);
  await screen.findByText('Thông báo được cấp quyền');
  fireEvent.click(screen.getByRole('button', { name: 'Thông báo được cấp quyền' }));
  await waitFor(() =>
    expect(getToastSnapshot().toast?.message).toMatch(/chưa có màn hình chi tiết trên mobile/),
  );
  expect(mocks.go).not.toHaveBeenCalled();
  expect(fetcher.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true);
});
it('opens the existing invoice selector for adjustment instead of a duplicate draft form', async () => {
  mocks.role = 'Tenant';
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) =>
    String(url).endsWith('/invoices/current-period')
      ? json({
          billingPeriod: businessToday().slice(0, 7) + '-01',
          businessDate: businessToday(),
          hasInvoice: false,
          draftDates: [],
        })
      : json(page([])),
  );
  setApi(fetcher);
  render(<TenantInvoicesScreen intent="adjustment" />);
  await screen.findByText('Chưa có hóa đơn kỳ này');
  expect(screen.getByText(/Chọn hóa đơn cần kiểm tra/)).toBeTruthy();
  expect(
    fetcher.mock.calls.every(
      ([url, init]) =>
        (String(url).includes('/invoices?') || String(url).endsWith('/invoices/current-period')) &&
        (!init?.method || init.method === 'GET'),
    ),
  ).toBe(true);
});
it('updates invoice selection when another authorized deep link is opened in the same route', async () => {
  mocks.role = 'Tenant';
  mocks.invoiceId = id;
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    const path = String(url);
    if (path.endsWith('/invoices/' + id) || path.endsWith('/invoices/' + fileId))
      return json({
        ...adjustmentInvoice,
        id: path.endsWith(fileId) ? fileId : id,
        roomNumber: path.endsWith(fileId) ? 'ROOM-B' : 'ROOM-A',
        locationName: 'Cơ sở kiểm thử',
        billingPeriod: path.endsWith(fileId) ? '2026-12-01' : '2026-11-01',
        status: 'Draft',
        version: 1,
        total: '100000',
        dueDate: '2026-11-20',
        missingInputs: [],
        lines: [],
      });
    return json(page([]));
  });
  setApi(fetcher);
  const view = render(<TenantInvoicesScreen />);
  await screen.findByText('Hóa đơn · Kỳ 11/2026');
  expect(screen.queryByText(/Phòng ROOM-A/)).toBeNull();
  mocks.invoiceId = fileId;
  view.rerender(<TenantInvoicesScreen />);
  expect(screen.queryByText('Hóa đơn · Kỳ 11/2026')).toBeNull();
  await screen.findByText('Hóa đơn · Kỳ 12/2026');
  expect(screen.queryByText(/Phòng ROOM-B/)).toBeNull();
});

it('keeps Draft charges exact, distinguishes utility fields and flags a contradictory free label', async () => {
  mocks.role = 'Tenant';
  mocks.invoiceId = id;
  const base = {
    chargeCode: 'TEST',
    policyId: null,
    policyVersion: null,
    rateDate: '2026-11-01',
    rate: '3500',
    quantity: '12.5',
    occupiedDays: 0,
    periodDays: 0,
    amount: '43750',
    meterReadingId: fileId,
    previousReading: '100',
    confirmedReading: '112.5',
    calculatedAmount: null,
    correctionRequestId: null,
  };
  const invoice = {
    ...adjustmentInvoice,
    id,
    status: 'Draft',
    missingInputs: ['WaterReading'],
    total: '9007199254740993',
    lines: [
      {
        ...base,
        id: 'rent',
        category: 'Rent',
        name: 'Thuê phòng theo hợp đồng',
        occupiedDays: 15,
        periodDays: 30,
      },
      { ...base, id: 'electric', category: 'Electricity', name: 'Điện sinh hoạt' },
      {
        ...base,
        id: 'water',
        category: 'Water',
        name: 'Nước sinh hoạt',
        previousReading: null,
        confirmedReading: null,
        meterReadingId: null,
      },
      { ...base, id: 'fee', category: 'ServiceFee', name: 'Internet miễn phí' },
    ],
  };
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementation(async (url) =>
      json(String(url).endsWith('/invoices/' + id) ? invoice : page([])),
    );
  setApi(fetcher);
  render(<TenantInvoicesScreen />);
  await screen.findByText('Bản nháp');
  expect(screen.getAllByText('9.007.199.254.740.993 ₫', { exact: false })).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'Thuê phòng theo hợp đồng, xem chi tiết' }));
  expect(screen.queryByText('15/30 ngày')).toBeNull();
  expect(screen.queryByText('Ngày tính tiền')).toBeNull();
  expect(screen.queryByText('Áp dụng từ')).toBeNull();
  expect(screen.queryByText('Chỉ số cũ')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Điện sinh hoạt, xem chi tiết' }));
  expect(screen.getByText('12,5 kWh')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Nước sinh hoạt, xem chi tiết' }));
  expect(screen.getAllByText('Chưa có')).toHaveLength(2);
  expect(screen.getByText('12,5 m³')).toBeTruthy();
  expect(screen.queryByText('Chưa xác nhận')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Internet miễn phí, xem chi tiết' }));
  expect(screen.getAllByText('Internet miễn phí').length).toBeGreaterThan(0);
  expect(screen.getByText(/Tên khoản thu gợi ý không thu tiền/)).toBeTruthy();
  expect(screen.queryByText(/0\/0/)).toBeNull();
  expect(screen.queryByText('Đã thanh toán')).toBeNull();
  expect(screen.queryByText('Trang 1')).toBeNull();
  expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/payment'))).toBe(false);
});

it('separates Final issuance from payment obligations, shows approved totals without loading QR or a separate effects list', async () => {
  mocks.role = 'Tenant';
  mocks.invoiceId = id;
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    const path = String(url);
    if (path.endsWith('/invoices/' + id)) return json({ ...adjustmentInvoice, id });
    if (path.endsWith('/payment'))
      return json({
        invoiceId: id,
        paymentStatus: 'Unpaid',
        payableAmount: '90000',
        paidAmount: '20000',
        outstandingAmount: '70000',
        originalIssuedAmount: '100000',
        approvedAdjustmentTotal: '-10000',
        dueDate: '2026-11-01',
        overdueDays: 0,
        pendingReview: false,
        history: [],
      });
    return json(page([]));
  });
  setApi(fetcher);
  render(<TenantInvoicesScreen />);
  await screen.findByText('Đã thanh toán một phần');
  expect(screen.getByText('Đã phát hành')).toBeTruthy();
  expect(screen.getByText('70.000 ₫', { exact: false })).toBeTruthy();
  expect(screen.getByText('Tổng hóa đơn')).toBeTruthy();
  expect(screen.queryByText('Tiền hóa đơn gốc')).toBeNull();
  expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith('/payment'))).toHaveLength(1);
  expect(fetcher.mock.calls.some(([url]) => String(url).includes('transfer-instructions'))).toBe(
    false,
  );
  expect(
    fetcher.mock.calls.filter(([url]) => String(url).includes(`/invoices/${id}/adjustments?`)),
  ).toHaveLength(0);
  fireEvent.click(screen.getByText('Chi tiết thanh toán'));
  expect(screen.getByText('Tiền hóa đơn gốc')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Xem yêu cầu' }));
  expect(mocks.go).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog')).toBeTruthy();
  await screen.findByText('Chưa có yêu cầu điều chỉnh.');
  expect(screen.getByText('−10.000 ₫')).toBeTruthy();
  expect(screen.queryByRole('tab')).toBeNull();
  expect(fetcher.mock.calls.some(([url]) => String(url).includes('/adjustments?'))).toBe(false);
  expect(screen.queryByRole('button', { name: 'Trang sau' })).toBeNull();
  expect(screen.queryByText('Tải lại dữ liệu')).toBeNull();
});

it.each([null, {}, { ...adjustmentInvoice, id, lines: null }])(
  'rejects invalid invoice payload %# without rendering amounts',
  async (payload) => {
    mocks.role = 'Tenant';
    mocks.invoiceId = id;
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json(payload));
    setApi(fetcher);
    render(<TenantInvoicesScreen />);
    await screen.findByRole('alert');
    expect(screen.queryByText('Tổng hóa đơn')).toBeNull();
    expect(screen.getByText('Thử lại')).toBeTruthy();
    expect(fetcher).toHaveBeenCalledTimes(1);
  },
);

it('retries invoice network failure without retaining a fake zero amount', async () => {
  mocks.role = 'Tenant';
  mocks.invoiceId = id;
  let online = false;
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    if (!online) throw new TypeError('Network unavailable');
    return json(
      String(url).endsWith('/invoices/' + id)
        ? { ...adjustmentInvoice, id, status: 'Draft' }
        : page([]),
    );
  });
  setApi(fetcher);
  render(<TenantInvoicesScreen />);
  await screen.findByRole('alert');
  expect(screen.queryByText('0 ₫', { exact: false })).toBeNull();
  online = true;
  fireEvent.click(screen.getByText('Thử lại'));
  await screen.findByText('Bản nháp');
});

it('discloses each charge independently and uses authoritative usage even without a reading link', async () => {
  mocks.role = 'Tenant';
  mocks.invoiceId = id;
  const base = {
    chargeCode: 'TEST',
    policyId: null,
    policyVersion: null,
    rateDate: '2026-11-01',
    rate: '3500',
    quantity: '7.75',
    occupiedDays: 0,
    periodDays: 0,
    amount: '20000',
    meterReadingId: null,
    previousReading: '100',
    confirmedReading: '900',
    calculatedAmount: null,
    correctionRequestId: null,
  };
  const invoice = {
    ...adjustmentInvoice,
    id,
    status: 'Draft',
    lines: [
      { ...base, id: 'usage', category: 'Electricity', name: 'Điện theo kỳ' },
      {
        ...base,
        id: 'missing',
        category: 'Water',
        name: 'Nước theo kỳ',
        quantity: null,
        previousReading: null,
        confirmedReading: null,
      },
      {
        ...base,
        id: 'rent',
        category: 'Rent',
        name: 'Phòng không thu tiền',
        occupiedDays: 30,
        periodDays: 30,
      },
    ],
  };
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementation(async (url) =>
      json(String(url).endsWith('/invoices/' + id) ? invoice : page([])),
    );
  setApi(fetcher);
  render(<TenantInvoicesScreen />);
  await screen.findByText('0 yêu cầu');
  expect(screen.queryByText('Chỉ số cũ')).toBeNull();
  const before = fetcher.mock.calls.length;
  const electricity = screen.getByRole('button', { name: 'Điện theo kỳ, xem chi tiết' });
  expect(electricity.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(electricity);
  expect(screen.getByText('7,75 kWh')).toBeTruthy();
  expect(screen.queryByText('800 kWh')).toBeNull();
  expect(screen.queryByText('Chưa xác nhận')).toBeNull();
  expect(
    screen
      .getByRole('button', { name: 'Nước theo kỳ, xem chi tiết' })
      .getAttribute('aria-expanded'),
  ).toBe('false');
  fireEvent.click(screen.getByRole('button', { name: 'Điện theo kỳ, thu gọn' }));
  expect(screen.queryByText('7,75 kWh')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Nước theo kỳ, xem chi tiết' }));
  expect(screen.getByText('Chưa có dữ liệu tiêu thụ')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Phòng không thu tiền, xem chi tiết' }));
  expect(screen.getByRole('alert').textContent).toContain('số tiền trả về lớn hơn 0');
  expect(screen.getAllByText('Tổng tạm tính')).toHaveLength(2);
  expect(fetcher.mock.calls).toHaveLength(before);
});

it('paginates adjustment requests and loads details only when expanded', async () => {
  mocks.role = 'Tenant';
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    const path = String(url);
    if (path.endsWith('/invoice-adjustments/first'))
      return json({
        id: 'first',
        status: 'Pending',
        reason: 'Kiểm tra khoản thuê',
        currentAmount: '100000',
        proposedAmount: null,
        decision: null,
        financials: null,
        evidence: [],
      });
    return json(
      path.includes('invoice-adjustments?')
        ? {
            ...page(
              [
                {
                  id: path.includes('page=2') ? 'second' : 'first',
                  status: 'Pending',
                  submittedAt: '2026-11-01T00:00:00Z',
                },
              ],
              21,
            ),
            page: path.includes('page=2') ? 2 : 1,
          }
        : page([]),
    );
  });
  setApi(fetcher);
  render(<TenantAdjustmentPanel invoice={adjustmentInvoice} />);
  await screen.findByText('Trang 1 / 2');
  expect(screen.queryByRole('tab')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Tải lại điều chỉnh' })).toBeNull();
  expect(
    fetcher.mock.calls.some(([url]) => String(url).endsWith('/invoice-adjustments/first')),
  ).toBe(false);
  const first = screen.getByRole('button', { name: /Xem yêu cầu ngày/ });
  fireEvent.click(first);
  await screen.findByText('Lý do: Kiểm tra khoản thuê');
  const before = fetcher.mock.calls.length;
  fireEvent.click(first);
  expect(screen.queryByText('Lý do: Kiểm tra khoản thuê')).toBeNull();
  expect(fetcher.mock.calls).toHaveLength(before);
  fireEvent.click(screen.getByRole('button', { name: 'Trang sau' }));
  await screen.findByText('Trang 2 / 2');
  expect(fetcher.mock.calls.some(([url]) => String(url).includes('page=2'))).toBe(true);
});

const ledgerHistory = {
  id: 'allocation-one',
  invoiceId: id,
  locationId: id,
  roomId: id,
  locationName: 'Cơ sở thử nghiệm',
  roomNumber: 'P501',
  billingPeriod: '2026-11-01',
  amount: '100000',
  paidAt: '2026-11-07T01:00:00Z',
  paidBy: 'Khách thuê khác trong hóa đơn',
  verificationSource: 'OwnerBankStatement',
  bankReference: null,
  verifiedByUserId: null,
};
const ledgerDebt = {
  invoiceId: id,
  locationId: id,
  roomId: id,
  locationName: 'Cơ sở thử nghiệm',
  roomNumber: 'P501',
  billingPeriod: '2026-11-01',
  dueDate: '2026-11-20',
  overdueDays: 0,
  paymentStatus: 'Unpaid',
  payableAmount: '100000',
  paidAmount: '25000',
  outstandingAmount: '75000',
  originalIssuedAmount: '110000',
  approvedAdjustmentTotal: '-10000',
  potentialExcessAmount: '3000',
};
it('keeps empty ledger states small and reuses cached pages across tabs', async () => {
  mocks.role = 'Tenant';
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => json(page([])));
  setApi(fetcher);
  render(<TenantPaymentHistoryScreen />);
  await screen.findByText('Chưa có thanh toán đã xác minh.');
  expect(screen.queryByRole('button', { name: 'Trang sau' })).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('tab', { name: 'Công nợ' }));
  await screen.findByText('Không có hóa đơn còn nợ.');
  fireEvent.click(screen.getByRole('tab', { name: 'Lịch sử' }));
  await screen.findByText('Chưa có thanh toán đã xác minh.');
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(screen.queryByText('Tải lại dữ liệu')).toBeNull();
  expect(mocks.setParams).toHaveBeenLastCalledWith({ historyTab: 'verified' });
});
it('opens a payment from its date without duplicating summary fields or suggesting a credit', async () => {
  mocks.role = 'Tenant';
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json(page([ledgerHistory])));
  setApi(fetcher);
  render(<TenantPaymentHistoryScreen />);
  const date = await screen.findByText('08:00 07/11/2026');
  expect(date.closest('button')?.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(date);
  expect(date.closest('button')?.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getAllByText('08:00 07/11/2026')).toHaveLength(1);
  expect(screen.getByText('Nguồn xác minh')).toBeTruthy();
  expect(screen.queryByText(/Người trả:/)).toBeNull();
  expect(screen.queryByText(/^\+/)).toBeNull();
  fireEvent.click(screen.getByText('Xem hóa đơn liên quan'));
  expect(mocks.go).toHaveBeenLastCalledWith('invoice', {
    invoiceId: id,
    returnTo: 'billing-history',
    historyTab: 'verified',
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it('uses one financial heading, compact invoice cards and lazy destinations with refreshed balances', async () => {
  mocks.role = 'Tenant';
  let settled = false;
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) =>
    json(
      String(url).includes('/payment-invoices?')
        ? page([
            {
              ...ledgerDebt,
              invoiceId: 'bill',
              paidAmount: settled ? '100000' : '25000',
              outstandingAmount: settled ? '0' : '75000',
              paymentStatus: settled ? 'Paid' : 'Unpaid',
            },
          ])
        : page([adjustmentInvoice]),
    ),
  );
  setApi(fetcher);
  render(<TenantInvoicesScreen />);
  await screen.findByText('Đã thanh toán một phần');
  expect(screen.getAllByText('Hóa đơn & thanh toán')).toHaveLength(1);
  expect(screen.getByRole('button', { name: /Xem hóa đơn phòng P101/ })).toBeTruthy();
  expect(screen.queryByText('Xem hóa đơn')).toBeNull();
  expect(fetcher.mock.calls.some(([url]) => /payment-history|\/debts\?/.test(String(url)))).toBe(
    false,
  );
  settled = true;
  fireEvent.click(screen.getByLabelText('Tải lại hóa đơn'));
  await screen.findByText('Đã thanh toán');
  expect(
    fetcher.mock.calls.filter(([url]) => String(url).includes('payment-invoices?')).length,
  ).toBeGreaterThan(1);
  expect(screen.queryByRole('tab', { name: 'Công nợ' })).toBeNull();
  expect(screen.queryByRole('tab', { name: 'Lịch sử' })).toBeNull();
});
it('keeps the issued invoice total visible but does not infer payment status when payment data is unavailable', async () => {
  mocks.role = 'Tenant';
  setApi(
    vi.fn<typeof fetch>().mockImplementation(async (url) => {
      const path = String(url);
      if (path.includes('payment-invoices?')) return json({}, 403);
      if (path.endsWith('/invoices/current-period'))
        return json({
          billingPeriod: businessToday().slice(0, 7) + '-01',
          businessDate: businessToday(),
          hasInvoice: false,
          draftDates: [],
        });
      return json(page([adjustmentInvoice]));
    }),
  );
  render(<TenantInvoicesScreen />);
  await screen.findByText('Chưa xác định thanh toán');
  await screen.findByText('Tài khoản không được phép thực hiện thao tác này.');
  const card = screen.getByRole('button', { name: /Xem hóa đơn phòng P101/ });
  expect(card.textContent).toContain('100.000');
  expect(screen.queryByText('Đã thanh toán')).toBeNull();
  expect(screen.queryByText('Còn phải thanh toán')).toBeNull();
});
it('keeps separate allocations of the same invoice and hides private references on expansion', async () => {
  mocks.role = 'Tenant';
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
    json(
      page([
        { ...ledgerHistory, bankReference: 'PRIVATE-REF', verifiedByUserId: 'PRIVATE-ID' },
        {
          ...ledgerHistory,
          id: 'allocation-two',
          amount: '50000',
          verificationSource: 'unknown-source',
        },
      ]),
    ),
  );
  setApi(fetcher);
  render(<TenantPaymentHistoryScreen />);
  const rows = await screen.findAllByRole('button', {
    name: 'Khoản thanh toán phòng P501, xem chi tiết',
  });
  expect(rows).toHaveLength(2);
  fireEvent.click(rows[1]);
  expect(screen.getByText('Nguồn xác minh khác')).toBeTruthy();
  expect(screen.queryByText(/PRIVATE-|unknown-source/)).toBeNull();
  expect(screen.queryByText('Đã thanh toán')).toBeNull();
  fireEvent.click(screen.getByText('Xem hóa đơn liên quan'));
  expect(mocks.go).toHaveBeenLastCalledWith('invoice', {
    invoiceId: id,
    returnTo: 'billing-history',
    historyTab: 'verified',
  });
});
it.each([
  { ...ledgerDebt },
  {
    ...ledgerDebt,
    outstandingAmount: '0',
    paidAmount: '100000',
    paymentStatus: 'Paid',
    potentialExcessAmount: '0',
  },
  { ...ledgerDebt, overdueDays: 5 },
  {
    ...ledgerDebt,
    paidAmount: null,
    payableAmount: null,
    originalIssuedAmount: null,
    approvedAdjustmentTotal: null,
    potentialExcessAmount: null,
  },
])(
  'renders authoritative debt financials and null values without a global total %#',
  async (debt) => {
    mocks.role = 'Tenant';
    mocks.historyTab = 'outstanding';
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json(page([debt])));
    setApi(fetcher);
    render(<TenantPaymentHistoryScreen />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Công nợ phòng P501, xem chi tiết' }),
    );
    expect(screen.getByText('Số tiền phải thanh toán')).toBeTruthy();
    expect(screen.getByText('Điều chỉnh đã duyệt')).toBeTruthy();
    if (debt.payableAmount === null) expect(screen.getAllByText('Chưa có dữ liệu')).toHaveLength(5);
    if (debt.overdueDays > 0)
      expect(screen.getByText(`Quá hạn ${debt.overdueDays} ngày`)).toBeTruthy();
    else expect(screen.queryByText(/Quá hạn \d+ ngày/)).toBeNull();
    if (debt.potentialExcessAmount === '3000')
      expect(screen.getByText('Khoản thừa chưa phải tiền hoàn đã xác nhận.')).toBeTruthy();
    expect(screen.queryByText('Tổng công nợ')).toBeNull();
  },
);
it('applies server filters, resets pages and sorts only loaded data without requests', async () => {
  mocks.role = 'Tenant';
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    const q = new URL(String(url)).searchParams;
    return json({
      ...page([{ ...ledgerHistory, id: `allocation-${q.get('page')}` }], 21),
      page: Number(q.get('page')),
    });
  });
  setApi(fetcher);
  render(<TenantPaymentHistoryScreen />);
  await screen.findByRole('button', { name: 'Trang sau' });
  fireEvent.click(screen.getByRole('button', { name: 'Trang sau' }));
  await screen.findByText('Trang 2 / 2');
  fireEvent.click(screen.getByText('Bộ lọc'));
  fireEvent.change(screen.getByLabelText('Tháng'), { target: { value: '11' } });
  fireEvent.change(screen.getByLabelText('Phòng'), { target: { value: id } });
  fireEvent.click(screen.getByText('Áp dụng'));
  await screen.findByText('Trang 1 / 2');
  expect(
    fetcher.mock.calls.some(([url]) =>
      String(url).includes('page=1&pageSize=20&billingPeriod=2026-11-01&roomId=' + id),
    ),
  ).toBe(true);
  fireEvent.click(screen.getByText('Bộ lọc •'));
  const before = fetcher.mock.calls.length;
  fireEvent.change(screen.getByLabelText('Sắp xếp'), { target: { value: 'amount' } });
  expect(screen.queryByText(/Chỉ trang đang xem/)).toBeNull();
  fireEvent.click(screen.getByText('Áp dụng'));
  expect(screen.getByText(/Chỉ trang đang xem/)).toBeTruthy();
  expect(fetcher).toHaveBeenCalledTimes(before);
  fireEvent.click(screen.getByText('Bộ lọc •'));
  fireEvent.click(screen.getByText('Xóa bộ lọc'));
  await screen.findByText('Trang 1 / 2');
});
it.each([
  null,
  { items: {} },
  { ...page([ledgerHistory]), items: [{ ...ledgerHistory, amount: {} }] },
])('handles invalid ledger data without rendering financial records %#', async (body) => {
  mocks.role = 'Tenant';
  setApi(vi.fn<typeof fetch>().mockResolvedValue(json(body)));
  render(<TenantPaymentHistoryScreen />);
  await screen.findByRole('alert');
  expect(screen.queryByText(/Người trả:/)).toBeNull();
  expect(screen.getByText('Thử lại')).toBeTruthy();
});
it('clears ledger and room options immediately when the account changes', async () => {
  mocks.role = 'Tenant';
  mocks.actor = 'ledger-first';
  setApi(vi.fn<typeof fetch>().mockResolvedValue(json(page([ledgerHistory]))));
  const view = render(<TenantPaymentHistoryScreen />);
  await screen.findByText(/Phòng P501/);
  mocks.actor = 'ledger-second';
  setApi(vi.fn<typeof fetch>().mockImplementation(async () => new Promise(() => {})));
  view.rerender(<TenantPaymentHistoryScreen />);
  expect(screen.queryByText(/P501|Cơ sở thử nghiệm/)).toBeNull();
});
it('returns from invoice detail to the preceding ledger or a safe tab fallback', async () => {
  mocks.role = 'Tenant';
  mocks.invoiceId = id;
  mocks.returnTo = 'billing-history';
  mocks.historyTab = 'outstanding';
  mocks.canGoBack.mockReturnValue(true);
  setApi(
    vi
      .fn<typeof fetch>()
      .mockImplementation(async (url) =>
        json(
          String(url).endsWith('/invoices/' + id)
            ? { ...adjustmentInvoice, id, status: 'Draft' }
            : page([]),
        ),
      ),
  );
  render(<TenantInvoicesScreen />);
  await screen.findByText('Bản nháp');
  fireEvent.click(screen.getByRole('button', { name: 'Quay lại lịch sử và công nợ' }));
  expect(mocks.back).toHaveBeenCalledOnce();
  mocks.canGoBack.mockReturnValue(false);
  fireEvent.click(screen.getByRole('button', { name: 'Quay lại lịch sử và công nợ' }));
  expect(mocks.go).toHaveBeenLastCalledWith('billing-history', { historyTab: 'outstanding' });
});

it('filters overdue debts on the server and clears the filter without a fake paid option', async () => {
  mocks.role = 'Tenant';
  mocks.historyTab = 'outstanding';
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json(page([ledgerDebt])));
  setApi(fetcher);
  render(<TenantPaymentHistoryScreen />);
  await screen.findByText(/Phòng P501/);
  fireEvent.click(screen.getByText('Bộ lọc'));
  fireEvent.click(screen.getByLabelText('Chỉ hóa đơn quá hạn'));
  fireEvent.click(screen.getByText('Áp dụng'));
  await screen.findByText('Chỉ quá hạn');
  expect(
    fetcher.mock.calls.some(([url]) => String(url).endsWith('page=1&pageSize=20&overdueOnly=true')),
  ).toBe(true);
  expect(screen.queryByText('Đã thanh toán')).toBeNull();
});
it('hides previous records after refresh fails and recovers with retry', async () => {
  mocks.role = 'Tenant';
  let failing = false;
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => {
    if (failing) throw new TypeError('Offline');
    return json(page([ledgerHistory]));
  });
  setApi(fetcher);
  render(<TenantPaymentHistoryScreen />);
  await screen.findByText(/Phòng P501/);
  failing = true;
  fireEvent.click(screen.getByRole('button', { name: 'Tải lại giao dịch' }));
  expect(screen.queryByText(/Phòng P501/)).toBeNull();
  await screen.findByRole('alert');
  failing = false;
  fireEvent.click(screen.getByText('Thử lại'));
  await screen.findByText(/Phòng P501/);
});
it('does not display forbidden response contents or send ledger calls for Staff', async () => {
  mocks.role = 'Tenant';
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValue(json({ code: 'forbidden-private-code', items: [ledgerHistory] }, 403));
  setApi(fetcher);
  const view = render(<TenantPaymentHistoryScreen />);
  await screen.findByRole('alert');
  expect(screen.queryByText(/P501|forbidden-private-code/)).toBeNull();
  mocks.role = 'Staff';
  fetcher.mockClear();
  view.rerender(<TenantPaymentHistoryScreen />);
  expect(screen.getByText(/không có quyền xem lịch sử/)).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
});

it('keeps Home focused on monthly billing and the four verified-rental shortcuts', () => {
  mocks.role = 'Tenant';
  render(<TenantDashboard contracts={[tenantContract]} activeRental={tenantContract} />);
  for (const label of [
    'Xem phòng và hợp đồng',
    'Lịch sử hóa đơn',
    'Báo cáo sự cố',
    'Yêu cầu hoàn tiền',
    'Bàn giao / Chấm dứt hợp đồng',
  ])
    expect(screen.getByRole('button', { name: label })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Hợp đồng' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Tất cả tiện ích' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Yêu cầu của tôi' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Làm mới tổng quan' })).toBeNull();
  const room = screen.getByRole('button', { name: 'Xem phòng và hợp đồng' });
  const month = businessToday().slice(0, 7);
  const utilities = screen.getByText(`Điện & nước tháng ${month.slice(5, 7)}/${month.slice(0, 4)}`);
  fireEvent.click(screen.getByRole('button', { name: 'Lịch sử hóa đơn' }));
  expect(mocks.go).toHaveBeenLastCalledWith('invoice', { view: 'history' });
  fireEvent.click(screen.getByRole('button', { name: 'Báo cáo sự cố' }));
  expect(mocks.go).toHaveBeenLastCalledWith('incidents');
  fireEvent.click(screen.getByRole('button', { name: 'Yêu cầu hoàn tiền' }));
  expect(mocks.go).toHaveBeenLastCalledWith('refund-requests');
  fireEvent.click(screen.getByRole('button', { name: 'Bàn giao / Chấm dứt hợp đồng' }));
  expect(mocks.go).toHaveBeenLastCalledWith('tenant-handovers');
  expect(screen.getByRole('button', { name: 'Xem phòng và hợp đồng' })).toBe(room);
  expect(screen.getByText(utilities.textContent!)).toBe(utilities);
  expect(screen.queryByText('Chưa hỗ trợ gửi')).toBeNull();
  expect(screen.queryByText('Chưa có dữ liệu máy chủ')).toBeNull();
});
it('reuses the feature registry and exact contract intent on the dedicated catalog', () => {
  mocks.role = 'Tenant';
  render(<TenantFeatureDirectory all contractId={id} />);
  expect(screen.getAllByRole('button')).toHaveLength(
    tenantFeatureGroups.reduce((total, group) => total + group.items.length, 0),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Hợp đồng' }));
  expect(mocks.go).toHaveBeenLastCalledWith('contract', { contractId: id });
  fireEvent.click(screen.getByRole('button', { name: 'Bàn giao / Chấm dứt hợp đồng' }));
  expect(mocks.go).toHaveBeenLastCalledWith('checklist', { contractId: id });
  fireEvent.click(screen.getByRole('button', { name: 'Thanh toán' }));
  expect(mocks.go).toHaveBeenLastCalledWith('invoice', { focus: 'payment' });
  fireEvent.click(screen.getByRole('button', { name: 'Điều chỉnh hóa đơn' }));
  expect(mocks.go).toHaveBeenLastCalledWith('invoice', { focus: 'adjustment' });
  fireEvent.click(screen.getByRole('button', { name: 'Hoàn tiền' }));
  expect(mocks.go).toHaveBeenLastCalledWith('refund-requests');
  expect(
    screen.queryByText(/Chưa hỗ trợ gửi|Chưa lưu được kết quả|Chưa có dữ liệu máy chủ/),
  ).toBeNull();
});
it('keeps a single billing status and confirmed utility values without the removed Home alerts', () => {
  mocks.role = 'Tenant';
  const invoice = {
    ...adjustmentInvoice,
    id,
    lines: [
      { id: 'e', category: 'Electricity', meterReadingId: 'verified', quantity: '0' },
      { id: 'w', category: 'Water', meterReadingId: null, quantity: '0' },
    ],
  } as unknown as typeof adjustmentInvoice;
  render(
    <TenantDashboard
      invoice={invoice}
      contracts={[tenantContract]}
      payment={{
        invoiceId: id,
        paymentStatus: 'Unpaid',
        payableAmount: '100000',
        paidAmount: '25000',
        outstandingAmount: '75000',
        overdueDays: 5,
        dueDate: '2026-11-02',
        transferReference: '',
        pendingReview: false,
        history: [],
      }}
    />,
  );
  expect(screen.queryByText('Duplicate billing notice')).toBeNull();
  expect(screen.getAllByText('Quá hạn 5 ngày')).toHaveLength(1);
  expect(screen.getByText((_, node) => node?.textContent === '0 kWh')).toBeTruthy();
  expect(screen.getByText('Chưa ghi số')).toBeTruthy();
  expect(screen.queryByText('Có kết quả điều chỉnh')).toBeNull();
  expect(screen.queryByText(/Cần xem hạn hợp đồng/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Thanh toán hóa đơn' }));
  expect(mocks.go).toHaveBeenLastCalledWith('invoice', { invoiceId: id });
});
it('retains Draft and error states without fabricating payment or reintroducing overview refresh', () => {
  mocks.role = 'Tenant';
  const reload = vi.fn();
  render(
    <TenantDashboard
      invoice={{ ...adjustmentInvoice, status: 'Draft' }}
      invoiceState={{ loading: false, error: 'offline', reload }}
    />,
  );
  expect(screen.getByText('Chưa phát hành, chưa cần thanh toán')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Thanh toán hóa đơn' })).toBeNull();
  expect(screen.queryByText('Thông tin cần chú ý')).toBeNull();
  fireEvent.click(screen.getByText('Thử lại'));
  expect(reload).toHaveBeenCalledOnce();
  expect(screen.queryByText('Làm mới tổng quan')).toBeNull();
});
it('does not fetch financial features when Tenant Home cannot find an active room rental', async () => {
  mocks.role = 'Tenant';
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementation(async (url) =>
      json(String(url).endsWith('expiry-reminders') ? [] : page([])),
    );
  setApi(fetcher);
  render(<TenantHomeScreen />);
  await screen.findByText('Chưa có hợp đồng đang hiệu lực');
  // Even a direct Home mount must not request invoices, readings, debts or alerts
  // without an eligible rental; the root navigation gate prevents the mount itself.
  expect(
    fetcher.mock.calls.filter(([url]) => String(url).includes('/residence-tasks/home')),
  ).toHaveLength(1);
  expect(fetcher.mock.calls.filter(([url]) => String(url).includes('/contracts?'))).toHaveLength(1);
  expect(fetcher.mock.calls.filter(([url]) => String(url).includes('/invoices?'))).toHaveLength(0);
  expect(
    fetcher.mock.calls.filter(([url]) => String(url).includes('/tenant/meter-readings?')),
  ).toHaveLength(0);
  expect(screen.queryByRole('button', { name: 'Lịch sử hóa đơn' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Báo cáo sự cố' })).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(2);
});
