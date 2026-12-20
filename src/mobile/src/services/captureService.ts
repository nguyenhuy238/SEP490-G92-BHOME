import type { MobileApi, Named, Resident } from '../lib/api';
import { householdClient } from '../../../../packages/client-core/src/households';
import type { confirmedIdentity, IdentityFields } from '../lib/identity';

export interface ConfirmedIdentityView {
  identity: Record<keyof IdentityFields, string | null>;
  confirmedAt: string | null;
  canCorrect: boolean;
}

export const captureHouseholdService = (api: MobileApi) =>
  householdClient((path, init) => api.request(path, init));

export interface CaptureService {
  locations(signal?: AbortSignal): Promise<Named[]>;
  rooms(locationId: string, signal?: AbortSignal): Promise<Named[]>;
  residents(locationId: string, signal?: AbortSignal): Promise<Resident[]>;
  confirmedIdentity(id: string, signal?: AbortSignal): Promise<ConfirmedIdentityView>;
  confirmIdentity(
    id: string,
    input: ReturnType<typeof confirmedIdentity>,
    signal: AbortSignal,
    expectedConfirmedAt?: string,
  ): Promise<{ id: string; verificationStatus: number }>;
  createResident(
    roomId: string,
    displayLabel: string,
    residentType: 0 | 1,
    email?: string,
  ): Promise<{ id: string }>;
}
export function captureService(api: MobileApi): CaptureService {
  return {
    locations: (signal) => api.request('/api/v1/capture/locations', { signal }),
    rooms: (id, signal) =>
      api.request(`/api/v1/capture/locations/${encodeURIComponent(id)}/rooms`, { signal }),
    residents: (id, signal) =>
      api.request(`/api/v1/capture/locations/${encodeURIComponent(id)}/residents`, { signal }),
    confirmedIdentity: (id, signal) =>
      api.request(`/api/v1/capture/residents/${encodeURIComponent(id)}/confirmed-identity`, {
        signal,
      }),
    confirmIdentity: (id, input, signal, expectedConfirmedAt) => {
      const query = expectedConfirmedAt
        ? `?expectedConfirmedAt=${encodeURIComponent(expectedConfirmedAt)}`
        : '';
      return api.json(
        `/api/v1/capture/residents/${encodeURIComponent(id)}/confirm${query}`,
        input,
        signal,
      );
    },
    createResident: async (roomId, displayLabel, residentType) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      try {
        return await api.json(
          '/api/v1/capture/residents',
          { roomId, displayLabel, residentType },
          controller.signal,
        );
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
