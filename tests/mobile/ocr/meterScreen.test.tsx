// @vitest-environment jsdom
import React, { useEffect } from 'react';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  image: vi.fn(),
  request: vi.fn(),
  json: vi.fn(),
  onState: null as ((state: string) => void) | null,
  success: vi.fn(),
}));
vi.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ taskId: 'synthetic-task' }),
  Redirect: () => null,
  useFocusEffect: (callback: () => void) => useEffect(callback, [callback]),
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (s: unknown) => s },
  View: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  AppState: {
    addEventListener: (_event: string, callback: (state: string) => void) => {
      mocks.onState = callback;
      return { remove: vi.fn() };
    },
  },
}));
type Children = { children?: React.ReactNode };
vi.mock('../../../src/mobile/src/theme/theme', () => ({ colors: {} }));
vi.mock('react-native-paper', () => ({
  ActivityIndicator: () => <span>Đang tải</span>,
  Text: ({ children }: Children) => <span>{children}</span>,
  Button: ({
    children,
    onPress,
    disabled,
  }: Children & { onPress: () => void; disabled?: boolean }) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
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
          disabled={disabled}
          onChange={onPress}
        />
        {label}
      </label>
    ),
  },
}));
vi.mock('../../../src/mobile/src/components/WorkspaceShell', () => ({
  WorkspaceShell: ({ children }: Children) => <main>{children}</main>,
}));
vi.mock('../../../src/mobile/src/components/WorkspaceKit', () => ({
  Box: ({ children }: Children) => <div>{children}</div>,
  Pill: ({ children }: Children) => <span>{children}</span>,
  Heading: () => null,
  ui: {},
}));
vi.mock('../../../src/mobile/src/screens/MeterRoomOverview', () => ({
  MeterRoomOverview: ({
    tasks,
    onSelect,
  }: {
    tasks: { id: string }[];
    onSelect: (id: string) => void;
  }) => (
    <div>
      {tasks.map((task) => (
        <button key={task.id} onClick={() => onSelect(task.id)}>
          Chọn đồng hồ
        </button>
      ))}
    </div>
  ),
}));
vi.mock('../../../src/mobile/src/lib/toast', async (original) => ({
  ...(await original<typeof import('../../../src/mobile/src/lib/toast')>()),
  showSuccess: mocks.success,
}));
vi.mock('../../../src/mobile/src/components/Controls', () => ({
  Page: ({ children }: Children) => <div>{children}</div>,
  styles: {},
  Field: ({
    label,
    value,
    onChange,
  }: {
    label: string;
    value: string;
    onChange: (value: string) => void;
  }) => (
    <label>
      {label}
      <input value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  ),
}));
vi.mock('../../../src/mobile/src/components/CameraCapture', () => ({
  CameraCapture: ({
    onCapture,
    onPhotoCleared,
    disabled,
    captureInstruction,
  }: {
    onCapture: (bytes: Uint8Array) => Promise<void>;
    onPhotoCleared: () => void;
    disabled?: boolean;
    captureInstruction?: string;
  }) => (
    <button
      disabled={disabled}
      data-guidance={captureInstruction}
      onClick={() => {
        onPhotoCleared();
        void onCapture(new Uint8Array([1, 2, 3]));
      }}
    >
      Chụp ảnh thử
    </button>
  ),
}));
vi.mock('../../../src/mobile/src/lib/SessionProvider', () => ({
  useSession: () => ({ api: mocks, session: { roles: ['Staff'] } }),
}));
vi.mock('../../../src/mobile/src/features/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({ staffLocationId: 'synthetic-location' }),
}));
import MeterScreen from '../../../src/mobile/src/app/meter';

const confirmLabel = 'Tôi đã đối chiếu ảnh và chỉ số';
const valueLabel = 'Chỉ số công tơ điện (kWh)';
const saveLabel = 'Xác nhận chỉ số';
beforeEach(() => {
  vi.resetAllMocks();
  mocks.request.mockResolvedValue({
    id: 'synthetic-task',
    locationId: 'synthetic-location',
    status: 0,
    location: 'Synthetic',
    room: 'P1',
    meterCode: 'E1',
    readingDate: '2026-11-04',
    decimalPlaces: 1,
    previousValue: '100',
    utilityType: 0,
  });
});
afterEach(cleanup);
async function capture() {
  const select = screen.queryByText('Chọn đồng hồ');
  if (select) fireEvent.click(select);
  else if (!screen.queryByText('Chụp ảnh thử'))
    fireEvent.click(await screen.findByText('Chọn đồng hồ'));
  fireEvent.click(await screen.findByText('Chụp ảnh thử'));
  await waitFor(() => expect(mocks.image).toHaveBeenCalled());
}

