import type { ContractRequest } from './contracts';

export interface HoldingPolicyFields {
  maxHoldingDays: number;
  minDepositPercent: number;
  dailyDepositPercent: number;
  paymentDeadlineHours: number;
}

export interface HoldingSettings {
  ownerUserId: string;
  holdingMonths: number;
  depositRentMonths: string;
  terms: string;
  version: number;
  updatedAt: string;
  updatedByUserId: string;
  maxHoldingDays?: number | null;
  minDepositPercent?: number | null;
  dailyDepositPercent?: number | null;
  paymentDeadlineHours?: number | null;
  isLegacyPolicy?: boolean;
}
export interface HoldingPreparation {
  roomId: string;
  locationId: string;
  roomNumber: string;
  settingsVersion: number;
  holdingMonths: number;
  startDate: string;
  endDate: string;
  expiresAt: string;
  monthlyRent: string;
  holdingDeposit: string;
  terms: string;
  maxHoldingDays?: number | null;
  minDepositPercent?: number | null;
  dailyDepositPercent?: number | null;
  paymentDeadlineHours?: number | null;
  holdingDays?: number | null;
  minDepositAmount?: string | null;
  dailyDepositAmount?: string | null;
  expectedSecurityDeposit?: string | null;
  remainingSecurityDeposit?: string | null;
  isLegacyPolicy?: boolean;
}
// This preview is informational only; the contract creation API recalculates
// the amounts using its own persisted policy and authoritative room rate.
export function simulateHolding(rent: string, days: number, policy: HoldingPolicyFields) {
  if (
    !/^\d{1,18}$/.test(rent) ||
    BigInt(rent) <= 0n ||
    !Number.isInteger(days) ||
    days < 1 ||
    days > policy.maxHoldingDays ||
    !validHoldingPolicy(policy)
  )
    return null;
  const amount = BigInt(rent);
  const min = amount * BigInt(policy.minDepositPercent) * 30n;
  const daily = amount * BigInt(policy.dailyDepositPercent);
  const byDays = daily * BigInt(days);
  const round = (numerator: bigint, denominator: bigint) =>
    ((numerator + denominator / 2n) / denominator).toString();
  return {
    dailyRent: round(amount, 30n),
    dailyDeposit: round(daily, 3000n),
    minDeposit: round(min, 3000n),
    depositByDays: round(byDays, 3000n),
    total: round(min > byDays ? min : byDays, 3000n),
    threshold:
      policy.dailyDepositPercent === 0
        ? null
        : Math.floor((30 * policy.minDepositPercent) / policy.dailyDepositPercent),
  };
}
export function validHoldingPolicy(policy: HoldingPolicyFields) {
  return (
    Number.isInteger(policy.maxHoldingDays) &&
    policy.maxHoldingDays >= 1 &&
    policy.maxHoldingDays <= 30 &&
    Number.isInteger(policy.minDepositPercent) &&
    policy.minDepositPercent >= 5 &&
    policy.minDepositPercent <= 100 &&
    Number.isInteger(policy.dailyDepositPercent) &&
    policy.dailyDepositPercent >= 0 &&
    policy.dailyDepositPercent <= 100 &&
    Number.isSafeInteger(policy.paymentDeadlineHours) &&
    policy.paymentDeadlineHours > 0 &&
    policy.paymentDeadlineHours <= 2147483647
  );
}
export function holdingSettingsClient(request: ContractRequest) {
  return {
    // ASP.NET Core returns 204 for a null policy; keep absence nullable for callers.
    get: async (signal?: AbortSignal) =>
      (await request<HoldingSettings | null | undefined>('/api/v1/contracts/holding-settings', {
        signal,
      })) ?? null,
    versions: (signal?: AbortSignal) =>
      request<HoldingSettings[]>('/api/v1/contracts/holding-settings/versions', { signal }),
    defaults: (signal?: AbortSignal) =>
      request<HoldingPolicyFields>('/api/v1/contracts/holding-settings/defaults', { signal }),
    simulate: (rent: string, days: number, policy: HoldingPolicyFields, signal?: AbortSignal) =>
      request<NonNullable<ReturnType<typeof simulateHolding>>>(
        '/api/v1/contracts/holding-settings/simulation',
        {
          method: 'POST',
          body: JSON.stringify({ rent, days, policy }),
          signal,
        },
      ),
    save: (
      input: Pick<HoldingSettings, 'terms'> & {
        expectedVersion: number;
      } & Partial<HoldingPolicyFields>,
    ) =>
      request<void>('/api/v1/contracts/holding-settings', {
        method: 'PUT',
        body: JSON.stringify(input),
      }),
    prepare: (roomId: string, signal?: AbortSignal, holdingDays?: number) =>
      request<HoldingPreparation>(
        `/api/v1/contracts/holdings/preparation?roomId=${encodeURIComponent(roomId)}${holdingDays == null ? '' : '&holdingDays=' + holdingDays}`,
        { signal },
      ),
  };
}
