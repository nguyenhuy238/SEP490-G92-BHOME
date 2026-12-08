import { apiBaseUrl, mobileResponse, type Proposal } from '../lib/api';
import { meterRoiQuery, type MeterProfile, type MeterRoi } from '../lib/meterRoi';

export function canUseMeterLab(development: boolean, base: string): boolean {
  if (!development) return false;
  try {
    const host = new URL(apiBaseUrl(base)).hostname;
    if (host === 'localhost' || host === '[::1]') return true;
    const parts = host.split('.').map(Number);
    return (
      /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) &&
      parts.every((part) => part >= 0 && part <= 255) &&
      (parts[0] === 127 ||
        parts[0] === 10 ||
        (parts[0] === 192 && parts[1] === 168) ||
        (parts[0] === 172 && parts[1]! >= 16 && parts[1]! <= 31))
    );
  } catch {
    return false;
  }
}

export type MeterLabDiagnostic = {
  lines: { text: string; confidence: number }[];
  warnings: string[];
  stage: string;
};

export type MeterLabResult = {
  proposal: Proposal;
  rawProposal: Proposal;
  elapsedMilliseconds: number;
  diagnostic?: MeterLabDiagnostic | null;
};

export const trainingMaxBytes = 5 * 1024 * 1024;

export type MeterTrainingSample = {
  bytes: Uint8Array<ArrayBuffer>;
  profile: MeterProfile;
  decimalPlaces: string;
  roi: MeterRoi;
  rawReading?: string;
  safeReading?: string;
  engineVersion?: string;
};

export type MeterTrainingRun = {
  id: string;
  state: string;
  message: string;
  report?: unknown;
};

export type MeterLearningState = 'collecting' | 'queued' | 'running' | 'up_to_date' | 'unavailable';

export type MeterProfileLearning = {
  sampleCount: number;
  newSamples: number;
  learningState: MeterLearningState;
  message: string;
};

export type MeterTrainingStatus = {
  enabled: true;
  counts: Partial<Record<MeterProfile, number>>;
  total: number;
  run?: MeterTrainingRun | null;
  runs?: MeterTrainingRun[];
  perProfile?: Partial<Record<MeterProfile, MeterProfileLearning>>;
};

export type MeterSampleSaved = {
  id: string;
  duplicate: boolean;
  learning?: { state: MeterLearningState; message: string };
};

export type MeterCandidateResult = {
  runId: string;
  rawReading: string;
  reading: string | null;
  elapsedMilliseconds: number;
};

export function matchingCandidates(status: MeterTrainingStatus, profile: MeterProfile) {
  const candidates = (status.runs ?? (status.run ? [status.run] : [])).filter((run) => {
    const report = run.report;
    return (
      run.state === 'completed' &&
      /^[0-9a-f]{32}$/i.test(run.id) &&
      report != null &&
      typeof report === 'object' &&
      'profile' in report &&
      report.profile === profile &&
      'runId' in report &&
      report.runId === run.id &&
      'parityPassed' in report &&
      report.parityPassed === true &&
      'modelSha256' in report &&
      typeof report.modelSha256 === 'string' &&
      /^[0-9a-f]{64}$/i.test(report.modelSha256)
    );
  });
  // Prefer a completed PP-OCR candidate for electricity, preserving access
  // to historical CNN-CTC comparisons until a new candidate is available.
  if (profile === 'mechanical-electricity') {
    const pretrained = (run: MeterTrainingRun) =>
      (run.report as { architecture?: string } | undefined)?.architecture === 'ppocr-meter-rec-v1';
    return [...candidates.filter(pretrained), ...candidates.filter((run) => !pretrained(run))];
  }
  return candidates;
}

export function validTrainingReading(reading: string, precision: string) {
  return (
    /^[0-4]$/.test(precision) &&
    (precision === '0'
      ? /^\d{1,12}$/.test(reading)
      : new RegExp(`^\\d{1,12}\\.\\d{${precision}}$`).test(reading))
  );
}

export function labRecognitionPrecision(profile: MeterProfile): string {
  return profile === 'mechanical-electricity' ? '1' : 'auto';
}

// Mechanical electricity has exactly six visible wheels. Never pad, truncate,
// round or infer missing digits; the last wheel is the decimal.
export function normalizeLabReading(profile: MeterProfile, reading: string): string | undefined {
  if (profile === 'mechanical-electricity') {
    if (/^\d{6}$/.test(reading)) return reading.slice(0, 5) + '.' + reading.slice(5);
    return /^\d{5}\.\d$/.test(reading) ? reading : undefined;
  }
  return trainingPrecision(reading, 'auto') !== undefined ? reading : undefined;
}

export function labTrainingPrecision(profile: MeterProfile, reading: string): string | undefined {
  const normalized = normalizeLabReading(profile, reading);
  return normalized === undefined ? undefined : trainingPrecision(normalized, 'auto');
}

