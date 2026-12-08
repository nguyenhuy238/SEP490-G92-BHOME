// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MeterRoi } from '../../../src/mobile/src/lib/meterRoi';

const state = vi.hoisted(() => ({
  baseUrl: 'https://localhost:7240',
  session: null as object | null,
  fetch: vi.fn(),
  appState: undefined as ((state: string) => void) | undefined,
}));
type Children = { children: React.ReactNode };
vi.mock('expo-router', () => ({ Redirect: () => <span>Về đăng nhập</span> }));
vi.mock('react-native', () => ({
  AppState: {
    addEventListener: (_event: string, callback: (value: string) => void) => {
      state.appState = callback;
      return {
        remove: () => {
          state.appState = undefined;
        },
      };
    },
  },
  View: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock('react-native-paper', () => ({
  ActivityIndicator: () => <span>Đang kiểm tra</span>,
  Text: ({ children }: Children) => <span>{children}</span>,
  TextInput: ({
    label,
    value,
    onChangeText,
    disabled,
  }: {
    label: string;
    value: string;
    onChangeText: (value: string) => void;
    disabled?: boolean;
  }) => (
    <input
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(event) => onChangeText(event.target.value)}
    />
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
      <input
        aria-label={label}
        type="checkbox"
        checked={status === 'checked'}
        onChange={onPress}
        disabled={disabled}
      />
    ),
  },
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
    onMeterRoiChange,
    meterGuideOnly,
    disabled,
  }: {
    onCapture: (bytes: Uint8Array<ArrayBuffer>, roi: MeterRoi) => Promise<boolean>;
    onPhotoCleared: () => void;
    onMeterRoiChange: () => void;
    meterGuideOnly: boolean;
    disabled: boolean;
  }) => (
    <>
      {meterGuideOnly && <span>Khung xanh cố định</span>}
      <button
        disabled={disabled}
        onClick={() => {
          const bytes = new Uint8Array([255, 216, 255, 217]);
          void onCapture(bytes, {
            x: 0.1,
            y: 0.2,
            width: 0.5,
            height: 0.5,
          }).finally(() => bytes.fill(0));
        }}
      >
        Dùng ảnh thử
      </button>
      <button disabled={disabled} onClick={onPhotoCleared}>
        Chụp lại
      </button>
      <button disabled={disabled} onClick={onMeterRoiChange}>
        Đổi vùng số
      </button>
      <button
        disabled={disabled}
        onClick={() =>
          void onCapture(new Uint8Array([255, 216, 255, 217]), undefined as unknown as MeterRoi)
        }
      >
        Ảnh không ROI
      </button>
    </>
  ),
}));
import MeterOcrTest from '../../../src/mobile/src/app/meter-ocr-test';

