// @vitest-environment jsdom
import React, { useEffect, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { getToastSnapshot } from '../lib/toast';
const state = vi.hoisted(() => ({
  json: vi.fn(),
  request: vi.fn(),
  image: vi.fn(),
  protect: vi.fn(),
  platform: 'android',
  go: vi.fn(),
  replace: vi.fn(),
  resetScroll: vi.fn(),
  unregisterExitGuard: vi.fn(),
  registerExitGuard: vi.fn(),
  requestNavigation: vi.fn(),
  disablePrevention: vi.fn(),
  preventRemove: vi.fn(),
  listeners: [] as ((value: string) => void)[],
  failConfirm: false,
  multipleLocations: false,
  roomCapacity: 2,
  serial: 0,
  uuidSerial: 0,
}));
vi.mock('../features/contracts/main/MainDraftScreen', () => ({
  MainDraftScreen: (props: {
    visible: boolean;
    roomId: string;
    residentIds: string[];
    onPrevious: () => void;
    onReleased: (id: string) => void;
    onList: () => void;
  }) =>
    props.visible ? (
      <div role="dialog" aria-label="Contract preparation">
        <span>
          Room: {props.roomId}; Residents: {props.residentIds.join(',')}
        </span>
        <button onClick={props.onPrevious}>Previous identity step</button>
        <button onClick={() => props.onReleased('released-contract')}>Web released contract</button>
        <button onClick={props.onList}>Contract list</button>
      </div>
    ) : null,
}));
vi.mock('expo-router', () => ({
  router: { replace: state.replace },
  useLocalSearchParams: () => ({}),
  useFocusEffect: (cb: () => () => void) => useEffect(cb, [cb]),
  usePreventRemove: (dirty: boolean) => {
    state.preventRemove(dirty);
    return state.disablePrevention;
  },
}));
vi.mock('expo-crypto', () => ({
  randomUUID: () => `00000000-0000-4000-8000-${String(++state.uuidSerial).padStart(12, '0')}`,
}));
vi.mock('expo-screen-capture', () => ({
  usePreventScreenCapture: state.protect,
  enableAppSwitcherProtectionAsync: vi.fn(),
  disableAppSwitcherProtectionAsync: vi.fn(),
}));
vi.mock('../features/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({ ...state, role: 'Staff', preview: false }),
}));
vi.mock('../lib/SessionProvider', () => {
  const session = {
    api: { json: state.json, image: state.image, request: state.request },
    session: { roles: ['Staff'] },
  };
  return { useSession: () => session };
});
vi.mock('react-native', () => ({
  Modal: ({
    children,
    onRequestClose,
    animationType,
  }: {
    children: React.ReactNode;
    onRequestClose: () => void;
    animationType: string;
  }) => (
    <div role="dialog" data-animation={animationType}>
      <button onClick={onRequestClose}>Android Back</button>
      {children}
    </div>
  ),
  ScrollView: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  KeyboardAvoidingView: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Platform: {
    get OS() {
      return state.platform;
    },
  },
  AppState: {
    addEventListener: (_event: string, listener: (value: string) => void) => {
      state.listeners.push(listener);
      return { remove: () => {} };
    },
  },
  StyleSheet: { create: (value: unknown) => value },
  View: ({
    children,
    style,
  }: {
    children?: React.ReactNode;
    style?: React.CSSProperties | React.CSSProperties[];
  }) => (
    <div style={Object.assign({}, ...(Array.isArray(style) ? style : [style]))}>{children}</div>
  ),
}));
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SafeAreaView: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('expo-status-bar', () => ({ StatusBar: () => null }));
vi.mock('react-native-paper-dates', () => ({
  registerTranslation: vi.fn(),
  DatePickerModal: ({
    onConfirm,
    onDismiss,
  }: {
    onConfirm: (params: { date: Date }) => void;
    onDismiss: () => void;
  }) => (
    <div role="dialog" aria-label="Lịch chọn ngày">
      <button onClick={() => onConfirm({ date: new Date(2000, 0, 1) })}>Chọn ngày mẫu</button>
      <button onClick={onDismiss}>Đóng lịch</button>
    </div>
  ),
}));
vi.mock('react-native-paper', () => ({
  MD3LightTheme: { colors: {} },
  configureFonts: () => ({}),
  Text: ({
    children,
    accessibilityRole,
  }: {
    children?: React.ReactNode;
    accessibilityRole?: React.AriaRole;
  }) => <span role={accessibilityRole}>{children}</span>,
  Icon: () => null,
  ActivityIndicator: () => <span>Đang tải</span>,
  Button: ({
    children,
    onPress,
    disabled,
    accessibilityLabel,
  }: {
    children?: React.ReactNode;
    onPress: () => void;
    disabled?: boolean;
    accessibilityLabel?: string;
  }) => (
    <button disabled={disabled} aria-label={accessibilityLabel} onClick={onPress}>
      {children}
    </button>
  ),
  TouchableRipple: ({
    children,
    onPress,
    disabled,
    accessibilityRole,
    accessibilityLabel,
    accessibilityState,
  }: {
    children?: React.ReactNode;
    onPress: () => void;
    disabled?: boolean;
    accessibilityRole?: string;
    accessibilityLabel?: string;
    accessibilityState?: { checked?: boolean };
  }) => (
    <button
      role={accessibilityRole}
      aria-label={accessibilityLabel}
      aria-checked={accessibilityState?.checked}
      disabled={disabled}
      onClick={onPress}
    >
      {children}
    </button>
  ),
  ProgressBar: () => null,
  IconButton: ({
    onPress,
    disabled,
    accessibilityLabel,
  }: {
    onPress: () => void;
    disabled?: boolean;
    accessibilityLabel: string;
  }) => <button disabled={disabled} aria-label={accessibilityLabel} onClick={onPress} />,
  TextInput: ({
    value,
    onChangeText,
    accessibilityLabel,
    label,
    disabled,
  }: {
    value: string;
    onChangeText: (v: string) => void;
    accessibilityLabel?: string;
    label: string;
    disabled?: boolean;
  }) => (
    <input
      aria-label={accessibilityLabel ?? label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChangeText(e.target.value)}
    />
  ),
  HelperText: ({ children }: { children: React.ReactNode }) => <span role="alert">{children}</span>,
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
      <button
        role="checkbox"
        aria-label={label}
        aria-checked={status === 'checked'}
        onClick={onPress}
        disabled={disabled}
      >
        {label}
      </button>
    ),
  },
}));
vi.mock('../components/WorkspaceKit', () => ({
  ui: {},
  Box: ({ children }: { children?: React.ReactNode }) => <section>{children}</section>,
  Heading: ({ title, detail }: { title: string; detail?: string }) => (
    <>
      <h2>{title}</h2>
      <span>{detail}</span>
    </>
  ),
  Row: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Pill: ({ children }: { children?: React.ReactNode }) => <span>{children}</span>,
  Action: ({
    children,
    onPress,
    disabled,
  }: {
    children?: React.ReactNode;
    onPress: () => void;
    disabled?: boolean;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock('../components/WorkflowControls', () => ({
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
    <input
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
  ChoiceField: ({
    label,
    value,
    options,
    onChange,
    disabled,
  }: {
    label: string;
    value: string;
    options: { id: string; label: string; disabledReason?: string }[];
    onChange: (v: string) => void;
    disabled: boolean;
  }) => (
    <select
      aria-label={label}
      disabled={disabled}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="" />
      {options.map((o) => (
        <option key={o.id} value={o.id} disabled={!!o.disabledReason}>
          {o.label}
          {o.disabledReason ? ` — ${o.disabledReason}` : ''}
        </option>
      ))}
    </select>
  ),
}));
vi.mock('../components/CameraCapture', () => ({
  CameraCapture: ({
    label,
    onCapture,
    disabled,
    presentation,
    onManual,
    documentSide,
  }: {
    label: string;
    onCapture: (b: Uint8Array<ArrayBuffer>) => Promise<void>;
    disabled: boolean;
    presentation?: string;
    onManual?: () => void;
    documentSide?: string;
  }) => (
    <>
      <button disabled={disabled} onClick={() => void onCapture(new Uint8Array([1, 2]))}>
        {presentation === 'document'
          ? documentSide === 'back'
            ? 'Chụp ảnh mặt sau'
            : 'Chụp ảnh mặt trước'
          : label}
      </button>
      {onManual && <button onClick={onManual}>Nhập thủ công</button>}
    </>
  ),
}));
vi.mock('../features/onboarding/useCaptureScope', () => ({
  useCaptureScope: ({ autoSelectAssignedLocation = false } = {}) => {
    const [location, setLocation] = useState(autoSelectAssignedLocation ? 'location' : ''),
      [room, setRoom] = useState('');
    return {
      location,
      room,
      locations: [
        { id: 'location', label: 'Cơ sở mẫu' },
        ...(state.multipleLocations ? [{ id: 'other-location', label: 'Cơ sở thứ hai' }] : []),
      ],
      rooms: location
        ? [
            {
              id: 'room',
              label: '101',
              status: 'Available',
              capacity: state.roomCapacity,
              ownerInventoryConfirmed: true,
            },
            {
              id: 'occupied',
              label: '102',
              status: 'Occupied',
              capacity: 2,
              remainingCapacity: 1,
              currentTenantLabels: ['Người thuê mẫu'],
              ownerInventoryConfirmed: true,
            },
            {
              id: 'full',
              label: '105',
              status: 'Occupied',
              capacity: 2,
              remainingCapacity: 0,
              ownerInventoryConfirmed: true,
            },
            {
              id: 'held',
              label: '103',
              status: 'OnHold',
              capacity: 2,
              ownerInventoryConfirmed: true,
            },
            {
              id: 'waiting',
              label: '106',
              status: 'Occupied',
              capacity: 2,
              remainingCapacity: 1,
              waitingForOwnerSignature: true,
              ownerInventoryConfirmed: true,
            },
            {
              id: 'unconfirmed',
              label: '107',
              status: 'Available',
              capacity: 2,
              ownerInventoryConfirmed: false,
            },
            { id: 'unknown', label: '108', status: 'Available', capacity: 2 },
            { id: 'unavailable', label: '104', status: 'Unavailable' },
          ]
        : [],
      loading: false,
      error: '',
      selectLocation: (id: string) => {
        setLocation(id);
        setRoom('');
      },
      setRoom,
      reload: vi.fn(),
    };
  },
}));
vi.mock('../features/contracts/holding/HoldingRoomPicker', () => ({
  HoldingRoomPicker: ({
    rooms,
    value,
    onChange,
    fieldLabel,
  }: {
    rooms: {
      id: string;
      label: string;
      disabledReason?: string;
      remainingCapacity?: number | null;
    }[];
    value: string;
    onChange: (id: string) => void;
    fieldLabel: string;
  }) => (
    <select
      aria-label={fieldLabel}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="" />
      {rooms.map((room) => (
        <option key={room.id} value={room.id} disabled={!!room.disabledReason}>
          {room.label}
          {room.remainingCapacity == null
            ? ''
            : ` · ${room.remainingCapacity === 0 ? 'Đã đủ người' : `Còn ${room.remainingCapacity} chỗ`}`}
          {room.disabledReason ? ` — ${room.disabledReason}` : ''}
        </option>
      ))}
    </select>
  ),
}));
import { OnboardingScreen } from '../screens/OnboardingScreen';
import { MobileApiError } from '../lib/api';
import { ContractProgress, signerState } from '../features/contracts/ContractProgress';
import type { ContractView, Signature } from '../../../../packages/client-core/src/contracts';
it('shows unconfirmed rooms with their reason but prevents selecting or continuing', () => {
  render(<OnboardingScreen />);
  const room = screen.getByRole('combobox', { name: 'Phòng *' });
  expect(
    within(room).getByRole('option', { name: /107.*Owner chưa xác nhận kiểm kê/ }),
  ).toHaveProperty('disabled', true);
  expect(
    within(room).getByRole('option', { name: /108.*Chưa xác minh được kết quả kiểm kê/ }),
  ).toHaveProperty('disabled', true);
  fireEvent.change(room, { target: { value: 'unconfirmed' } });
  expect(room).toHaveProperty('value', '');
  expect(screen.getByRole('button', { name: 'Tiếp tục' })).toHaveProperty('disabled', true);
  fireEvent.change(room, { target: { value: 'room' } });
  expect(screen.getByRole('button', { name: 'Tiếp tục' })).toHaveProperty('disabled', false);
});
it('blocks a full room immediately at selection while allowing another room', () => {
  render(<OnboardingScreen />);
  const room = screen.getByRole('combobox', { name: 'Phòng *' });
  expect(screen.queryByRole('option', { name: /106/ })).toBeNull();
  fireEvent.change(room, { target: { value: 'full' } });
  expect(screen.getByRole('alert').textContent).toContain('Phòng đã đủ người');
  expect(screen.getByRole('button', { name: 'Tiếp tục' })).toHaveProperty('disabled', true);
  fireEvent.change(room, { target: { value: 'occupied' } });
  expect(screen.getByText('Người đang thuê: Người thuê mẫu')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('button', { name: 'Tiếp tục' })).toHaveProperty('disabled', false);
});
it('shows empty and occupied rooms together without a reception-type selector', () => {
  render(<OnboardingScreen />);
  expect(screen.queryByRole('combobox', { name: 'Nhu cầu tiếp nhận' })).toBeNull();
  const room = screen.getByRole('combobox', { name: 'Phòng *' });
  expect(within(room).getByRole('option', { name: '101' })).toBeTruthy();
  expect(within(room).getByRole('option', { name: /^102/ })).toBeTruthy();
  expect(within(room).queryByRole('option', { name: '103' })).toBeTruthy();
  expect(within(room).queryByRole('option', { name: '104' })).toBeNull();
  fireEvent.change(room, { target: { value: 'occupied' } });
  expect((screen.getByRole('button', { name: 'Tiếp tục' }) as HTMLButtonElement).disabled).toBe(
    false,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
  expect(screen.getByRole('button', { name: 'Bắt đầu quét CCCD' })).toBeTruthy();
});
beforeEach(() => {
  vi.stubGlobal('__DEV__', true);
  vi.clearAllMocks();
  state.registerExitGuard.mockReturnValue(state.unregisterExitGuard);
  state.listeners = [];
  state.failConfirm = false;
  state.multipleLocations = false;
  state.roomCapacity = 2;
  state.serial = 0;
  state.uuidSerial = 0;
  state.platform = 'android';
  state.request.mockReset().mockResolvedValue([]);
  state.image.mockReset().mockRejectedValue(new Error('OCR tạm thời không khả dụng'));
  state.json.mockReset().mockImplementation(async (path: string) => {
    if (path.split('?')[0].endsWith('/confirm')) {
      if (state.failConfirm) throw new Error('Lưu hồ sơ thất bại');
      return { id: path.split('?')[0].split('/').at(-2), verificationStatus: 1 };
    }
    return { id: `resident-${++state.serial}` };
  });
});
afterEach(cleanup);
function selectRoom() {
  const location = screen.queryByRole('combobox', { name: 'Cơ sở được phân công *' });
  if (location) fireEvent.change(location, { target: { value: 'location' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Phòng *' }), {
    target: { value: 'room' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
}
it('allows switching assigned locations without an exit guard while choosing a room', () => {
  state.multipleLocations = true;
  render(<OnboardingScreen />);
  const location = screen.getByRole('combobox', { name: 'Cơ sở được phân công *' });
  expect(state.registerExitGuard).not.toHaveBeenCalled();
  fireEvent.change(location, { target: { value: 'other-location' } });
  expect((location as HTMLSelectElement).value).toBe('other-location');
  expect(state.registerExitGuard).not.toHaveBeenCalled();
  expect(state.preventRemove).not.toHaveBeenCalledWith(true);
});

it('guards navigation only after CCCD data is entered and releases the guard after saving', async () => {
  render(<OnboardingScreen />);
  selectRoom();
  await openIdentity();
  expect(state.preventRemove).toHaveBeenLastCalledWith(false);
  manualIdentity();
  expect(state.preventRemove).toHaveBeenLastCalledWith(true);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thông tin' }));
  await screen.findByText('Đã xác minh CCCD');
  expect(state.preventRemove).toHaveBeenLastCalledWith(false);
});

it('removes the exit guard when the CCCD editor is closed even if its draft stays in memory', async () => {
  render(<OnboardingScreen />);
  selectRoom();
  await openIdentity();
  manualIdentity();
  expect(state.registerExitGuard).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'Đóng xác minh CCCD' }));
  expect(state.preventRemove).toHaveBeenLastCalledWith(false);
  expect(state.unregisterExitGuard).toHaveBeenCalledOnce();
});
it('offers room selection without a test-data generator in development', () => {
  render(<OnboardingScreen />);
  expect(screen.queryByText('Tạo nhanh dữ liệu kiểm thử')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Sinh hợp đồng mẫu' })).toBeNull();

  selectRoom();

  expect(screen.getByRole('button', { name: 'Bắt đầu quét CCCD' })).toBeTruthy();
  expect(state.request).not.toHaveBeenCalled();
});

function addFamilyMember() {
  fireEvent.click(screen.getByRole('radio', { name: 'Hộ gia đình' }));
  fireEvent.click(screen.getByRole('button', { name: 'Thêm người ở' }));
}
async function openMemberEditor() {
  const member = screen.queryByRole('button', { name: 'Xác minh Người ở 2' });
  if (member) fireEvent.click(member);
  const actions = screen.getAllByRole('button', { name: 'Nhập thủ công' });
  fireEvent.click(actions[actions.length - 1]);
  await screen.findByRole('dialog');
}
it('limits a family to room capacity and keeps the CCCD editor in its dialog', async () => {
  render(<OnboardingScreen />);
  selectRoom();
  expect(screen.getByRole('radio', { name: 'Cá nhân' })).toBeTruthy();
  expect(screen.getByRole('radio', { name: 'Hộ gia đình' })).toBeTruthy();
  addFamilyMember();
  expect(screen.getByText('2/2 người')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Thêm người ở' })).toHaveProperty('disabled', true);
  expect(screen.queryByRole('textbox', { name: 'Họ tên thành viên' })).toBeNull();
  await openMemberEditor();
  expect(
    within(screen.getByRole('dialog')).getByRole('textbox', { name: 'Họ và tên' }),
  ).toBeTruthy();
  expect(screen.queryByRole('textbox', { name: 'Họ tên thành viên' })).toBeNull();
  closeIdentity();
  expect(screen.queryByRole('textbox', { name: 'Họ và tên' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Xóa Người ở 2' }));
  expect(screen.getByRole('button', { name: 'Thêm người ở' })).toHaveProperty('disabled', false);
  fireEvent.click(screen.getByRole('button', { name: 'Thêm người ở' }));
  expect(screen.getByText('2/2 người')).toBeTruthy();
  expect(state.json).toHaveBeenCalledTimes(1);
});

it('includes verified and no-CCCD members in one draft after validating and retrying the household save', async () => {
  state.roomCapacity = 3;
  state.request
    .mockResolvedValueOnce({ representativeResidentId: 'resident-1', version: 0, members: [] })
    .mockRejectedValueOnce(new MobileApiError(0, 'request_timeout'))
    .mockImplementationOnce(async (_path: string, request: RequestInit) => ({
      representativeResidentId: 'resident-1',
      version: 1,
      members: JSON.parse(request.body as string).members.map((member: object) => ({
        ...member,
        residentId: 'saved-child',
      })),
    }));
  render(<OnboardingScreen />);
  selectRoom();
  addFamilyMember();
  fireEvent.click(screen.getByRole('button', { name: 'Xác minh Người ở 1' }));
  expect(screen.queryByRole('button', { name: 'Chưa có CCCD' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Nhập thủ công' }));
  await screen.findByRole('dialog');
  manualIdentity();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thông tin' }));
  await screen.findByText('Đã xác minh CCCD');

  fireEvent.click(screen.getByRole('button', { name: 'Thêm người ở' }));
  fireEvent.click(screen.getByRole('button', { name: 'Nhập thủ công' }));
  await screen.findByRole('dialog');
  manualIdentity();
  fireEvent.change(screen.getByRole('textbox', { name: 'Số CCCD (12 chữ số)' }), {
    target: { value: '000000000002' },
  });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thông tin' }));
  await waitFor(() => expect(screen.getAllByText('Đã xác minh CCCD')).toHaveLength(2));

  fireEvent.click(screen.getByRole('button', { name: 'Xác minh Người ở 2' }));
  fireEvent.click(screen.getByRole('button', { name: 'Chưa có CCCD' }));
  expect(screen.queryByRole('textbox', { name: 'Số CCCD (12 chữ số)' })).toBeNull();
  for (const [label, value] of [
    ['Họ và tên', 'TRẺ MẪU'],
    ['Ngày sinh (dd/MM/yyyy)', '31/02/2020'],
    ['Quan hệ với người đại diện', 'Con'],
  ]) {
    fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value } });
  }
  const next = screen.getByRole('button', { name: 'Tiếp tục tạo hợp đồng' });
  fireEvent.click(next);
  await screen.findByText('Nhập ngày sinh hợp lệ theo dd/MM/yyyy cho Người ở 2.');
  expect(state.request).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Chọn Ngày sinh (dd/MM/yyyy)' }));
  fireEvent.click(screen.getByRole('button', { name: 'Chọn ngày mẫu' }));
  expect(screen.getByRole('textbox', { name: 'Ngày sinh (dd/MM/yyyy)' })).toHaveProperty(
    'value',
    '01/01/2000',
  );
  fireEvent.click(next);
  await waitFor(() => expect(state.request).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(next).toHaveProperty('disabled', false));
  expect(screen.queryByRole('dialog', { name: 'Contract preparation' })).toBeNull();
  fireEvent.click(next);
  expect(
    await screen.findByText('Room: room; Residents: resident-1,saved-child,resident-2'),
  ).toBeTruthy();
  const [path, request] = state.request.mock.calls[1];
  expect(path).toBe('/api/v1/capture/residents/resident-1/household');
  expect(request.method).toBe('PUT');
  expect(JSON.parse(request.body)).toEqual({
    expectedVersion: 0,
    humanConfirmed: true,
    members: [
      {
        clientKey: expect.any(String),
        fullName: 'TRẺ MẪU',
        dateOfBirth: '2000-01-01',
        relationship: 'Con',
        phone: null,
        citizenNumber: null,
      },
    ],
  });
  expect(state.request.mock.calls[2]).toEqual(state.request.mock.calls[1]);
  expect(state.json.mock.calls.filter(([url]) => url === '/api/v1/capture/residents')).toHaveLength(
    2,
  );
});

it('limits new occupants to the remaining place when a two-person room already has one occupant', () => {
  render(<OnboardingScreen />);
  fireEvent.change(screen.getByRole('combobox', { name: 'Phòng *' }), {
    target: { value: 'occupied' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Hộ gia đình' }));
  expect(screen.getByText('1/1 người')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Thêm người ở' })).toHaveProperty('disabled', true);
  expect(screen.getAllByRole('button', { name: 'Bắt đầu quét CCCD' })).toHaveLength(1);
});
it.each(['Nhập thủ công', 'Bắt đầu quét CCCD'] as const)(
  'creates an identity through %s without collecting email or reserving an account',
  async (entry) => {
    render(<OnboardingScreen />);
    selectRoom();

    expect(screen.queryByLabelText('Email người ở')).toBeNull();
    expect(state.json).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: entry }));
    await screen.findByRole('dialog');
    expect(state.json).toHaveBeenCalledOnce();
    expect(state.json.mock.calls[0][1]).toMatchObject({
      roomId: 'room',
      displayLabel: 'Người ở 1',
    });
    expect(state.json.mock.calls[0][1]).not.toHaveProperty('email');
    expect(state.request.mock.calls.some(([path]) => path.includes('/residents'))).toBe(false);
  },
);
it('opens manual identity on Web without mounting the unsupported native screen-capture hook', async () => {
  state.platform = 'web';
  render(<OnboardingScreen />);
  selectRoom();

  fireEvent.click(screen.getByRole('button', { name: 'Nhập thủ công' }));
  await screen.findByRole('dialog');
  expect(screen.getByRole('textbox', { name: 'Số CCCD (12 chữ số)' })).toBeTruthy();
  expect(screen.getByRole('dialog').getAttribute('data-animation')).toBe('fade');
  cleanup();
  expect(state.protect).not.toHaveBeenCalled();
});
it('keeps native screen-capture protection on Android', async () => {
  render(<OnboardingScreen />);
  selectRoom();

  await openIdentity();
  expect(state.protect).toHaveBeenCalledWith('identity-wizard-resident-1');
  expect(screen.getByRole('dialog').getAttribute('data-animation')).toBe('slide');
});
async function openIdentity(index = 0) {
  if (screen.queryByRole('dialog')) closeIdentity();
  const personToOpen = screen.queryByRole('button', { name: `Xác minh Người ở ${index + 1}` });
  if (personToOpen) fireEvent.click(personToOpen);
  fireEvent.click(
    screen.getAllByRole('button', {
      name: /^(Bắt đầu quét CCCD|Tiếp tục quét|Kiểm tra thông tin|Xem thông tin)$/,
    })[0],
  );
  await screen.findByRole('dialog');
}
function closeIdentity() {
  fireEvent.click(screen.getByRole('button', { name: 'Đóng xác minh CCCD' }));
}
function manualIdentity() {
  const openForm = within(screen.getByRole('dialog')).queryByRole('button', {
    name: 'Nhập thủ công',
  });
  if (openForm) fireEvent.click(openForm);
  for (const [label, value] of [
    ['Số CCCD (12 chữ số)', '000000000001'],
    ['Họ và tên', 'NGƯỜI Ở MẪU'],
    ['Ngày sinh (dd/MM/yyyy)', '01/01/2000'],
  ]) {
    fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value } });
  }
}
it('closes the reopened identity without saving again when no fields were edited', async () => {
  state.request.mockResolvedValue({
    identity: {
      fullName: 'NGƯỜI Ở MẪU',
      citizenIdentityNumber: '000000000001',
      dateOfBirth: '2000-01-01',
    },
    confirmedAt: '2026-12-17T09:00:00+00:00',
    canCorrect: true,
  });
  render(<OnboardingScreen />);
  selectRoom();
  fireEvent.click(screen.getByRole('button', { name: 'Nhập thủ công' }));
  await screen.findByRole('dialog');
  manualIdentity();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thông tin' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Xem / sửa thông tin' }));
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.click(await dialog.findByRole('checkbox'));
  fireEvent.click(dialog.getByRole('button', { name: 'Xác nhận thông tin' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(state.json).toHaveBeenCalledTimes(2);
  expect(state.request).toHaveBeenCalledTimes(1);
});

it.each([true, false])(
  'reopens the confirmed manual form with the server correction permission (%s)',
  async (canCorrect) => {
    const confirmedAt = '2026-12-17T09:00:00+00:00';
    state.request.mockResolvedValue({
      identity: {
        fullName: 'NGƯỜI Ở MẪU',
        citizenIdentityNumber: '000000000001',
        dateOfBirth: '2000-01-01',
      },
      confirmedAt,
      canCorrect,
    });
    render(<OnboardingScreen />);
    selectRoom();
    fireEvent.click(screen.getByRole('button', { name: 'Nhập thủ công' }));
    await screen.findByRole('dialog');
    manualIdentity();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thông tin' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Xem / sửa thông tin' }));
    const dialog = within(await screen.findByRole('dialog'));
    const fullName = await dialog.findByRole('textbox', { name: 'Họ và tên' });
    expect(fullName).toHaveProperty('value', 'NGƯỜI Ở MẪU');
    expect(dialog.getByRole('textbox', { name: 'Ngày sinh (dd/MM/yyyy)' })).toHaveProperty(
      'value',
      '01/01/2000',
    );
    expect(fullName).toHaveProperty('disabled', !canCorrect);
    expect(state.request.mock.calls[0][0]).toBe(
      '/api/v1/capture/residents/resident-1/confirmed-identity',
    );
    if (canCorrect) {
      fireEvent.change(fullName, { target: { value: 'TÊN ĐÃ ĐỐI CHIẾU' } });
      fireEvent.click(dialog.getByRole('checkbox'));
      fireEvent.click(dialog.getByRole('button', { name: 'Xác nhận thông tin' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(state.json.mock.calls.at(-1)?.slice(0, 2)).toEqual([
        `/api/v1/capture/residents/resident-1/confirm?expectedConfirmedAt=${encodeURIComponent(confirmedAt)}`,
        expect.objectContaining({ fullName: 'TÊN ĐÃ ĐỐI CHIẾU', humanConfirmed: true }),
      ]);
      expect(screen.getByRole('button', { name: 'Tiếp tục tạo hợp đồng' })).toHaveProperty(
        'disabled',
        false,
      );
    } else {
      expect(dialog.getByText('Hồ sơ này chỉ có thể xem.')).toBeTruthy();
      expect(dialog.queryByRole('button', { name: 'Xác nhận thông tin' })).toBeNull();
      expect(state.json).toHaveBeenCalledTimes(2);
    }
  },
);
it('opens a calendar for each CCCD date and applies selections without confirming the identity', async () => {
  render(<OnboardingScreen />);
  selectRoom();

  await openIdentity();
  manualIdentity();
  for (const label of [
    'Ngày sinh (dd/MM/yyyy)',
    'Ngày cấp (dd/MM/yyyy)',
    'Ngày hết hạn (dd/MM/yyyy)',
  ]) {
    fireEvent.click(screen.getByRole('button', { name: `Chọn ${label}` }));
    fireEvent.click(screen.getByRole('button', { name: 'Chọn ngày mẫu' }));
    expect((screen.getByRole('textbox', { name: label }) as HTMLInputElement).value).toBe(
      '01/01/2000',
    );
  }
  expect(state.json.mock.calls.some(([path]) => String(path).endsWith('/confirm'))).toBe(false);
});
it('opens CCCD directly with Individual selected and forbids a second person', () => {
  render(<OnboardingScreen />);
  selectRoom();
  expect(screen.queryByLabelText('Tên gọi hồ sơ')).toBeNull();
  expect(screen.getByRole('radio', { name: 'Cá nhân' }).getAttribute('aria-checked')).toBe('true');
  expect(screen.queryByRole('button', { name: 'Thêm người ở' })).toBeNull();
  expect(screen.getAllByRole('button', { name: 'Bắt đầu quét CCCD' })).toHaveLength(1);
  expect(screen.queryByText('CCCD của người ở')).toBeNull();
  expect(state.json).not.toHaveBeenCalled();
});
it('retains a family selection through Back and keeps draft members separate', () => {
  render(<OnboardingScreen />);
  selectRoom();
  addFamilyMember();
  expect(screen.getAllByRole('button', { name: 'Bắt đầu quét CCCD' })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Quay lại' }));
  expect((screen.getByRole('combobox', { name: 'Phòng *' }) as HTMLSelectElement).value).toBe(
    'room',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
  expect(screen.getAllByRole('button', { name: 'Bắt đầu quét CCCD' })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Chọn Người ở 2 làm người đại diện' }));
  expect(screen.queryByRole('button', { name: 'Chọn Người ở 2 làm người đại diện' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Xóa Người ở 2' }));
  expect(screen.getAllByRole('button', { name: 'Bắt đầu quét CCCD' })).toHaveLength(1);
  expect(state.json).not.toHaveBeenCalled();
});
it('connects people 1, 2 and 3 to the exact same existing information screen', async () => {
  state.roomCapacity = 3;
  render(<OnboardingScreen />);
  selectRoom();
  addFamilyMember();
  fireEvent.click(screen.getByRole('button', { name: 'Thêm người ở' }));
  let originalFields: string[] = [];
  for (let index = 0; index < 3; index++) {
    const person = screen.queryByRole('button', { name: `Xác minh Người ở ${index + 1}` });
    if (person) fireEvent.click(person);
    fireEvent.click(screen.getByRole('button', { name: 'Nhập thủ công' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Kiểm tra thông tin')).toBeTruthy();
    expect(within(dialog).getByText(`Người ở ${index + 1}`)).toBeTruthy();
    const fields = within(dialog)
      .getAllByRole('textbox')
      .map((input) => input.getAttribute('aria-label')!);
    if (index === 0) originalFields = fields;
    else expect(fields).toEqual(originalFields);
    expect(within(dialog).getByRole('button', { name: 'Xác nhận thông tin' })).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Họ tên thành viên' })).toBeNull();
    closeIdentity();
  }
  expect(state.json.mock.calls.map(([, body]) => body.residentType)).toEqual([0, 1, 1]);
  expect(state.request).not.toHaveBeenCalled();
});
it.each([1, 2])(
  'connects member %s to the existing camera and information screen',
  async (index) => {
    state.roomCapacity = 3;
    state.image.mockResolvedValue({
      proposedFields: {
        fullName: 'THÀNH VIÊN MẪU',
        dateOfBirth: '2000-01-01',
        citizenIdentityNumber: '000000000002',
      },
      warnings: [],
      missingFields: [],
      confidence: {},
      isFallback: false,
    });
    render(<OnboardingScreen />);
    selectRoom();
    addFamilyMember();
    fireEvent.click(screen.getByRole('button', { name: 'Thêm người ở' }));
    await openIdentity(index);
    expect(screen.queryByRole('textbox', { name: 'Họ và tên' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Chụp ảnh mặt trước' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Chụp ảnh mặt sau' }));
    await screen.findByRole('textbox', { name: 'Họ và tên' });
    expect(screen.getByRole('textbox', { name: 'Họ và tên' })).toHaveProperty(
      'value',
      'THÀNH VIÊN MẪU',
    );
    expect(state.image.mock.calls.map(([path]) => path)).toEqual([
      '/api/v1/ocr/identity/resident-1/front',
      '/api/v1/ocr/identity/resident-1/back',
    ]);
    expect(state.json).toHaveBeenCalledTimes(1);
    expect(state.json.mock.calls[0][1].residentType).toBe(1);
    closeIdentity();
    expect(screen.queryByRole('textbox', { name: 'Họ và tên' })).toBeNull();
  },
);

it('allows manual confirmation after OCR failure and completes only after the server accepts it', async () => {
  render(<OnboardingScreen />);
  selectRoom();

  await openIdentity();
  fireEvent.click(screen.getByRole('button', { name: 'Chụp ảnh mặt trước' }));
  await screen.findByText(
    'Thông tin đã đọc hoặc nhập trước đó được giữ lại. Bạn có thể quét lại hoặc nhập thủ công.',
  );
  expect(state.image.mock.calls[0][0]).toBe('/api/v1/ocr/identity/resident-1/front');
  manualIdentity();
  expect(
    (screen.getByRole('button', { name: 'Xác nhận thông tin' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));
  state.failConfirm = true;
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thông tin' }));
  await within(screen.getByRole('dialog')).findByText(
    'Không thể hoàn thành. Kiểm tra kết nối và địa chỉ HTTPS.',
  );
  expect(
    (screen.getByRole('button', { name: 'Tiếp tục tạo hợp đồng' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  state.failConfirm = false;
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thông tin' }));
  await screen.findByText('Đã xác minh CCCD');
  expect(screen.queryByRole('button', { name: 'Hoàn tất tiếp nhận' })).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục tạo hợp đồng' }));
  expect(screen.getByRole('dialog', { name: 'Contract preparation' })).toBeTruthy();
  expect(screen.getByText('Room: room; Residents: resident-1')).toBeTruthy();
  expect(state.go).not.toHaveBeenCalledWith('prepare-contract', expect.anything());
  fireEvent.click(screen.getByText('Previous identity step'));
  expect(screen.queryByRole('dialog', { name: 'Contract preparation' })).toBeNull();
  expect(screen.getByText('Đã xác minh CCCD')).toBeTruthy();
});
it('does not blindly create another Resident after a timeout with an unknown save result', async () => {
  render(<OnboardingScreen />);
  selectRoom();

  state.json.mockRejectedValueOnce(new MobileApiError(0, 'request_timeout'));
  fireEvent.click(screen.getByRole('button', { name: 'Bắt đầu quét CCCD' }));
  await screen.findByRole('button', { name: 'Kiểm tra danh sách người ở' });
  fireEvent.click(screen.getByRole('button', { name: 'Bắt đầu quét CCCD' }));
  expect(state.json).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('dialog')).toBeNull();
});
it.each(['Web released contract', 'Contract list'])(
  'keeps Staff on authorized contract routes after %s',
  async (action) => {
    render(<OnboardingScreen />);
    selectRoom();

    await openIdentity();
    manualIdentity();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thông tin' }));
    await screen.findByText('Đã xác minh CCCD');
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục tạo hợp đồng' }));
    fireEvent.click(screen.getByRole('button', { name: action }));
    expect(state.replace).toHaveBeenCalledWith({
      pathname: '/workspace/[screen]',
      params: {
        screen: 'signing',
        contractId: action === 'Web released contract' ? 'released-contract' : '',
      },
    });
    expect(state.disablePrevention).toHaveBeenCalled();
    expect(state.go.mock.calls.some(([destination]) => destination === 'contract')).toBe(false);
  },
);
async function submitAlreadyConfirmed() {
  render(<OnboardingScreen />);
  selectRoom();

  await openIdentity();
  manualIdentity();
  state.json.mockRejectedValueOnce(new MobileApiError(409, 'identity_already_confirmed'));
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thông tin' }));
  await screen.findByRole('button', { name: 'Dùng hồ sơ đã xác nhận' });
}
it('recovers identity_already_confirmed only after explicit use of the same server-verified resident', async () => {
  await submitAlreadyConfirmed();
  expect(screen.getByRole('button', { name: 'Tiếp tục tạo hợp đồng' })).toHaveProperty(
    'disabled',
    true,
  );
  expect(screen.getByRole('button', { name: 'Xác nhận thông tin' })).toHaveProperty(
    'disabled',
    true,
  );
  state.request.mockResolvedValueOnce([
    { id: 'resident-1', roomId: 'room', verificationStatus: 1 },
  ]);
  fireEvent.click(screen.getByRole('button', { name: 'Dùng hồ sơ đã xác nhận' }));
  await screen.findByText('Đã xác minh CCCD');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(state.json).toHaveBeenCalledTimes(2); // Create + rejected confirm, no overwrite/replay.
  act(() => state.listeners.forEach((listener) => listener('background')));
  expect(screen.getByRole('button', { name: 'Tiếp tục tạo hợp đồng' })).toHaveProperty(
    'disabled',
    false,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục tạo hợp đồng' }));
  expect(screen.getByRole('dialog', { name: 'Contract preparation' })).toBeTruthy();
  expect(screen.getByText('Room: room; Residents: resident-1')).toBeTruthy();
  expect(state.go).not.toHaveBeenCalledWith('prepare-contract', expect.anything());
  fireEvent.click(screen.getByText('Previous identity step'));
  expect(screen.queryByRole('dialog', { name: 'Contract preparation' })).toBeNull();
  expect(screen.getByText('Đã xác minh CCCD')).toBeTruthy();
});
it.each(['wrong-id', 'wrong-room', 'pending', 'rejected', 'forbidden'])(
  'keeps identity recovery blocked when the scoped lookup is unsuitable (%s)',
  async (scenario) => {
    await submitAlreadyConfirmed();
    if (scenario === 'forbidden') state.request.mockRejectedValueOnce(new MobileApiError(403));
    else
      state.request.mockResolvedValueOnce([
        {
          id: scenario === 'wrong-id' ? 'other' : 'resident-1',
          roomId: scenario === 'wrong-room' ? 'other' : 'room',
          verificationStatus: scenario === 'pending' ? 0 : scenario === 'rejected' ? 2 : 1,
        },
      ]);
    fireEvent.click(screen.getByRole('button', { name: 'Dùng hồ sơ đã xác nhận' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Dùng hồ sơ đã xác nhận' })).toHaveProperty(
        'disabled',
        false,
      ),
    );
    expect(screen.getByText('Chờ xác nhận')).toBeTruthy();
    expect(state.go).not.toHaveBeenCalled();
    expect(state.json).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Tiếp tục tạo hợp đồng' })).toHaveProperty(
      'disabled',
      true,
    );
  },
);
it('keeps a rejected confirmation error visible after closing the form and can read back a committed save', async () => {
  await submitAlreadyConfirmed();
  closeIdentity();
  expect(screen.getByRole('alert').textContent).toContain('Dữ liệu vừa nhập không được ghi đè');
  state.request.mockResolvedValueOnce([
    { id: 'resident-1', roomId: 'room', verificationStatus: 1 },
  ]);
  fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra trạng thái đã lưu' }));
  await screen.findByText('Đã xác minh CCCD');
  act(() => state.listeners.forEach((listener) => listener('background')));
  expect(screen.getByText('Đã xác minh CCCD')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(state.json).toHaveBeenCalledTimes(2);
});
it('recovers a committed confirmation after the app backgrounds before its response arrives', async () => {
  render(<OnboardingScreen />);
  selectRoom();

  await openIdentity();
  manualIdentity();
  let complete!: (result: unknown) => void;
  state.json.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thông tin' }));
  act(() => state.listeners.forEach((listener) => listener('background')));
  await act(async () => complete({ id: 'resident-1', verificationStatus: 1 }));
  expect(screen.getByText('Chờ xác nhận')).toBeTruthy();
  state.request.mockResolvedValueOnce([
    { id: 'resident-1', roomId: 'room', verificationStatus: 1 },
  ]);
  fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra trạng thái đã lưu' }));
  await screen.findByText('Đã xác minh CCCD');
  expect(state.json).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('button', { name: 'Tiếp tục tạo hợp đồng' })).toHaveProperty(
    'disabled',
    false,
  );
});
it.each(['pending', 'wrong-id', 'wrong-room', 'forbidden'])(
  'does not recover an unverified or inaccessible saved status (%s)',
  async (scenario) => {
    render(<OnboardingScreen />);
    selectRoom();

    await openIdentity();
    closeIdentity();
    if (scenario === 'forbidden') state.request.mockRejectedValueOnce(new MobileApiError(403));
    else
      state.request.mockResolvedValueOnce([
        {
          id: scenario === 'wrong-id' ? 'other' : 'resident-1',
          roomId: scenario === 'wrong-room' ? 'other' : 'room',
          verificationStatus: scenario === 'pending' ? 0 : 1,
        },
      ]);
    fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra trạng thái đã lưu' }));
    await screen.findByRole('alert');
    expect(screen.getAllByText('Chưa quét').length).toBeGreaterThan(0);
    expect(screen.queryByText('Đã xác minh CCCD')).toBeNull();
    expect(screen.getByRole('button', { name: 'Tiếp tục tạo hợp đồng' })).toHaveProperty(
      'disabled',
      true,
    );
    expect(state.json).toHaveBeenCalledOnce();
  },
);
it('retains unconfirmed identity edits across steps and keeps each person separate', async () => {
  render(<OnboardingScreen />);
  selectRoom();

  addFamilyMember();

  await openIdentity();
  manualIdentity();
  closeIdentity();
  fireEvent.click(screen.getByRole('button', { name: 'Quay lại' }));
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
  await openIdentity();
  expect((screen.getByRole('textbox', { name: 'Họ và tên' }) as HTMLInputElement).value).toBe(
    'NGƯỜI Ở MẪU',
  );
  closeIdentity();
  await openMemberEditor();
  fireEvent.change(screen.getByRole('textbox', { name: 'Họ và tên' }), {
    target: { value: 'THÀNH VIÊN KIỂM THỬ' },
  });
  expect(state.json).toHaveBeenCalledTimes(2);
});
it('keeps OCR suggestions and Staff edits in memory without confirming them when backgrounded', async () => {
  state.image.mockResolvedValue({
    proposedFields: {
      citizenIdentityNumber: '000000000001',
      fullName: 'NGƯỜI Ở MẪU',
      dateOfBirth: '2000-01-01',
    },
    warnings: ['blur_or_low_detail', 'ocr_partial'],
    missingFields: [],
    confidence: {},
    isFallback: false,
  });
  render(<OnboardingScreen />);
  selectRoom();

  await openIdentity();
  fireEvent.click(screen.getByRole('button', { name: 'Chụp ảnh mặt trước' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Chụp ảnh mặt sau' }));
  await screen.findByText(/Ảnh mờ hoặc thiếu chi tiết/);
  expect(screen.getByText(/OCR đã đọc được một phần thông tin/)).toBeTruthy();
  expect(getToastSnapshot().toast).toBeNull();
  expect(screen.getByText('Chờ bạn kiểm tra và xác nhận')).toBeTruthy();
  expect((screen.getByRole('textbox', { name: 'Họ và tên' }) as HTMLInputElement).value).toBe(
    'NGƯỜI Ở MẪU',
  );
  expect(state.json).toHaveBeenCalledTimes(1); // Creating the draft does not confirm OCR fields.
  expect(
    (screen.getByRole('button', { name: 'Tiếp tục tạo hợp đồng' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  fireEvent.change(screen.getByRole('textbox', { name: 'Họ và tên' }), {
    target: { value: 'TÊN ĐÃ SỬA' },
  });
  act(() => {
    state.listeners.forEach((listener) => listener('background'));
  });
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Nhập thủ công' }));
  await screen.findByRole('dialog');
  expect((screen.getByRole('textbox', { name: 'Họ và tên' }) as HTMLInputElement).value).toBe(
    'TÊN ĐÃ SỬA',
  );
  expect(screen.getByRole('checkbox').getAttribute('aria-checked')).toBe('false');
  expect(state.json).toHaveBeenCalledTimes(1);
});
it('selects either side from the person card and retains per-side progress and manual edits on retry', async () => {
  const proposal = (proposedFields: Record<string, string>) => ({
    proposedFields,
    warnings: [],
    missingFields: [],
    confidence: {},
    isFallback: false,
  });
  state.image
    .mockResolvedValueOnce(proposal({ dateOfIssue: '2024-07-01' }))
    .mockResolvedValueOnce(
      proposal({
        citizenIdentityNumber: '000000000001',
        fullName: 'NGƯỜI MẪU',
        dateOfBirth: '2000-01-01',
      }),
    )
    .mockResolvedValueOnce({
      ...proposal({}),
      isFallback: true,
      warnings: ['ocr_partial', 'unsupported_or_unreadable_layout'],
    });
  render(<OnboardingScreen />);
  selectRoom();
  fireEvent.click(screen.getByRole('button', { name: 'Quét mặt sau' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Chụp ảnh mặt sau' }));
  await screen.findByRole('textbox', { name: 'Ngày cấp (dd/MM/yyyy)' });
  closeIdentity();
  expect(screen.getByText('Đã nhận diện')).toBeTruthy();
  expect(screen.getByText('Chưa quét')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Quét mặt trước' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Chụp ảnh mặt trước' }));
  await screen.findByDisplayValue('NGƯỜI MẪU');
  fireEvent.change(screen.getByRole('textbox', { name: 'Họ và tên' }), {
    target: { value: 'TÊN ĐÃ SỬA' },
  });
  closeIdentity();
  fireEvent.click(screen.getByRole('button', { name: 'Quét lại mặt sau' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Chụp ảnh mặt sau' }));
  expect(await screen.findByDisplayValue('TÊN ĐÃ SỬA')).toBeTruthy();
  expect(screen.getByDisplayValue('01/01/2000')).toBeTruthy();
  expect(screen.getAllByText(/Chưa trích xuất được thông tin từ bố cục/)).toHaveLength(1);
  expect(screen.queryByText(/\(ocr_partial\)/)).toBeNull();
  expect(screen.queryByText(/OCR đã đọc được một phần thông tin/)).toBeNull();
  closeIdentity();
  expect(screen.getByText('Chưa đọc được')).toBeTruthy();
  expect(state.image.mock.calls.map(([path]) => path.split('/').at(-1))).toEqual([
    'back',
    'front',
    'back',
  ]);
  expect(state.json).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Quét lại mặt trước' }));
  await screen.findByRole('button', { name: 'Chụp ảnh mặt trước' });
});

it('scans both existing endpoints and uses the back-side issue date in confirmation', async () => {
  state.image.mockResolvedValue({
    proposedFields: {
      citizenIdentityNumber: '000000000001',
      fullName: 'NGƯỜI Ở MẪU',
      dateOfBirth: '2000-01-01',
    },
    warnings: [],
    missingFields: [],
    confidence: {},
    isFallback: false,
  });
  render(<OnboardingScreen />);
  selectRoom();

  await openIdentity();
  fireEvent.click(screen.getByRole('button', { name: 'Chụp ảnh mặt trước' }));
  await screen.findByRole('button', { name: 'Chụp ảnh mặt sau' });
  expect(screen.queryByRole('textbox', { name: 'Họ và tên' })).toBeNull();
  state.image.mockResolvedValueOnce({
    proposedFields: { dateOfIssue: '2021-06-15' },
    warnings: [],
    missingFields: [],
    confidence: {},
    isFallback: false,
  });
  fireEvent.click(screen.getByRole('button', { name: 'Chụp ảnh mặt sau' }));
  await screen.findByRole('textbox', { name: 'Họ và tên' });
  expect(screen.queryByRole('button', { name: 'Nhập thủ công / Kiểm tra thông tin' })).toBeNull();
  expect((screen.getByRole('textbox', { name: 'Họ và tên' }) as HTMLInputElement).value).toBe(
    'NGƯỜI Ở MẪU',
  );
  expect(
    (screen.getByRole('textbox', { name: 'Ngày cấp (dd/MM/yyyy)' }) as HTMLInputElement).value,
  ).toBe('15/06/2021');
  fireEvent.change(screen.getByRole('textbox', { name: 'Ngày cấp (dd/MM/yyyy)' }), {
    target: { value: '16/06/2021' },
  });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thông tin' }));
  await screen.findByText('Đã xác minh CCCD');
  expect(state.image).toHaveBeenCalledTimes(2);
  expect(state.image.mock.calls[0][0]).toBe('/api/v1/ocr/identity/resident-1/front');
  expect(state.image.mock.calls[1][0]).toBe('/api/v1/ocr/identity/resident-1/back');
  expect(state.json.mock.calls.at(-1)?.[1]).toMatchObject({
    dateOfIssue: '2021-06-16',
    dateOfBirth: '2000-01-01',
  });
  expect(
    (screen.getByRole('button', { name: 'Tiếp tục tạo hợp đồng' }) as HTMLButtonElement).disabled,
  ).toBe(false);
});
it('retries the back side independently and preserves Staff edits and front fields', async () => {
  const proposal = (proposedFields: Record<string, string>) => ({
    proposedFields,
    warnings: [],
    missingFields: [],
    confidence: {},
    isFallback: false,
  });
  state.image
    .mockResolvedValueOnce(
      proposal({
        citizenIdentityNumber: '000000000001',
        fullName: 'NGƯỜI MẪU',
        dateOfBirth: '2000-01-01',
      }),
    )
    .mockResolvedValueOnce(proposal({ dateOfIssue: '2020-02-03' }))
    .mockResolvedValueOnce(proposal({ dateOfIssue: '2021-04-05' }))
    .mockResolvedValueOnce({ ...proposal({}), isFallback: true })
    .mockResolvedValueOnce(proposal({ dateOfIssue: '2022-06-07' }));
  render(<OnboardingScreen />);
  selectRoom();

  await openIdentity();
  fireEvent.click(screen.getByRole('button', { name: 'Chụp ảnh mặt trước' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Chụp ảnh mặt sau' }));
  await screen.findByRole('textbox', { name: 'Họ và tên' });
  fireEvent.change(screen.getByRole('textbox', { name: 'Họ và tên' }), {
    target: { value: 'STAFF ĐÃ SỬA' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Chụp lại mặt sau' }));
  fireEvent.click(screen.getByRole('button', { name: 'Chụp ảnh mặt sau' }));
  await screen.findByRole('textbox', { name: 'Họ và tên' });
  expect((screen.getByRole('textbox', { name: 'Họ và tên' }) as HTMLInputElement).value).toBe(
    'STAFF ĐÃ SỬA',
  );
  expect(
    (screen.getByRole('textbox', { name: 'Ngày sinh (dd/MM/yyyy)' }) as HTMLInputElement).value,
  ).toBe('01/01/2000');
  expect(
    (screen.getByRole('textbox', { name: 'Ngày cấp (dd/MM/yyyy)' }) as HTMLInputElement).value,
  ).toBe('03/02/2020');
  expect(screen.getByText(/Cần đối chiếu: Các lần đọc không khớp/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Chụp lại mặt sau' }));
  fireEvent.click(screen.getByRole('button', { name: 'Chụp ảnh mặt sau' }));
  expect(await screen.findByDisplayValue('03/02/2020')).toBeTruthy();
  fireEvent.change(screen.getByRole('textbox', { name: 'Ngày cấp (dd/MM/yyyy)' }), {
    target: { value: '06/04/2021' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Chụp lại mặt sau' }));
  fireEvent.click(screen.getByRole('button', { name: 'Chụp ảnh mặt sau' }));
  await screen.findByRole('textbox', { name: 'Họ và tên' });
  expect(
    (screen.getByRole('textbox', { name: 'Ngày cấp (dd/MM/yyyy)' }) as HTMLInputElement).value,
  ).toBe('06/04/2021');
  expect(state.image.mock.calls.map((call) => call[0].split('/').at(-1))).toEqual([
    'front',
    'back',
    'back',
    'back',
    'back',
  ]);
});
it.each([
  ['ocr_timeout', 'Xử lý OCR vượt thời gian cho phép.'],
  ['ocr_unavailable', 'Dịch vụ đọc ảnh tạm thời chưa sẵn sàng. Hãy thử lại hoặc nhập thủ công.'],
  ['ocr_busy', 'Máy chủ đang xử lý ảnh khác. Hãy thử lại.'],
  ['no_text', 'Không phát hiện được chữ trong ảnh.'],
])('preserves front fields and explains %s when the back scan fails', async (code, message) => {
  state.image
    .mockResolvedValueOnce({
      proposedFields: { fullName: 'NGƯỜI MẪU' },
      warnings: [],
      missingFields: [],
      confidence: {},
      isFallback: false,
    })
    .mockResolvedValueOnce({
      proposedFields: {},
      warnings: [code],
      missingFields: [],
      confidence: {},
      isFallback: true,
    });
  render(<OnboardingScreen />);
  selectRoom();

  await openIdentity();
  fireEvent.click(screen.getByRole('button', { name: 'Chụp ảnh mặt trước' }));
  await screen.findByRole('button', { name: 'Chụp ảnh mặt sau' });
  closeIdentity();
  expect(screen.getByRole('button', { name: 'Tiếp tục quét' })).toBeTruthy();
  expect(screen.getAllByText('Đọc được một phần')).toHaveLength(1);
  await openIdentity();
  fireEvent.click(screen.getByRole('button', { name: 'Chụp ảnh mặt sau' }));
  await screen.findByRole('textbox', { name: 'Ngày cấp (dd/MM/yyyy)' });
  expect(
    (screen.getByRole('textbox', { name: 'Ngày cấp (dd/MM/yyyy)' }) as HTMLInputElement).value,
  ).toBe('');
  expect(screen.getByText('Chưa đọc được Ngày cấp. Vui lòng nhập theo giấy tờ.')).toBeTruthy();
  expect(getToastSnapshot().toast).toMatchObject({
    type: 'warning',
    message: expect.stringContaining(message),
  });
  closeIdentity();
  expect(screen.getAllByText('Đọc được một phần')).toHaveLength(1);
  expect(screen.getByText('Chưa đọc được')).toBeTruthy();
});
it('keeps usable fields and shows quality hints separately from a layout failure', async () => {
  state.image
    .mockResolvedValueOnce({
      proposedFields: { fullName: 'NGƯỜI MẪU' },
      warnings: ['unsupported_or_unreadable_layout', 'ocr_timeout', 'identity_small_card'],
      missingFields: [],
      confidence: {},
      isFallback: false,
    })
    .mockResolvedValueOnce({
      proposedFields: {},
      warnings: ['no_text', 'identity_low_light', 'possible_glare'],
      missingFields: [],
      confidence: {},
      isFallback: true,
    });
  render(<OnboardingScreen />);
  selectRoom();
  await openIdentity();
  fireEvent.click(screen.getByRole('button', { name: 'Chụp ảnh mặt trước' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Chụp ảnh mặt sau' }));
  expect(await screen.findByDisplayValue('NGƯỜI MẪU')).toBeTruthy();
  expect(screen.getByText(/Đã đọc được một phần/)).toBeTruthy();
  expect(screen.getByText(/Thẻ còn nhỏ trong ảnh/)).toBeTruthy();
  expect(screen.getByText(/Vùng chữ thiếu sáng/)).toBeTruthy();
  expect(screen.getByText(/Ảnh có thể bị lóa/)).toBeTruthy();
  expect(screen.queryByText(/Chưa trích xuất được thông tin từ bố cục/)).toBeNull();
  expect(screen.getByRole('checkbox').getAttribute('aria-checked')).toBe('false');
  expect(state.json).toHaveBeenCalledTimes(1);
});
it('explains a transport timeout and retains unconfirmed values for manual review', async () => {
  state.image
    .mockResolvedValueOnce({
      proposedFields: { fullName: 'NGƯỜI MẪU' },
      warnings: [],
      missingFields: [],
      confidence: {},
      isFallback: false,
    })
    .mockRejectedValueOnce(new MobileApiError(0, 'request_timeout'));
  render(<OnboardingScreen />);
  selectRoom();
  await openIdentity();
  fireEvent.click(screen.getByRole('button', { name: 'Chụp ảnh mặt trước' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Chụp ảnh mặt sau' }));
  expect(await screen.findByDisplayValue('NGƯỜI MẪU')).toBeTruthy();
  expect(screen.getByText(/Gửi ảnh hoặc nhận kết quả OCR quá thời gian chờ/)).toBeTruthy();
  expect(screen.getByRole('checkbox').getAttribute('aria-checked')).toBe('false');
  expect(state.json).toHaveBeenCalledTimes(1);
});
it('does not mark a person confirmed when the response lacks a verified status', async () => {
  render(<OnboardingScreen />);
  selectRoom();

  await openIdentity();
  manualIdentity();
  state.json.mockResolvedValueOnce({ id: 'resident-1', verificationStatus: 0 });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thông tin' }));
  await within(screen.getByRole('dialog')).findByText(
    'Không thể hoàn thành. Kiểm tra kết nối và địa chỉ HTTPS.',
  );
  expect(screen.getByText('Chờ xác nhận')).toBeTruthy();
  expect(
    (screen.getByRole('button', { name: 'Tiếp tục tạo hợp đồng' }) as HTMLButtonElement).disabled,
  ).toBe(true);
});
it('requires the server to confirm every selected identity before opening the contract', async () => {
  render(<OnboardingScreen />);
  selectRoom();
  addFamilyMember();
  for (let index = 0; index < 2; index++) {
    await openMemberOrRepresentative(index);
    manualIdentity();
    fireEvent.change(screen.getByRole('textbox', { name: 'Số CCCD (12 chữ số)' }), {
      target: { value: index === 0 ? '000000000001' : '000000000002' },
    });
    expect(screen.getByRole('button', { name: 'Tiếp tục tạo hợp đồng' })).toHaveProperty(
      'disabled',
      true,
    );
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thông tin' }));
    await screen.findByText(`Đã xác nhận ${index + 1}/2`);
  }
  expect(screen.getByRole('button', { name: 'Tiếp tục tạo hợp đồng' })).toHaveProperty(
    'disabled',
    false,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục tạo hợp đồng' }));
  await screen.findByRole('dialog', { name: 'Contract preparation' });
  expect(screen.getByText('Room: room; Residents: resident-1,resident-2')).toBeTruthy();
  expect(state.request).not.toHaveBeenCalled();
});
async function openMemberOrRepresentative(index: number) {
  const personToOpen = screen.queryByRole('button', { name: `Xác minh Người ở ${index + 1}` });
  if (personToOpen) fireEvent.click(personToOpen);
  const actions = screen.getAllByRole('button', { name: /^(Nhập thủ công|Xem \/ sửa thông tin)$/ });
  fireEvent.click(actions[0]);
  await screen.findByRole('dialog');
}

it('keeps a failed member confirmation pending and reuses its identity when retrying and going Back', async () => {
  render(<OnboardingScreen />);
  selectRoom();
  addFamilyMember();
  await openMemberEditor();
  manualIdentity();
  fireEvent.click(screen.getByRole('checkbox'));
  state.failConfirm = true;
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thông tin' }));
  await within(screen.getByRole('dialog')).findByRole('alert');
  expect(screen.getByText('Đã xác nhận 0/2')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Tiếp tục tạo hợp đồng' })).toHaveProperty(
    'disabled',
    true,
  );
  state.failConfirm = false;
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thông tin' }));
  await screen.findByText('Đã xác nhận 1/2');
  fireEvent.click(screen.getByRole('button', { name: 'Quay lại' }));
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }));
  expect(screen.getByText('Đã xác nhận 1/2')).toBeTruthy();
  expect(
    state.json.mock.calls.filter(([path]) => path === '/api/v1/capture/residents'),
  ).toHaveLength(1);
  expect(state.json.mock.calls.filter(([path]) => path.endsWith('/confirm'))).toHaveLength(2);
  expect(state.request).not.toHaveBeenCalled();
});

it('handles Android Back without losing the selected step or manual edits', async () => {
  render(<OnboardingScreen />);
  selectRoom();

  expect(screen.queryByRole('button', { name: 'Chụp ảnh mặt trước' })).toBeNull();
  await openIdentity();
  manualIdentity();
  fireEvent.click(screen.getByRole('button', { name: 'Android Back' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('button', { name: 'Tiếp tục tạo hợp đồng' })).toBeTruthy();
  await openIdentity();
  expect((screen.getByRole('textbox', { name: 'Họ và tên' }) as HTMLInputElement).value).toBe(
    'NGƯỜI Ở MẪU',
  );
  expect(state.json).toHaveBeenCalledTimes(1);
});
it('shows existing validation errors at each field without sending invalid data', async () => {
  render(<OnboardingScreen />);
  selectRoom();

  await openIdentity();
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: 'Nhập thủ công' }),
  );
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thông tin' }));
  expect(screen.getByText('Nhập đủ 12 chữ số CCCD.')).toBeTruthy();
  expect(screen.getByText('Nhập họ và tên theo giấy tờ.')).toBeTruthy();
  expect(screen.getByText('Nhập ngày hợp lệ theo dd/MM/yyyy.')).toBeTruthy();
  expect(state.json).toHaveBeenCalledTimes(1);
});
it('aborts a closed representative OCR flow and ignores a late response while editing the family member', async () => {
  let finish!: (value: unknown) => void;
  state.image.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(<OnboardingScreen />);
  selectRoom();

  addFamilyMember();

  await openIdentity();
  fireEvent.click(screen.getByRole('button', { name: 'Chụp ảnh mặt trước' }));
  closeIdentity();
  expect(state.image.mock.calls[0][2].aborted).toBe(true);
  await openMemberEditor();
  fireEvent.change(screen.getByRole('textbox', { name: 'Họ và tên' }), {
    target: { value: 'THÀNH VIÊN KIỂM THỬ' },
  });
  await act(async () =>
    finish({
      proposedFields: { fullName: 'LATE RESULT' },
      warnings: [],
      missingFields: [],
      confidence: {},
      isFallback: false,
    }),
  );
  expect((screen.getByRole('textbox', { name: 'Họ và tên' }) as HTMLInputElement).value).toBe(
    'THÀNH VIÊN KIỂM THỬ',
  );
  expect(screen.queryByText('LATE RESULT')).toBeNull();
});
const signature = (id: string, status: string): Signature => ({
  id,
  signerUserId: id,
  status,
  signedAt: null,
});
it('keeps a one-sided contract at signing and never presents it as active or paid', () => {
  const contract = {
    status: 'PendingSigning',
    signatures: [signature('owner', 'Signed')],
    ownerSignerId: 'owner',
    tenantUserId: 'tenant',
  } as ContractView;
  render(<ContractProgress contract={contract} readiness={null} />);
  expect(screen.getByText('Đang chờ khách thuê ký')).toBeTruthy();
  expect(screen.getByText('Bước 5/7')).toBeTruthy();
  expect(screen.queryByText('Hợp đồng đã được kích hoạt.')).toBeNull();
  expect(screen.queryByText('Tiền cọc đã được đối chiếu đầy đủ.')).toBeNull();
});
it('does not count simulated or failed signatures as verified signatures', () => {
  expect(signerState([signature('owner', 'Simulated')], 'owner')).toBe('unsigned');
  expect(signerState([signature('owner', 'Failed')], 'owner')).toBe('unsigned');
  expect(signerState([signature('owner', 'Requested')], 'owner')).toBe('waiting');
});
it('moves the display to payment only after both verified signatures without activating the contract', () => {
  const contract = {
    status: 'PendingActivation',
    signatures: [signature('owner', 'Signed'), signature('tenant', 'Signed')],
    ownerSignerId: 'owner',
    tenantUserId: 'tenant',
  } as ContractView;
  render(<ContractProgress contract={contract} readiness={null} />);
  expect(screen.getByText('Bước 6/7')).toBeTruthy();
  expect(screen.getByText('Chưa có thông tin đối chiếu tiền cọc.')).toBeTruthy();
  expect(screen.queryByText('Hợp đồng đã được kích hoạt.')).toBeNull();
});