it('rejects an unsuccessful evidence upload without enabling confirmation', async () => {
  mocks.image.mockRejectedValueOnce(new Error('Synthetic upload rejected'));
  render(<MeterScreen />);
  await capture();
  expect(
    await screen.findByText('Không thể hoàn thành. Kiểm tra kết nối và địa chỉ HTTPS.'),
  ).toBeTruthy();
  expect(screen.queryByLabelText(valueLabel)).toBeNull();
  expect(screen.queryByText(saveLabel)).toBeNull();
  expect(mocks.json).not.toHaveBeenCalled();
});

it('requires a manual reading and human review after the server stores evidence', async () => {
  mocks.image.mockResolvedValueOnce({ id: 'evidence' });
  render(<MeterScreen />);
  await capture();
  expect(await screen.findByLabelText(valueLabel)).toHaveValue('');
  expect(mocks.image.mock.calls[0][0]).toBe('/api/v1/capture/meter-tasks/synthetic-task/evidence');
  expect(mocks.image.mock.calls[0][3]).toBe('PUT');
  expect(screen.getByLabelText(confirmLabel)).not.toBeChecked();
  expect(screen.getByText(saveLabel)).toBeDisabled();
  fireEvent.change(screen.getByLabelText(valueLabel), { target: { value: '125' } });
  expect(screen.getByLabelText(valueLabel)).toHaveValue('125');
  expect(screen.getByText(saveLabel)).toBeDisabled();
  expect(mocks.json).not.toHaveBeenCalled();
});

const availablePath = '/api/v1/ocr/meter-availability';
const ocrPath = '/api/v1/ocr/meter-tasks/synthetic-task';
const evidencePath = '/api/v1/capture/meter-tasks/synthetic-task/evidence';
function configureOcr(capability: unknown = { available: true }) {
  const task = mocks.request.getMockImplementation()!;
  mocks.request.mockImplementation((path: string, ...args: unknown[]) =>
    path === availablePath
      ? capability instanceof Error
        ? Promise.reject(capability)
        : Promise.resolve(capability)
      : task(path, ...args),
  );
}
const suggestion = (reading: string, isFallback = false) => ({
  proposedFields: { reading },
  warnings: [],
  missingFields: [],
  confidence: { reading: 0.95 },
  isFallback,
  requiresConfirmation: true,
});

it('allows skipping OCR after upload, ignores a late proposal and keeps the uploaded evidence', async () => {
  configureOcr();
  let release!: (value: unknown) => void;
  mocks.image.mockResolvedValueOnce({ id: 'evidence' }).mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  render(<MeterScreen />);
  await capture();
  const skip = await screen.findByText('Bỏ qua OCR, nhập tay');
  expect(screen.queryByLabelText(valueLabel)).toBeNull();
  fireEvent.click(skip);
  expect(mocks.image.mock.calls[1][2].aborted).toBe(true);
  await act(async () => release(suggestion('999')));
  const field = await screen.findByLabelText(valueLabel);
  expect(field).toHaveValue('');
  expect(screen.getByText(/Đã dừng OCR/)).toBeTruthy();
  fireEvent.change(field, { target: { value: '126' } });
  fireEvent.click(screen.getByLabelText(confirmLabel));
  mocks.json.mockResolvedValue({ id: 'reading', confirmedValue: '126' });
  fireEvent.click(screen.getByText(saveLabel));
  await waitFor(() => expect(mocks.json).toHaveBeenCalledTimes(1));
  expect(mocks.json.mock.calls[0][1]).toEqual({
    humanConfirmed: true,
    confirmedValue: '126',
    evidenceId: 'evidence',
  });
  expect(mocks.image.mock.calls.map(([path]) => path)).toEqual([evidencePath, ocrPath]);
});

