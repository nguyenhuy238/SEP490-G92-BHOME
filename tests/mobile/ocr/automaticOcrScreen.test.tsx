// @vitest-environment jsdom
import React from 'react';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MobileApiError } from '../../../src/mobile/src/lib/api';
const mocks = vi.hoisted(() => ({
  image: vi.fn(),
  request: vi.fn(),
  onState: null as ((s: string) => void) | null,
  role: 'Staff',
  captured: new Uint8Array([1, 2, 3]),
  protect: vi.fn(),
}));
type Children = { children?: React.ReactNode };
vi.mock('expo-router', () => ({ Redirect: () => <span>Đăng nhập</span> }));
vi.mock('expo-screen-capture', () => ({
  usePreventScreenCapture: mocks.protect,
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  View: ({ children }: Children) => <div>{children}</div>,
  Image: ({
    accessibilityLabel,
    source,
  }: {
    accessibilityLabel: string;
    source: { uri: string };
  }) => <img alt={accessibilityLabel} src={source.uri} />,
  AppState: {
    addEventListener: (_event: string, callback: (s: string) => void) => {
      mocks.onState = callback;
      return { remove: vi.fn() };
    },
  },
}));
vi.mock('react-native-paper', () => ({
  Text: ({ children }: Children) => <span>{children}</span>,
  ActivityIndicator: () => <span>Đang kiểm tra</span>,
  Button: ({
    children,
    disabled,
    onPress,
  }: Children & { disabled?: boolean; onPress: () => void }) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock('../../../src/mobile/src/components/Controls', () => ({
  styles: {},
  Page: ({ children }: Children) => <main>{children}</main>,
  Field: ({
    label,
    value,
    onChange,
  }: {
    label: string;
    value: string;
    onChange: (v: string) => void;
  }) => (
    <label>
      {label}
      <input value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  ),
  Select: ({
    label,
    items,
    selected,
    onSelect,
  }: {
    label: string;
    items: { id: string; label: string }[];
    selected: string;
    onSelect: (v: string) => void;
  }) => (
    <label>
      {label}
      <select value={selected} onChange={(e) => onSelect(e.target.value)}>
        <option value="" />
        {items.map((i) => (
          <option key={i.id} value={i.id}>
            {i.label}
          </option>
        ))}
      </select>
    </label>
  ),
}));
vi.mock('../../../src/mobile/src/components/CameraCapture', () => ({
  CameraCapture: ({
    label,
    buttonMode,
    disabled,
    onCapture,
  }: {
    label: string;
    buttonMode: string;
    disabled: boolean;
    onCapture: (b: Uint8Array<ArrayBuffer>) => Promise<void>;
  }) => (
    <button
      data-mode={buttonMode}
      disabled={disabled}
      onClick={() => void onCapture(mocks.captured.slice())}
    >
      {label}
    </button>
  ),
}));
vi.mock('../../../src/mobile/src/lib/SessionProvider', () => ({
  useSession: () => ({ api: mocks, session: { roles: [mocks.role] } }),
}));
import OcrTest from '../../../src/mobile/src/app/ocr-test';
const proposal = (fields: Record<string, string>) => ({
  proposedFields: fields,
  missingFields: [],
  confidence: {},
  warnings: [],
  isFallback: false,
  requiresConfirmation: true,
});
beforeEach(() => {
  vi.resetAllMocks();
  mocks.role = 'Staff';
  // Even if an old server advertises meter recognition, only CCCD is offered.
  mocks.request.mockResolvedValue({ available: true, meterRecognitionEnabled: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
async function capture(side = 'identity-front') {
  fireEvent.change(await screen.findByLabelText('Mặt CCCD'), { target: { value: side } });
  const button = screen.getByRole('button', { name: /^(Chụp ảnh OCR|Chụp lại)$/ });
  await waitFor(() => expect(button).not.toBeDisabled());
  fireEvent.click(button);
  await waitFor(() => expect(mocks.image).toHaveBeenCalled());
}
it('offers only explicit CCCD recognition regardless of old server capability', async () => {
  mocks.image.mockResolvedValue({
    proposal: proposal({ fullName: 'NGƯỜI KIỂM THỬ', dateOfBirth: '2000-02-01' }),
  });
  render(<OcrTest />);
  await screen.findByLabelText('Mặt CCCD');
  expect(screen.getByRole('button', { name: 'Chụp ảnh OCR' })).toBeDisabled();
  expect(screen.queryByText('Điện · Điện tử')).toBeNull();
  expect(screen.queryByText('Nước · Cơ khí')).toBeNull();
  expect(mocks.protect).toHaveBeenCalledWith('ocr-test');
  await capture();
  const name = await screen.findByLabelText('Họ và tên');
  expect(name).toHaveValue('NGƯỜI KIỂM THỬ');
  expect(screen.getByLabelText('Ngày sinh')).toHaveValue('01/02/2000');
  expect(mocks.image.mock.calls[0][0]).toBe('/api/v1/ocr/diagnostics/identity-front');
  expect(screen.getByText('Loại ảnh đã chọn: CCCD · Mặt trước')).toBeTruthy();
  fireEvent.change(name, { target: { value: 'ĐÃ SỬA TẠM' } });
  expect(name).toHaveValue('ĐÃ SỬA TẠM');
  expect(screen.getByAltText('Ảnh vừa chụp để đối chiếu')).toHaveAttribute(
    'src',
    'data:image/jpeg;base64,AQID',
  );
  expect([...mocks.image.mock.calls[0][1]]).toEqual([0, 0, 0]);
});
it('offers manual correction for an empty CCCD back result', async () => {
  mocks.image.mockResolvedValue({ proposal: { ...proposal({}), isFallback: true } });
  render(<OcrTest />);
  await capture('identity-back');
  expect(await screen.findByLabelText('Ngày cấp')).toHaveValue('');
  expect(mocks.image.mock.calls[0][0]).toBe('/api/v1/ocr/diagnostics/identity-back');
  expect(screen.queryByLabelText('Chỉ số đồng hồ')).toBeNull();
});
it('ignores a late response after backgrounding and zeroes the owned image', async () => {
  let finish!: (value: unknown) => void;
  mocks.image.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  render(<OcrTest />);
  await capture();
  act(() => mocks.onState?.('background'));
  await act(async () => finish({ proposal: proposal({ fullName: 'TEST' }) }));
  expect(screen.queryByLabelText('Họ và tên')).toBeNull();
  expect(screen.queryByAltText('Ảnh vừa chụp để đối chiếu')).toBeNull();
  expect([...mocks.image.mock.calls[0][1]]).toEqual([0, 0, 0]);
  expect(mocks.image.mock.calls[0][2].aborted).toBe(true);
});
it('clears previous results on recapture after inference failure', async () => {
  mocks.image
    .mockResolvedValueOnce({ proposal: proposal({ fullName: 'TEST' }) })
    .mockRejectedValueOnce(new Error('unavailable'));
  render(<OcrTest />);
  await capture();
  await screen.findByLabelText('Họ và tên');
  fireEvent.click(screen.getByRole('button', { name: 'Chụp lại' }));
  await waitFor(() => expect(mocks.image).toHaveBeenCalledTimes(2));
  expect(screen.queryByLabelText('Họ và tên')).toBeNull();
});
it('expires the CCCD image and result after the bounded review interval', async () => {
  mocks.image.mockResolvedValue({ proposal: proposal({ fullName: 'TEST' }) });
  render(<OcrTest />);
  await capture();
  await screen.findByLabelText('Họ và tên');
  vi.useFakeTimers();
  fireEvent.click(screen.getByRole('button', { name: 'Chụp lại' }));
  await act(async () => {});
  act(() => vi.advanceTimersByTime(60001));
  expect(screen.queryByAltText('Ảnh vừa chụp để đối chiếu')).toBeNull();
  expect(screen.queryByLabelText('Họ và tên')).toBeNull();
  expect([...mocks.image.mock.calls[1][1]]).toEqual([0, 0, 0]);
});
it('clears the temporary image when unmounted and rejects unauthorized roles', async () => {
  mocks.image.mockResolvedValue({ proposal: proposal({ fullName: 'TEST' }) });
  const view = render(<OcrTest />);
  await capture();
  await screen.findByLabelText('Họ và tên');
  view.unmount();
  expect([...mocks.image.mock.calls[0][1]]).toEqual([0, 0, 0]);
  mocks.role = 'Tenant';
  render(<OcrTest />);
  expect(screen.queryByRole('button', { name: 'Chụp ảnh OCR' })).toBeNull();
});
it('clears temporary CCCD evidence after a permission denial', async () => {
  mocks.image.mockRejectedValue(new MobileApiError(403));
  render(<OcrTest />);
  await capture();
  await waitFor(() => expect(screen.queryByAltText('Ảnh vừa chụp để đối chiếu')).toBeNull());
  expect(screen.queryByLabelText('Họ và tên')).toBeNull();
});