// Preserve the human-confirmed display exactly, including leading/trailing zeros.
export function trainingPrecision(reading: string, selected: string): string | undefined {
  const precision = selected === 'auto' ? String(reading.split('.')[1]?.length ?? 0) : selected;
  return validTrainingReading(reading, precision) ? precision : undefined;
}

export function validLabRoi(roi?: MeterRoi): roi is MeterRoi {
  return (
    !!roi &&
    [roi.x, roi.y, roi.width, roi.height].every(Number.isFinite) &&
    roi.x >= 0 &&
    roi.y >= 0 &&
    roi.width >= 0.05 &&
    roi.height >= 0.05 &&
    roi.x + roi.width <= 1 &&
    roi.y + roi.height <= 1
  );
}

function numericHeader(value?: string) {
  return value && /^\d{1,12}(?:\.\d{1,4})?$/.test(value) ? value : undefined;
}

export function meterLab(base: string, development: boolean, transport: typeof fetch = fetch) {
  if (!canUseMeterLab(development, base)) throw new Error('Chỉ dùng OCR thử nghiệm với API local.');
  const origin = apiBaseUrl(base);
  const path = '/api/v1/ocr/meter-lab';
  const training = `${path}/training`;
  return {
    available: (signal: AbortSignal) =>
      mobileResponse<{ available: boolean }>(
        origin,
        path,
        { signal, redirect: 'error' },
        transport,
        (response) => response.json(),
      ),
    recognize: (
      profile: MeterProfile,
      bytes: Uint8Array<ArrayBuffer>,
      signal: AbortSignal,
      decimalPlaces?: string,
      roi?: MeterRoi,
    ) => {
      if (!validLabRoi(roi)) throw new Error('Hãy khoanh vùng chỉ số trước khi thử OCR.');
      return mobileResponse<MeterLabResult>(
        origin,
        `${path}/${profile}${meterRoiQuery(roi, profile === 'mechanical-electricity' ? '1' : decimalPlaces)}`,
        {
          signal,
          method: 'POST',
          headers: { 'Content-Type': 'image/jpeg' },
          body: bytes,
          redirect: 'error',
        },
        transport,
        (response) => response.json(),
        45000,
      );
    },
    trainingStatus: (signal: AbortSignal) =>
      mobileResponse<MeterTrainingStatus>(
        origin,
        `${training}/status`,
        { signal, redirect: 'error' },
        transport,
        (response) => response.json(),
      ),
    saveTrainingSample: (sample: MeterTrainingSample, reading: string, signal: AbortSignal) => {
      const raw = numericHeader(sample.rawReading);
      const safe = numericHeader(sample.safeReading);
      if (
        !validLabRoi(sample.roi) ||
        !validTrainingReading(reading, sample.decimalPlaces) ||
        (sample.profile === 'mechanical-electricity' &&
          (sample.decimalPlaces !== '1' || !/^\d{5}\.\d$/.test(reading)))
      )
        throw new Error('Mẫu huấn luyện không hợp lệ.');
      return mobileResponse<MeterSampleSaved>(
        origin,
        `${training}/samples/${sample.profile}${meterRoiQuery(sample.roi, sample.decimalPlaces)}`,
        {
          method: 'POST',
          signal,
          redirect: 'error',
          body: sample.bytes,
          headers: {
            'Content-Type': 'image/jpeg',
            'X-Ocr-Reading': reading,
            ...(raw ? { 'X-Ocr-Raw-Reading': raw } : {}),
            ...(safe ? { 'X-Ocr-Safe-Reading': safe } : {}),
            ...(sample.engineVersion && /^[A-Za-z0-9_.-]{1,160}$/.test(sample.engineVersion)
              ? { 'X-Ocr-Engine-Version': sample.engineVersion }
              : {}),
          },
        },
        transport,
        (response) => response.json(),
        45000,
      );
    },
    compareCandidate: (runId: string, sample: MeterTrainingSample, signal: AbortSignal) => {
      if (!/^[0-9a-f]{32}$/i.test(runId)) throw new Error('Invalid candidate run ID.');
      if (!validLabRoi(sample.roi) || !/^(auto|[0-4])$/.test(sample.decimalPlaces))
        throw new Error('Vùng chỉ số hoặc số chữ số thập phân không hợp lệ.');
      return mobileResponse<MeterCandidateResult>(
        origin,
        `${training}/runs/${runId}/predict/${sample.profile}${meterRoiQuery(sample.roi, sample.profile === 'mechanical-electricity' ? '1' : sample.decimalPlaces)}`,
        {
          method: 'POST',
          signal,
          redirect: 'error',
          headers: { 'Content-Type': 'image/jpeg' },
          body: sample.bytes,
        },
        transport,
        (response) => response.json(),
        45000,
      );
    },
  };
}