it('uses the server task profile and same image for a suggestion, then requires human confirmation', async () => {
  configureOcr();
  mocks.image.mockResolvedValueOnce({ id: 'evidence' }).mockResolvedValueOnce({
    ...suggestion('125.0'),
    warnings: ['billing_register_unverified'],
  });
  render(<MeterScreen />);
  await capture();
  const field = await screen.findByLabelText(valueLabel);
  expect(field).toHaveValue('125');
  expect(mocks.image.mock.calls.map(([path]) => path)).toEqual([evidencePath, ocrPath]);
  expect(mocks.image.mock.calls[0][1]).toBe(mocks.image.mock.calls[1][1]);
  expect(mocks.image.mock.calls[0][3]).toBe('PUT');
  expect(screen.getByText(/Chỉ số OCR đề xuất/)).toBeTruthy();
  expect(screen.getByText(/tổng chỉ số dùng tính tiền/)).toBeTruthy();
  expect(screen.getByLabelText(confirmLabel)).not.toBeChecked();
  expect(screen.getByText(saveLabel)).toBeDisabled();
  expect(mocks.json).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: '126' } });
  fireEvent.click(screen.getByLabelText(confirmLabel));
  mocks.json.mockResolvedValue({ id: 'reading', confirmedValue: '126' });
  fireEvent.click(screen.getByText(saveLabel));
  await waitFor(() => expect(mocks.json).toHaveBeenCalledTimes(1));
  expect(mocks.json.mock.calls[0][1]).toEqual({
    humanConfirmed: true,
    confirmedValue: '126',
    evidenceId: 'evidence',
  });
});

it.each(['fallback', 'fraction', 'error'] as const)(
  'preserves the uploaded evidence on OCR %s',
  async (mode) => {
    configureOcr();
    mocks.image.mockResolvedValueOnce({ id: 'evidence' });
    if (mode === 'error') mocks.image.mockRejectedValueOnce(new Error('OCR unavailable'));
    else
      mocks.image.mockResolvedValueOnce(
        suggestion(mode === 'fraction' ? '125.5' : '125', mode === 'fallback'),
      );
    render(<MeterScreen />);
    await capture();
    const field = await screen.findByLabelText(valueLabel);
    expect(field).toHaveValue('');
    expect(screen.getByText(/OCR chưa đọc được/)).toBeTruthy();
    if (mode === 'fraction') expect(screen.getByText(/Không tự làm tròn/)).toBeTruthy();
    fireEvent.change(field, { target: { value: '126' } });
    fireEvent.click(screen.getByLabelText(confirmLabel));
    mocks.json.mockResolvedValue({ id: 'reading', confirmedValue: '126' });
    fireEvent.click(screen.getByText(saveLabel));
    await waitFor(() => expect(mocks.json).toHaveBeenCalledTimes(1));
    expect(mocks.json.mock.calls[0][1]).toEqual({
      humanConfirmed: true,
      confirmedValue: '126',
      evidenceId: 'evidence',
    });
    expect(mocks.image.mock.calls.map(([path]) => path)).toEqual([evidencePath, ocrPath]);
  },
);

it.each([{ available: false }, { available: 'true' }, new Error('404')])(
  'does not send OCR bytes when server capability is absent or invalid: %j',
  async (capability) => {
    configureOcr(capability);
    mocks.image.mockResolvedValueOnce({ id: 'evidence' });
    render(<MeterScreen />);
    await capture();
    expect(await screen.findByLabelText(valueLabel)).toHaveValue('');
    expect(mocks.request.mock.calls.filter(([path]) => path === availablePath)).toHaveLength(1);
    expect(mocks.image.mock.calls.map(([path]) => path)).toEqual([evidencePath]);
    expect(screen.getByText(saveLabel)).toBeDisabled();
  },
);

it.each([
  [0, 'dãy bánh số công tơ cơ'],
  [1, 'màn hình điện tử'],
] as const)('uses camera guidance from task display %s', async (display, guidance) => {
  const task = mocks.request.getMockImplementation()!;
  mocks.request.mockImplementation(async (...args: unknown[]) => ({
    ...(await task(...args)),
    display,
  }));
  render(<MeterScreen />);
  fireEvent.click(await screen.findByText('Chọn đồng hồ'));
  expect(await screen.findByText('Chụp ảnh thử')).toHaveAttribute(
    'data-guidance',
    expect.stringContaining(guidance),
  );
});