beforeEach(() => {
  vi.stubGlobal('__DEV__', true);
  vi.stubGlobal('fetch', state.fetch);
  vi.stubEnv('EXPO_PUBLIC_DEV_LOCAL_HTTP', 'false');
  vi.stubEnv('EXPO_PUBLIC_API_BASE_URL', 'https://localhost:7240');
  vi.stubEnv('EXPO_PUBLIC_DEV_API_BASE_URL', '');
  state.baseUrl = 'https://localhost:7240';
  state.session = null;
  state.fetch.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each(['https://localhost:7240', 'http://192.168.1.53:5240'])(
  'reads only after availability, displays raw and safe output, clears both on retake (%s)',
  async (origin) => {
    state.baseUrl = origin;
    if (origin.startsWith('http:')) {
      vi.stubEnv('EXPO_PUBLIC_DEV_LOCAL_HTTP', 'true');
      vi.stubEnv('EXPO_PUBLIC_DEV_API_BASE_URL', origin);
    }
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
    expect(screen.queryByText('Số chữ số thập phân')).toBeNull();
    fireEvent.click(screen.getByText('Dùng ảnh thử'));
    expect(await screen.findByText('1234')).toBeTruthy();
    expect(screen.getByText('123')).toBeTruthy();
    expect(screen.getByText('test_warning')).toBeTruthy();
    expect(screen.getByText('Thời gian máy chủ: 42 ms')).toBeTruthy();
    expect(state.fetch.mock.calls[0][0]).toBe(`${origin}/api/v1/ocr/meter-lab`);
    expect(state.fetch.mock.calls[1][0]).toBe(
      `${origin}/api/v1/ocr/meter-lab/digital-electricity?roiX=0.1&roiY=0.2&roiWidth=0.5&roiHeight=0.5`,
    );
    fireEvent.click(screen.getByText('Chụp lại'));
    expect(screen.queryByText('1234')).toBeNull();
    expect(screen.queryByText('123')).toBeNull();
  },
);

it.each([
  { origin: 'http://192.168.1.53:5240', enabled: 'false', debug: true },
  { origin: 'http://192.168.1.54:5240', enabled: 'true', debug: true },
  { origin: 'http://192.168.1.53:5240', enabled: 'true', debug: false },
  { origin: 'http://103.146.23.157:5240', enabled: 'true', debug: true },
])(
  'rejects unauthorized HTTP lab origin or mode ($origin, $enabled, $debug)',
  ({ origin, enabled, debug }) => {
    state.baseUrl = origin;
    vi.stubGlobal('__DEV__', debug);
    vi.stubEnv('EXPO_PUBLIC_DEV_LOCAL_HTTP', enabled);
    vi.stubEnv('EXPO_PUBLIC_DEV_API_BASE_URL', 'http://192.168.1.53:5240');
    render(<MeterOcrTest />);
    expect(screen.getByText('Về đăng nhập')).toBeTruthy();
    expect(state.fetch).not.toHaveBeenCalled();
  },
);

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

const trainingStatus = {
  enabled: true,
  total: 12,
  counts: { 'mechanical-water': 12 },
  perProfile: {
    'mechanical-water': {
      sampleCount: 12,
      groupCount: 6,
      newSamples: 12,
      learningState: 'collecting',
      message: 'Đang thu thập',
    },
  },
};
const trainingProposal = {
  proposedFields: { reading: '0008.12' },
  warnings: [],
  confidence: { reading: 0.9 },
  isFallback: false,
  engineVersion: 'lab-test-v1',
};
const ocrResult = {
  proposal: trainingProposal,
  rawProposal: { ...trainingProposal, proposedFields: { reading: '000812' } },
  elapsedMilliseconds: 42,
};
const saveLabel = 'Xác nhận và lưu mẫu';
const readingLabel = 'Chỉ số đúng (giữ số 0 đầu)';
const groupLabel = 'Mã nhóm công tơ ẩn danh';
function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), { status });
}
async function connectTraining(status: object = trainingStatus, electricity = false) {
  state.fetch.mockResolvedValueOnce(json({ available: true })).mockResolvedValueOnce(json(status));
  render(<MeterOcrTest />);
  await screen.findByText('Dùng ảnh thử');
  if (!electricity) fireEvent.click(screen.getByText('Nước cơ'));
  fireEvent.click(screen.getByText('Bật chế độ huấn luyện'));
  await screen.findByText('Tổng số mẫu: 12');
  expect(screen.queryByLabelText('Khóa kết nối OCR local')).toBeNull();
  expect(screen.queryByLabelText(/epoch/i)).toBeNull();
  expect(screen.queryByText('Huấn luyện từ đầu')).toBeNull();
  expect(screen.queryByText('Fine-tune model đã huấn luyện')).toBeNull();
  expect(screen.queryByText('Chọn mô hình thử nghiệm')).toBeNull();
  expect(screen.queryByText('Số chữ số thập phân')).toBeNull();
  expect(screen.queryByText('Tùy chọn số chữ số thập phân')).toBeNull();
  expect(screen.queryByLabelText(groupLabel)).toBeNull();
  expect(screen.getByText(/ít nhất 12 ảnh không trùng/)).toBeTruthy();
  expect(screen.queryByText(/6 công tơ/)).toBeNull();
  expect(state.fetch.mock.calls[1][1].headers ?? {}).not.toHaveProperty('X-Ocr-Lab-Key');
}
async function captureTrainingSample(
  corrected = '0009.120',
  compare?: () => Response | Promise<Response>,
) {
  state.fetch.mockResolvedValueOnce(json(ocrResult));
  if (compare) state.fetch.mockImplementationOnce(compare);
  fireEvent.click(screen.getByText('Dùng ảnh thử'));
  await screen.findByText('Kiểm tra chỉ số');
  expect((screen.getByLabelText(readingLabel) as HTMLInputElement).value).toBe('000812');
  fireEvent.change(screen.getByLabelText(readingLabel), { target: { value: corrected } });
}

