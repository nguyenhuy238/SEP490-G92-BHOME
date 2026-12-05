import type { ContractRequest } from './contracts';

export interface HoldingSettings {
  ownerUserId: string;
  holdingMonths: number;
  depositRentMonths: string;
  terms: string;
  version: number;
  updatedAt: string;
  updatedByUserId: string;
  policySchemaVersion?: number;
  maxHoldingDays?: number | null;
  minimumDepositPercentage?: number | null;
  paymentDeadlineHours?: number | null;
}
export interface HoldingPreparation {
  roomId: string;
  locationId: string;
  roomNumber: string;
  settingsVersion: number;
  holdingMonths: number;
  startDate: string;
  endDate: string | null;
  expiresAt: string | null;
  monthlyRent: string;
  holdingDeposit: string;
  terms: string;
  policySchemaVersion?: number;
  holdingDays?: number | null;
  maxHoldingDays?: number | null;
  minimumDepositPercentage?: number | null;
  paymentDeadlineHours?: number | null;
  dailyBasedDeposit?: string | null;
  minimumDeposit?: string | null;
  requiredHoldingDeposit?: string | null;
  expectedMainDeposit?: string | null;
  remainingMainDepositAfterHolding?: string | null;
  dynamicDraftEnabled?: boolean;
}
export interface HoldingSettingsInput {
  terms: string;
  expectedVersion: number;
  maxHoldingDays?: number;
  minimumDepositPercentage?: number;
  paymentDeadlineHours?: number;
}
export function holdingSettingsClient(request: ContractRequest) {
  return {
    get: (signal?: AbortSignal) =>
      request<HoldingSettings | null>('/api/v1/contracts/holding-settings', { signal }),
    versions: (signal?: AbortSignal) =>
      request<HoldingSettings[]>('/api/v1/contracts/holding-settings/versions', { signal }),
    save: (input: HoldingSettingsInput) =>
      request<void>('/api/v1/contracts/holding-settings', {
        method: 'PUT',
        body: JSON.stringify(input),
      }),
    prepare: (roomId: string, signal?: AbortSignal, holdingDays?: number) =>
      request<HoldingPreparation>(
        `/api/v1/contracts/holdings/preparation?roomId=${encodeURIComponent(roomId)}${holdingDays === undefined ? '' : `&holdingDays=${encodeURIComponent(holdingDays)}`}`,
        { signal },
      ),
  };
}
