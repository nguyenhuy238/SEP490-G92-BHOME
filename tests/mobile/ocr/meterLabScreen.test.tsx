// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MeterRoi } from '../../../src/mobile/src/lib/meterRoi';

const state = vi.hoisted(() => ({
  baseUrl: 'https://localhost:7240',
  session: null as object | null,
  fetch: vi.fn(),
}));
type Children = { children: React.ReactNode };
vi.mock('expo-router', () => ({ Redirect: () => <span>Về đăng nhập</span> }));
vi.mock('react-native', () => ({
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  View: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock('react-native-paper', () => ({
  ActivityIndicator: () => <span>Đang kiểm tra</span>,
  Text: ({ children }: Children) => <span>{children}</span>,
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
  Page: ({ children }: Children) => <main>{children}</main>,
  styles: {},
}));
vi.mock('../../../src/mobile/src/lib/SessionProvider', () => ({
  useSession: () => ({ baseUrl: state.baseUrl, session: state.session }),
}));
vi.mock('../../../src/mobile/src/components/CameraCapture', () => ({
  CameraCapture: ({
    onCapture,
    onPhotoCleared,
    disabled,
  }: {
    onCapture: (bytes: Uint8Array<ArrayBuffer>, roi: MeterRoi) => Promise<boolean>;
    onPhotoCleared: () => void;
    disabled: boolean;
  }) => (
    <>
      <button
        disabled={disabled}
        onClick={() =>
          void onCapture(new Uint8Array([255, 216, 255, 217]), {
            x: 0.1,
            y: 0.2,
            width: 0.5,
            height: 0.5,
          })
        }
      >
        Dùng ảnh thử
      </button>
      <button disabled={disabled} onClick={onPhotoCleared}>
        Chụp lại
      </button>
    </>
  ),
}));
import MeterOcrTest from '../../../src/mobile/src/app/meter-ocr-test';

beforeEach(() => {
  vi.stubGlobal('__DEV__', true);
  vi.stubGlobal('fetch', state.fetch);
  state.baseUrl = 'https://localhost:7240';
  state.session = null;
  state.fetch.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('reads only after availability, displays raw and safe output, clears both on retake', async () => {
  const proposal = {
    proposedFields: { reading: '123' },
    warnings: [],
    confidence: { reading: 0.9 },
    isFallback: false,
  };
  state.fetch.mockResolvedValueOnce(new Response('{"available":true}')).mockResolvedValueOnce(
    new Response(
      JSON.stringify({
        proposal,
        rawProposal: {
          ...proposal,
          proposedFields: { reading: '1234' },
          warnings: ['test_warning'],
        },
        elapsedMilliseconds: 42,
      }),
    ),
  );
  render(<MeterOcrTest />);
  await screen.findByText('Dùng ảnh thử');
  fireEvent.click(screen.getByText('Điện – điện tử'));
  fireEvent.click(screen.getByText('2'));
  fireEvent.click(screen.getByText('Dùng ảnh thử'));
  expect(await screen.findByText('1234')).toBeTruthy();
  expect(screen.getByText('123')).toBeTruthy();
  expect(screen.getByText('test_warning')).toBeTruthy();
  expect(screen.getByText('Thời gian máy chủ: 42 ms')).toBeTruthy();
  expect(state.fetch.mock.calls[1][0]).toBe(
    'https://localhost:7240/api/v1/ocr/meter-lab/digital-electricity?decimalPlaces=2&roiX=0.1&roiY=0.2&roiWidth=0.5&roiHeight=0.5',
  );
  fireEvent.click(screen.getByText('Chụp lại'));
  expect(screen.queryByText('1234')).toBeNull();
  expect(screen.queryByText('123')).toBeNull();
});

it('does not accept photos when the backend capability is unavailable', async () => {
  state.fetch.mockResolvedValueOnce(new Response('{}', { status: 404 }));
  render(<MeterOcrTest />);
  expect(
    await screen.findByText('Backend Development chưa bật Ocr:EnableAnonymousMeterLab.'),
  ).toBeTruthy();
  expect(screen.queryByText('Dùng ảnh thử')).toBeNull();
  expect(state.fetch).toHaveBeenCalledTimes(1);
});

it('rejects a direct route to staging or an authenticated session without any network request', () => {
  state.baseUrl = 'https://api-staging.103.146.23.157.sslip.io';
  const view = render(<MeterOcrTest />);
  expect(screen.getByText('Về đăng nhập')).toBeTruthy();
  state.baseUrl = 'https://localhost:7240';
  state.session = {};
  view.rerender(<MeterOcrTest />);
  expect(screen.getByText('Về đăng nhập')).toBeTruthy();
  expect(state.fetch).not.toHaveBeenCalled();
});