it('saves corrected auto precision, exact image and label without a group using one confirmation action, then discards the bytes', async () => {
  await connectTraining();
  await captureTrainingSample();
  let sent: number[] = [];
  state.fetch
    .mockImplementationOnce(async (_url, init) => {
      sent = Array.from(init.body);
      expect(init.redirect).toBe('error');
      expect(init.headers).toMatchObject({
        'X-Ocr-Reading': '0009.120',
        'X-Ocr-Raw-Reading': '000812',
        'X-Ocr-Safe-Reading': '0008.12',
        'X-Ocr-Engine-Version': 'lab-test-v1',
      });
      expect(init.headers).not.toHaveProperty('X-Ocr-Lab-Key');
      expect(new Headers(init.headers).has('X-Ocr-Group')).toBe(false);
      return json({
        id: 'sample-1',
        duplicate: false,
        learning: { state: 'queued', message: 'Đã xếp hàng' },
      });
    })
    .mockResolvedValueOnce(
      json({
        ...trainingStatus,
        total: 13,
        counts: { 'mechanical-water': 13 },
        perProfile: {
          'mechanical-water': {
            sampleCount: 13,
            groupCount: 6,
            newSamples: 13,
            learningState: 'queued',
            message: 'Đã xếp hàng',
          },
        },
      }),
    );
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect((screen.getByText(saveLabel) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(screen.getByText(saveLabel));
  await screen.findByText('Đã lưu mẫu huấn luyện.');
  await screen.findByText('Tổng số mẫu: 13');
  expect(screen.getByText('Đang chờ AI học')).toBeTruthy();
  expect(screen.getByText('Loại đã chọn: 13 ảnh đã lưu, 13 ảnh mới')).toBeTruthy();
  expect(sent).toEqual([255, 216, 255, 217]);
  expect(state.fetch.mock.calls[2][0]).toBe(
    'https://localhost:7240/api/v1/ocr/meter-lab/mechanical-water?roiX=0.1&roiY=0.2&roiWidth=0.5&roiHeight=0.5',
  );
  expect(state.fetch.mock.calls[3][0]).toBe(
    'https://localhost:7240/api/v1/ocr/meter-lab/training/samples/mechanical-water?decimalPlaces=3&roiX=0.1&roiY=0.2&roiWidth=0.5&roiHeight=0.5',
  );
  expect(Array.from(state.fetch.mock.calls[3][1].body)).toEqual([0, 0, 0, 0]);
  expect(screen.queryByText(saveLabel)).toBeNull();
  expect(screen.queryByLabelText(groupLabel)).toBeNull();
  expect(state.fetch.mock.calls.some(([url]) => url.endsWith('/training/runs'))).toBe(false);
  fireEvent.click(screen.getByText('Chụp lại'));
  expect(screen.queryByLabelText(groupLabel)).toBeNull();
});

it('requires only a valid inferred precision, without rounding or padding', async () => {
  await connectTraining();
  state.fetch.mockResolvedValueOnce(json(ocrResult));
  fireEvent.click(screen.getByText('Dùng ảnh thử'));
  await screen.findByText(saveLabel);
  expect((screen.getByText(saveLabel) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.change(screen.getByLabelText(readingLabel), { target: { value: '0009.12000' } });
  expect((screen.getByText(saveLabel) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(readingLabel), { target: { value: '0009.12' } });
  expect((screen.getByText(saveLabel) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.change(screen.getByLabelText(readingLabel), { target: { value: '' } });
  expect((screen.getByText(saveLabel) as HTMLButtonElement).disabled).toBe(true);
  expect(state.fetch).toHaveBeenCalledTimes(3);
});

it('reports saved sample even when automatic learning is unavailable and status refresh fails', async () => {
  await connectTraining();
  await captureTrainingSample('0009');
  state.fetch
    .mockResolvedValueOnce(
      json({
        id: 'sample-1',
        duplicate: false,
        learning: { state: 'unavailable', message: 'Chưa có môi trường học' },
      }),
    )
    .mockResolvedValueOnce(json({}, 500));
  fireEvent.click(screen.getByText(saveLabel));
  await screen.findByText('Đã lưu mẫu huấn luyện.');
  await screen.findByText('Chưa tải được thống kê. Hãy thử lại.');
  expect(screen.getByText('Chưa thể huấn luyện')).toBeTruthy();
  expect(screen.queryByText(saveLabel)).toBeNull();
  expect(state.fetch.mock.calls[3][0]).toContain('decimalPlaces=0&');
  expect(Array.from(state.fetch.mock.calls[3][1].body)).toEqual([0, 0, 0, 0]);
});

it('retries a failed save using the same bytes and corrected label, then acknowledges duplicate', async () => {
  await connectTraining();
  await captureTrainingSample('0009.12');
  state.fetch.mockResolvedValueOnce(json({}, 500));
  fireEvent.click(screen.getByText(saveLabel));
  await screen.findByText('Chưa xác nhận được việc lưu mẫu. Hãy thử lại.');
  expect((screen.getByText(saveLabel) as HTMLButtonElement).disabled).toBe(false);
  const attempted = state.fetch.mock.calls[3][1].body;
  expect(Array.from(attempted)).toEqual([255, 216, 255, 217]);
  state.fetch
    .mockResolvedValueOnce(
      json({
        id: 'sample-1',
        duplicate: true,
        learning: { state: 'up_to_date', message: 'Đã học' },
      }),
    )
    .mockResolvedValueOnce(json(trainingStatus));
  fireEvent.click(screen.getByText(saveLabel));
  await screen.findByText('Mẫu ảnh này đã có trong bộ dữ liệu.');
  expect(state.fetch.mock.calls[4][1].body).toBe(attempted);
  expect(state.fetch.mock.calls[4][1].headers).toEqual(state.fetch.mock.calls[3][1].headers);
  expect(Array.from(attempted)).toEqual([0, 0, 0, 0]);
});

it('reports a conflicting label for an existing image without asking for another group', async () => {
  await connectTraining();
  await captureTrainingSample();
  state.fetch.mockResolvedValueOnce(json({ code: 'training_sample_conflict' }, 409));
  fireEvent.click(screen.getByText(saveLabel));
  await screen.findByText('Ảnh đã được lưu với nhãn hoặc vùng chỉ số khác. Hãy chụp ảnh mới.');
  expect(new Headers(state.fetch.mock.calls[3][1].headers).has('X-Ocr-Group')).toBe(false);
  expect(screen.queryByLabelText(groupLabel)).toBeNull();
  fireEvent.click(screen.getByText('Chụp lại'));
  expect(screen.queryByText(saveLabel)).toBeNull();
  expect(state.fetch).toHaveBeenCalledTimes(4);
});

it('clears bytes on background and resumes status automatically without group input', async () => {
  await connectTraining();
  await captureTrainingSample();
  state.fetch.mockResolvedValueOnce(json({}, 500));
  fireEvent.click(screen.getByText(saveLabel));
  await screen.findByText('Chưa xác nhận được việc lưu mẫu. Hãy thử lại.');
  const attempted = state.fetch.mock.calls[3][1].body;
  act(() => state.appState?.('background'));
  expect(Array.from(attempted)).toEqual([0, 0, 0, 0]);
  expect(screen.queryByText(saveLabel)).toBeNull();
  state.fetch.mockResolvedValueOnce(json(trainingStatus));
  act(() => state.appState?.('active'));
  await screen.findByText('Tổng số mẫu: 12');
  expect(screen.queryByLabelText(groupLabel)).toBeNull();
});

it('sends no OCR or save without ROI and clears retained bytes on profile switch', async () => {
  await connectTraining();
  fireEvent.click(screen.getByText('Ảnh không ROI'));
  await screen.findByText('Chưa xác định được khung chỉ số. Hãy chụp lại.');
  expect(screen.queryByText(saveLabel)).toBeNull();
  expect(state.fetch).toHaveBeenCalledTimes(2);
  await captureTrainingSample();
  fireEvent.click(screen.getByText('Điện cơ'));
  expect(screen.queryByText(saveLabel)).toBeNull();
  expect(screen.queryByLabelText(groupLabel)).toBeNull();
  expect(state.fetch).toHaveBeenCalledTimes(3);
});

const candidateId = 'a'.repeat(32);
function run(id: string, profile = 'mechanical-water', state = 'completed', parityPassed = true) {
  return {
    id,
    state,
    message: 'Done',
    report: {
      profile,
      runId: id,
      modelSha256: 'd'.repeat(64),
      parityPassed,
      testCount: 4,
      candidateExact: 3,
      baselineExact: 1,
      baselineObservedCount: 2,
      selectedEpoch: 5,
      rows: [{ expected: 'hidden-row' }],
    },
  };
}
const candidateStatus = {
  ...trainingStatus,
  runs: [
    run('b'.repeat(32), 'digital-water'),
    run('c'.repeat(32), 'mechanical-water', 'failed'),
    run('e'.repeat(32), 'mechanical-water', 'completed', false),
    run(candidateId),
    run('f'.repeat(32)),
  ],
};

it('shows latest compatible candidate report and automatically compares without a human-label precision hint', async () => {
  await connectTraining(candidateStatus);
  expect(screen.getByText('Mô hình mới đọc đúng: 3/4')).toBeTruthy();
  expect(screen.getByText('OCR gốc đọc đúng (kết quả đã lưu): 1/4')).toBeTruthy();
  expect(screen.queryByText(/hidden-row/)).toBeNull();
  await captureTrainingSample(undefined, () =>
    json({
      runId: candidateId,
      rawReading: '0009120',
      reading: '0009.120',
      elapsedMilliseconds: 25,
    }),
  );
  await screen.findByText('Chỉ số đề xuất: 0009.120');
  expect(screen.getByText('Chỉ số trích xuất')).toBeTruthy();
  expect(screen.getByText('000812')).toBeTruthy();
  expect(state.fetch).toHaveBeenCalledTimes(4);
  expect(state.fetch.mock.calls[3][0]).toBe(
    'https://localhost:7240/api/v1/ocr/meter-lab/training/runs/' +
      candidateId +
      '/predict/mechanical-water?roiX=0.1&roiY=0.2&roiWidth=0.5&roiHeight=0.5',
  );
  expect(state.fetch.mock.calls[3][1].headers).not.toHaveProperty('X-Ocr-Lab-Key');
  expect(Array.from(state.fetch.mock.calls[3][1].body)).toEqual([255, 216, 255, 217]);
  fireEvent.click(screen.getByText('Đổi vùng số'));
  expect(screen.queryByText('Kết quả mô hình thử nghiệm')).toBeNull();
  expect(screen.queryByText(saveLabel)).toBeNull();
  expect(Array.from(state.fetch.mock.calls[3][1].body)).toEqual([0, 0, 0, 0]);
});

it('candidate prediction failure leaves the sample saveable', async () => {
  await connectTraining(candidateStatus);
  await captureTrainingSample(undefined, () => json({}, 404));
  await screen.findByText('Chưa thử được mô hình mới. Bạn vẫn có thể lưu mẫu.');
  expect((screen.getByText(saveLabel) as HTMLButtonElement).disabled).toBe(false);
  state.fetch
    .mockResolvedValueOnce(json({ id: 'sample-1', duplicate: false }))
    .mockResolvedValueOnce(json(trainingStatus));
  fireEvent.click(screen.getByText(saveLabel));
  await screen.findByText('Đã lưu mẫu huấn luyện.');
  expect(Array.from(state.fetch.mock.calls[4][1].body)).toEqual([0, 0, 0, 0]);
});

it('saves immediately while candidate comparison is pending and ignores its late result', async () => {
  await connectTraining(candidateStatus);
  let finishComparison: (response: Response) => void = () => undefined;
  await captureTrainingSample(
    undefined,
    () =>
      new Promise<Response>((resolve) => {
        finishComparison = resolve;
      }),
  );
  await waitFor(() => expect(state.fetch).toHaveBeenCalledTimes(4));
  state.fetch
    .mockResolvedValueOnce(json({ id: 'sample-1', duplicate: false }))
    .mockResolvedValueOnce(json(trainingStatus));
  fireEvent.click(screen.getByText(saveLabel));
  await screen.findByText('Đã lưu mẫu huấn luyện.');
  await act(async () =>
    finishComparison(
      json({
        runId: candidateId,
        rawReading: '0009120',
        reading: '0009.120',
        elapsedMilliseconds: 25,
      }),
    ),
  );
  expect(screen.queryByText('Kết quả mô hình thử nghiệm')).toBeNull();
  expect(Array.from(state.fetch.mock.calls[4][1].body)).toEqual([0, 0, 0, 0]);
});

it('defaults to mechanical electricity and uses five integer digits plus one decimal for OCR, candidate and save', async () => {
  const legacy = run('f'.repeat(32), 'mechanical-electricity');
  const pretrained = run(candidateId, 'mechanical-electricity');
  await connectTraining(
    {
      ...trainingStatus,
      runs: [
        { ...legacy, report: { ...legacy.report, architecture: 'lab-meter-ctc-v1' } },
        { ...pretrained, report: { ...pretrained.report, architecture: 'ppocr-meter-rec-v1' } },
      ],
    },
    true,
  );
  expect(
    screen.getByText('Model: PP-OCR Recognition fine-tune từ trọng số đã huấn luyện.'),
  ).toBeTruthy();
  expect(screen.queryByText('Model: CNN-CTC thử nghiệm trước đây.')).toBeNull();
  expect(
    screen.getByText('Căn đủ 6 bánh số trong khung xanh: 5 số nguyên và 1 số thập phân cuối.'),
  ).toBeTruthy();
  expect(screen.getByText('Khung xanh cố định')).toBeTruthy();
  expect(screen.getByText('Nước cơ')).toBeTruthy();
  expect(screen.getByText('Nước điện tử')).toBeTruthy();
  expect(screen.getByText('Điện – điện tử')).toBeTruthy();
  const parsed = { ...trainingProposal, proposedFields: { reading: '00012.3' } };
  state.fetch
    .mockResolvedValueOnce(json({ proposal: parsed, rawProposal: parsed, elapsedMilliseconds: 4 }))
    .mockResolvedValueOnce(
      json({
        runId: candidateId,
        rawReading: '000123',
        reading: '00012.3',
        elapsedMilliseconds: 2,
      }),
    );
  fireEvent.click(screen.getByText('Dùng ảnh thử'));
  await screen.findByText('Chỉ số đề xuất: 00012.3');
  expect(screen.getByText('Chỉ số điện nguyên: 00012 kWh')).toBeTruthy();
  const input = screen.getByLabelText(readingLabel) as HTMLInputElement;
  expect(input.value).toBe('00012.3');
  for (const invalid of ['12345', '1234567', '1234.5', '12345.67', '12a456']) {
    fireEvent.change(input, { target: { value: invalid } });
    expect((screen.getByText(saveLabel) as HTMLButtonElement).disabled).toBe(true);
  }
  fireEvent.change(input, { target: { value: '000456' } });
  expect(input.value).toBe('00045.6');
  expect(screen.getByText('Chỉ số điện nguyên sau xác nhận: 00045 kWh')).toBeTruthy();
  expect((screen.getByText(saveLabel) as HTMLButtonElement).disabled).toBe(false);
  state.fetch
    .mockResolvedValueOnce(json({ id: 'sample-1', duplicate: false }))
    .mockResolvedValueOnce(json(trainingStatus));
  fireEvent.click(screen.getByText(saveLabel));
  await screen.findByText('Đã lưu mẫu huấn luyện.');
  expect(state.fetch.mock.calls[2][0]).toContain(
    '/mechanical-electricity?decimalPlaces=1&roiX=0.1',
  );
  expect(state.fetch.mock.calls[3][0]).toContain(
    '/predict/mechanical-electricity?decimalPlaces=1&roiX=0.1',
  );
  expect(state.fetch.mock.calls[4][0]).toContain(
    '/samples/mechanical-electricity?decimalPlaces=1&roiX=0.1',
  );
  expect(state.fetch.mock.calls[4][1].headers).toMatchObject({ 'X-Ocr-Reading': '00045.6' });
  expect(new Headers(state.fetch.mock.calls[4][1].headers).has('X-Ocr-Group')).toBe(false);
});

it('never pads or truncates a short electrical reading or pre-fills from raw diagnostic text', async () => {
  await connectTraining(trainingStatus, true);
  const invalid = { ...trainingProposal, proposedFields: { reading: '12345' } };
  const empty = { ...trainingProposal, proposedFields: {}, isFallback: true };
  state.fetch.mockResolvedValueOnce(
    json({
      rawProposal: invalid,
      proposal: empty,
      elapsedMilliseconds: 4,
      diagnostic: {
        lines: [{ text: '000123', confidence: 0.99 }],
        warnings: [
          'lab_electricity_six_digits_required',
          'lab_electricity_experimental_digit_model',
        ],
        stage: 'reading_not_extracted',
      },
    }),
  );
  fireEvent.click(screen.getByText('Dùng ảnh thử'));
  await screen.findByText('000123');
  expect(
    screen.getByText('Điện cơ phải đọc đủ 6 chữ số: 5 số nguyên và 1 số thập phân cuối.'),
  ).toBeTruthy();
  expect((screen.getByLabelText(readingLabel) as HTMLInputElement).value).toBe('');
  expect(
    screen.getByText(
      'Có thêm kết quả thử nghiệm từ model nước cơ, chỉ để tham khảo; không tự điền chỉ số.',
    ),
  ).toBeTruthy();
  expect(screen.queryByText(/Chỉ số điện nguyên:/)).toBeNull();
  expect((screen.getByText(saveLabel) as HTMLButtonElement).disabled).toBe(true);
});

it('uses the trained Lab result as the primary reading without a duplicate comparison upload', async () => {
  const trained = run(candidateId, 'mechanical-electricity');
  await connectTraining(
    {
      ...trainingStatus,
      runs: [{ ...trained, report: { ...trained.report, architecture: 'ppocr-meter-rec-v1' } }],
    },
    true,
  );
  const engineVersion = `lab-ppocr-${candidateId}`;
  const raw = { ...trainingProposal, engineVersion, proposedFields: { reading: '00012.3' } };
  const safe = { ...raw, proposedFields: {}, isFallback: true };
  state.fetch.mockResolvedValueOnce(
    json({ rawProposal: raw, proposal: safe, elapsedMilliseconds: 5 }),
  );
  fireEvent.click(screen.getByText('Dùng ảnh thử'));
  await screen.findByText('Kiểm tra chỉ số');
  expect((screen.getByLabelText(readingLabel) as HTMLInputElement).value).toBe('00012.3');
  expect(state.fetch).toHaveBeenCalledTimes(3);
  expect(screen.queryByText('Kết quả mô hình thử nghiệm')).toBeNull();
  state.fetch
    .mockResolvedValueOnce(json({ id: 'sample-1', duplicate: false }))
    .mockResolvedValueOnce(json(trainingStatus));
  fireEvent.click(screen.getByText(saveLabel));
  await screen.findByText('Đã lưu mẫu huấn luyện.');
  expect(state.fetch.mock.calls[3][1].headers).toMatchObject({
    'X-Ocr-Reading': '00012.3',
    'X-Ocr-Engine-Version': engineVersion,
  });
});

it('automatically compares even if baseline OCR is empty, before any human correction', async () => {
  await connectTraining(candidateStatus);
  const empty = { ...trainingProposal, proposedFields: {}, isFallback: true };
  state.fetch
    .mockResolvedValueOnce(
      json({
        proposal: empty,
        rawProposal: empty,
        elapsedMilliseconds: 42,
        diagnostic: {
          lines: [
            { text: '001.2', confidence: 0.92 },
            { text: '220V', confidence: 0.8 },
          ],
          warnings: ['ambiguous_reading', 'lab_wheel_cell_unverified'],
          stage: 'reading_not_extracted',
        },
      }),
    )
    .mockResolvedValueOnce(
      json({ runId: candidateId, rawReading: '001.2', reading: '001.2', elapsedMilliseconds: 25 }),
    );
  fireEvent.click(screen.getByText('Dùng ảnh thử'));
  await screen.findByText('Chỉ số đề xuất: 001.2');
  expect((screen.getByLabelText(readingLabel) as HTMLInputElement).value).toBe('');
  expect(screen.getByText('Model nhận diện')).toBeTruthy();
  expect(screen.getByText('001.2')).toBeTruthy();
  expect(screen.getByText('220V')).toBeTruthy();
  expect(screen.getByText('Điểm nhận diện: 0.92')).toBeTruthy();
  expect(screen.getByText('Không trích xuất được chỉ số')).toBeTruthy();
  expect(
    screen.getByText('Có nhiều khả năng đọc; chưa xác định được chỉ số duy nhất.'),
  ).toBeTruthy();
  expect(screen.getByText('Một hoặc nhiều bánh số chưa đọc được nhất quán.')).toBeTruthy();
  expect((screen.getByText(saveLabel) as HTMLButtonElement).disabled).toBe(true);
  expect(state.fetch.mock.calls[3][0]).toContain('/predict/mechanical-water?roiX=');
  fireEvent.change(screen.getByLabelText(readingLabel), { target: { value: '0001.20' } });
  expect(state.fetch).toHaveBeenCalledTimes(4);
});

it('shows actual model lines separately from extracted and safe readings in training; preserves confirmed parser prefill', async () => {
  await connectTraining();
  const raw = {
    ...trainingProposal,
    proposedFields: { reading: '000812' },
    warnings: ['decimal_separator_unverified'],
  };
  const safe = {
    ...trainingProposal,
    proposedFields: {},
    isFallback: true,
    warnings: ['meter_proposal_requires_manual_entry'],
  };
  state.fetch.mockResolvedValueOnce(
    json({
      proposal: safe,
      rawProposal: raw,
      elapsedMilliseconds: 42,
      diagnostic: {
        lines: [
          { text: '000812 m3', confidence: 0.93 },
          { text: 'AB-77', confidence: 0.51 },
        ],
        warnings: ['decimal_separator_unverified', 'meter_proposal_requires_manual_entry'],
        stage: 'needs_confirmation',
      },
    }),
  );
  fireEvent.click(screen.getByText('Dùng ảnh thử'));
  await screen.findByText('000812 m3');
  expect(screen.getByText('Model nhận diện')).toBeTruthy();
  expect(screen.getByText('AB-77')).toBeTruthy();
  expect(screen.getByText('Chỉ số trích xuất')).toBeTruthy();
  expect(screen.getByText('000812')).toBeTruthy();
  expect(screen.getByText('Không có chỉ số an toàn')).toBeTruthy();
  expect(screen.getByText('Chưa xác định được dấu thập phân.')).toBeTruthy();
  expect(
    screen.getByText('Chỉ số chưa đủ điều kiện làm đề xuất an toàn; cần nhập tay.'),
  ).toBeTruthy();
  expect((screen.getByLabelText(readingLabel) as HTMLInputElement).value).toBe('000812');
  fireEvent.click(screen.getByText('Chụp lại'));
  expect(screen.queryByText('000812 m3')).toBeNull();
  expect(screen.queryByText('AB-77')).toBeNull();
});

it('distinguishes model unavailable from no text and never fabricates recognizer output in nontraining mode', async () => {
  state.fetch.mockResolvedValueOnce(json({ available: true }));
  const empty = { ...trainingProposal, proposedFields: {}, isFallback: true };
  state.fetch.mockResolvedValueOnce(
    json({
      proposal: empty,
      rawProposal: empty,
      elapsedMilliseconds: 1,
      diagnostic: { lines: [], warnings: ['ocr_timeout'], stage: 'unavailable' },
    }),
  );
  render(<MeterOcrTest />);
  await screen.findByText('Dùng ảnh thử');
  fireEvent.click(screen.getByText('Dùng ảnh thử'));
  await screen.findByText('Chưa thực hiện được nhận diện.');
  expect(screen.getByText('Chưa có văn bản nhận diện.')).toBeTruthy();
  expect(screen.getByText('Nhận diện quá thời gian cho phép.')).toBeTruthy();
  expect(screen.queryByLabelText(readingLabel)).toBeNull();
});
