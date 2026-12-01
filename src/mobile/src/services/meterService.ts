import { meterClient } from '../../../../packages/client-core/src/meter';
import type { ConfirmedReading } from '../../../../packages/client-core/src/meter';
import type { MobileApi, Proposal } from '../lib/api';
import { meterRoiQuery, type MeterRoi } from '../lib/meterRoi';

export function meterService(api: MobileApi) {
  return {
    ...meterClient((path, init) => api.request(path, init)),
    ocrAvailable: async (signal: AbortSignal) => {
      const result = await api.request<{ available?: boolean } | null>(
        '/api/v1/ocr/meter-availability',
        { signal },
      );
      return result?.available === true;
    },
    suggest: (
      taskId: string,
      bytes: Uint8Array<ArrayBuffer>,
      signal: AbortSignal,
      roi?: MeterRoi,
    ) =>
      api.image<Proposal>(
        `/api/v1/ocr/meter-tasks/${encodeURIComponent(taskId)}${meterRoiQuery(roi)}`,
        bytes,
        signal,
      ),
    evidence: (readingId: string, signal?: AbortSignal) =>
      api.request<Uint8Array>(
        `/api/v1/capture/readings/${encodeURIComponent(readingId)}/evidence`,
        { signal },
        'bytes',
      ),
    confirm: (taskId: string, value: string, evidenceId: string, signal?: AbortSignal) =>
      api.json<ConfirmedReading>(
        `/api/v1/capture/meter-tasks/${encodeURIComponent(taskId)}/confirm`,
        { humanConfirmed: true, confirmedValue: value, evidenceId },
        signal,
      ),
    correct: (
      taskId: string,
      value: string,
      evidenceId: string,
      expectedVersion: number,
      signal?: AbortSignal,
    ) =>
      api.json<ConfirmedReading>(
        `/api/v1/capture/meter-tasks/${encodeURIComponent(taskId)}/confirm`,
        {
          humanConfirmed: true,
          confirmedValue: value,
          evidenceId,
          expectedVersion,
        },
        signal,
      ),
  };
}