it('shows upload progress and saves only one explicitly confirmed integer reading', async () => {
  let finishUpload!: (value: unknown) => void;
  mocks.image.mockReturnValueOnce(
    new Promise((resolve) => {
      finishUpload = resolve;
    }),
  );
  let finishSave!: (value: unknown) => void;
  mocks.json.mockReturnValue(
    new Promise((resolve) => {
      finishSave = resolve;
    }),
  );
  render(<MeterScreen />);
  await capture();
  expect(screen.getByText('Đang tải ảnh minh chứng…')).toBeTruthy();
  expect(screen.queryByLabelText(valueLabel)).toBeNull();
  await act(async () => finishUpload({ id: 'evidence' }));
  const field = await screen.findByLabelText(valueLabel);
  fireEvent.change(field, { target: { value: '123.5' } });
  fireEvent.click(screen.getByLabelText(confirmLabel));
  expect(screen.getByText(saveLabel)).toBeDisabled();
  expect(mocks.json).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: '124' } });
  expect(screen.getByLabelText(confirmLabel)).not.toBeChecked();
  fireEvent.click(screen.getByLabelText(confirmLabel));
  const save = screen.getByRole('button', { name: saveLabel });
  fireEvent.click(save);
  fireEvent.click(save);
  expect(screen.getByRole('button', { name: 'Đang lưu chỉ số…' })).toBeDisabled();
  await waitFor(() => expect(mocks.json).toHaveBeenCalledTimes(1));
  expect(mocks.json.mock.calls[0][1]).toEqual({
    humanConfirmed: true,
    confirmedValue: '124',
    evidenceId: 'evidence',
  });
  await act(async () =>
    finishSave({ id: 'reading', confirmedValue: '124', previousValue: '100', consumption: '24' }),
  );
  await waitFor(() => expect(mocks.success).toHaveBeenCalledWith('Đã lưu chỉ số.'));
  expect(await screen.findByText('Chọn đồng hồ')).toBeTruthy();
});

it('clears the old reading and evidence on a failed retake and permits a fresh retry', async () => {
  mocks.image
    .mockResolvedValueOnce({ id: 'old-evidence' })
    .mockRejectedValueOnce(new Error('Synthetic offline'))
    .mockResolvedValueOnce({ id: 'new-evidence' });
  render(<MeterScreen />);
  await capture();
  fireEvent.change(await screen.findByLabelText(valueLabel), { target: { value: '124' } });
  fireEvent.click(screen.getByLabelText(confirmLabel));
  await capture();
  expect(
    await screen.findByText('Không thể hoàn thành. Kiểm tra kết nối và địa chỉ HTTPS.'),
  ).toBeTruthy();
  expect(screen.queryByLabelText(valueLabel)).toBeNull();
  expect(mocks.json).not.toHaveBeenCalled();
  await capture();
  expect(await screen.findByLabelText(valueLabel)).toHaveValue('');
  expect(screen.getByLabelText(confirmLabel)).not.toBeChecked();
  fireEvent.change(screen.getByLabelText(valueLabel), { target: { value: '125' } });
  fireEvent.click(screen.getByLabelText(confirmLabel));
  fireEvent.click(screen.getByText(saveLabel));
  await waitFor(() => expect(mocks.json).toHaveBeenCalledTimes(1));
  expect(mocks.json.mock.calls[0][1].evidenceId).toBe('new-evidence');
});

it('ignores a late evidence upload after cancellation and never confirms a reading', async () => {
  let finish!: (value: unknown) => void;
  mocks.image.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  render(<MeterScreen />);
  await capture();
  fireEvent.click(screen.getByText('Hủy yêu cầu'));
  await act(async () => finish({ id: 'late-evidence' }));
  expect(await screen.findByText('Đã dừng tải ảnh. Hãy thử lại.')).toBeTruthy();
  expect(screen.queryByLabelText(valueLabel)).toBeNull();
  expect(mocks.image).toHaveBeenCalledTimes(1);
  expect(mocks.json).not.toHaveBeenCalled();
});
