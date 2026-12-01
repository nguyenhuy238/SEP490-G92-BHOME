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

export type MeterLabResult = {
  proposal: Proposal;
  rawProposal: Proposal;
  elapsedMilliseconds: number;
};

export function meterLab(base: string, development: boolean, transport: typeof fetch = fetch) {
  if (!canUseMeterLab(development, base)) throw new Error('Chỉ dùng OCR thử nghiệm với API local.');
  const origin = apiBaseUrl(base);
  const path = '/api/v1/ocr/meter-lab';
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
    ) =>
      mobileResponse<MeterLabResult>(
        origin,
        `${path}/${profile}${meterRoiQuery(roi, decimalPlaces)}`,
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
      ),
  };
}
